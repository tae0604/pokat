use std::ffi::c_void;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};
use windows_sys::Win32::Foundation::{ERROR_SUCCESS, HWND};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegDeleteKeyW, RegDeleteTreeW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
    RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ,
};

#[cfg(has_embedded_payload)]
pub const EMBEDDED_NSIS_PAYLOAD: &[u8] = include_bytes!(env!("POKAT_PAYLOAD_PATH"));
#[cfg(not(has_embedded_payload))]
pub const EMBEDDED_NSIS_PAYLOAD: &[u8] = &[];

#[cfg(has_embedded_uninstaller)]
pub const EMBEDDED_UNINSTALLER: &[u8] = include_bytes!(env!("POKAT_UNINSTALLER_PATH"));
#[cfg(not(has_embedded_uninstaller))]
pub const EMBEDDED_UNINSTALLER: &[u8] = &[];

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DETACHED_PROCESS: u32 = 0x0000_0008;
const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Pokat";
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

const COINIT_APARTMENTTHREADED: u32 = 0x2;
const COINIT_DISABLE_OLE1DDE: u32 = 0x4;
const CLSCTX_INPROC_SERVER: u32 = 0x1;
const FOS_PICKFOLDERS: u32 = 0x20;
const FOS_FORCEFILESYSTEM: u32 = 0x40;
const FOS_PATHMUSTEXIST: u32 = 0x800;
const SIGDN_FILESYSPATH: i32 = 0x8005_8000u32 as i32;

#[repr(C)]
#[allow(non_snake_case)]
struct GUID {
    Data1: u32,
    Data2: u16,
    Data3: u16,
    Data4: [u8; 8],
}

const CLSID_FILE_OPEN_DIALOG: GUID = GUID {
    Data1: 0xDC1C_5A9C,
    Data2: 0xE88A,
    Data3: 0x4DDE,
    Data4: [0xA5, 0xA1, 0x60, 0xF8, 0x2A, 0x20, 0xAE, 0xF7],
};
const IID_IFILE_OPEN_DIALOG: GUID = GUID {
    Data1: 0xD57C_7288,
    Data2: 0xD4AD,
    Data3: 0x4768,
    Data4: [0xBE, 0x02, 0x9D, 0x96, 0x95, 0x32, 0xD9, 0x60],
};
const IID_ISHELL_ITEM: GUID = GUID {
    Data1: 0x4382_6D1E,
    Data2: 0xE718,
    Data3: 0x42EE,
    Data4: [0xBC, 0x55, 0xA1, 0xE2, 0x61, 0xC3, 0x7B, 0xFE],
};

#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
    fn CoUninitialize();
    fn CoCreateInstance(
        rclsid: *const GUID,
        p_unk_outer: *mut c_void,
        dw_cls_context: u32,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32;
    fn CoTaskMemFree(pv: *mut c_void);
}

#[link(name = "shell32")]
extern "system" {
    fn SHCreateItemFromParsingName(
        psz_path: *const u16,
        pbc: *mut c_void,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32;
}

#[derive(Debug, Clone)]
pub struct ExistingInstall {
    pub version: Option<String>,
    pub install_location: Option<String>,
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn read_reg_sz(hkey: HKEY, value_name: &str) -> Option<String> {
    let name_w = to_wide_null(value_name);
    let mut val_type: u32 = 0;
    let mut size: u32 = 0;
    let rc = unsafe {
        RegQueryValueExW(
            hkey,
            name_w.as_ptr(),
            std::ptr::null_mut(),
            &mut val_type,
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS || size == 0 || (val_type != REG_SZ && val_type != REG_EXPAND_SZ) {
        return None;
    }
    let mut buf = vec![0u16; (size as usize + 1) / 2];
    let rc = unsafe {
        RegQueryValueExW(
            hkey,
            name_w.as_ptr(),
            std::ptr::null_mut(),
            &mut val_type,
            buf.as_mut_ptr() as *mut u8,
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS {
        return None;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let s = String::from_utf16_lossy(&buf[..end]).trim().to_string();
    let unquoted = s.trim_matches('"').trim().to_string();
    if unquoted.is_empty() {
        None
    } else {
        Some(unquoted)
    }
}

fn write_reg_sz(hkey: HKEY, value_name: &str, value: &str) -> Result<(), String> {
    let name_w = to_wide_null(value_name);
    let val_w = to_wide_null(value);
    let byte_len = (val_w.len() * 2) as u32;
    let rc = unsafe {
        RegSetValueExW(
            hkey,
            name_w.as_ptr(),
            0,
            REG_SZ,
            val_w.as_ptr() as *const u8,
            byte_len,
        )
    };
    if rc == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("레지스트리 값({value_name}) 기록 실패 (코드 {rc})"))
    }
}

pub fn detect_existing_install() -> Option<ExistingInstall> {
    let key_w = to_wide_null(UNINSTALL_KEY);
    let mut hkey: HKEY = std::ptr::null_mut();
    let rc = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, key_w.as_ptr(), 0, KEY_READ, &mut hkey) };
    if rc != ERROR_SUCCESS || hkey.is_null() {
        return None;
    }
    let version = read_reg_sz(hkey, "DisplayVersion");
    let mut install_location = read_reg_sz(hkey, "InstallLocation");
    if install_location.is_none() {
        if let Some(uninst) = read_reg_sz(hkey, "UninstallString") {
            install_location = Path::new(&uninst)
                .parent()
                .map(|p| p.to_string_lossy().to_string());
        }
    }
    unsafe {
        RegCloseKey(hkey);
    }
    if version.is_none() && install_location.is_none() {
        None
    } else {
        Some(ExistingInstall {
            version,
            install_location,
        })
    }
}

pub fn default_install_dir(existing: Option<&ExistingInstall>) -> String {
    if let Some(loc) = existing.and_then(|e| e.install_location.as_deref()) {
        let trimmed = loc.trim().trim_matches('"').trim_end_matches(['\\', '/']);
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        if !local.trim().is_empty() {
            return format!("{}\\Pokat", local.trim_end_matches(['\\', '/']));
        }
    }
    r"C:\Pokat".to_string()
}

pub fn detect_uninstall_dir() -> String {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("pokat.exe").exists() || dir.join("uninstall.exe").exists() {
                return dir.to_string_lossy().trim_end_matches(['\\', '/']).to_string();
            }
        }
    }
    default_install_dir(detect_existing_install().as_ref())
}

pub fn normalize_install_dir(raw: &str) -> String {
    let cleaned = raw.trim().trim_matches('"').trim_end_matches(['\\', '/']);
    if cleaned.is_empty() {
        return default_install_dir(None);
    }
    let path = Path::new(cleaned);
    let last_is_pokat = path
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case("pokat"))
        .unwrap_or(false);
    if last_is_pokat {
        cleaned.to_string()
    } else if cleaned.len() == 2 && cleaned.ends_with(':') {
        format!("{cleaned}\\Pokat")
    } else {
        format!("{cleaned}\\Pokat")
    }
}

pub fn build_nsis_raw_args(install_dir: &str, passthrough_flags: &[&str]) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut custom_d: Option<String> = None;
    for flag in passthrough_flags {
        let f = flag.trim();
        if f.is_empty() {
            continue;
        }
        if f.len() >= 3 && f[..3].eq_ignore_ascii_case("/D=") {
            custom_d = Some(f[3..].trim_matches('"').to_string());
        } else {
            parts.push(f.to_string());
        }
    }
    if !parts.iter().any(|p| p.eq_ignore_ascii_case("/S")) {
        parts.insert(0, "/S".to_string());
    }
    let target_dir = custom_d
        .unwrap_or_else(|| install_dir.to_string())
        .trim_matches('"')
        .to_string();
    // NSIS requires `/D=<dir>` to be the last token and unquoted even when it contains spaces.
    if !target_dir.is_empty() {
        parts.push(format!("/D={target_dir}"));
    }
    parts.join(" ")
}

pub fn build_nsis_uninstall_raw_args(install_dir: &str) -> String {
    let clean = install_dir
        .trim()
        .trim_matches('"')
        .trim_end_matches(['\\', '/']);
    // NSIS requires `_?=<dir>` to be the last unquoted token so it runs synchronously without temp copy.
    format!("/S _?={clean}")
}

fn canonical_cmp_str(raw: &str) -> String {
    raw.trim()
        .trim_matches('"')
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

pub fn is_safe_pokat_install_dir(dir: &str) -> bool {
    let clean = dir.trim().trim_matches('"').trim_end_matches(['\\', '/']);
    if clean.is_empty() {
        return false;
    }
    let norm = canonical_cmp_str(clean);
    if norm.len() <= 2 && norm.ends_with(':') {
        return false;
    }
    if norm == r"c:\windows"
        || norm == r"c:\windows\system32"
        || norm == r"c:\windows\syswow64"
        || norm == r"c:\program files"
        || norm == r"c:\program files (x86)"
    {
        return false;
    }
    for env_key in ["USERPROFILE", "LOCALAPPDATA", "APPDATA", "ProgramFiles", "ProgramFiles(x86)", "SystemRoot"] {
        if let Ok(val) = std::env::var(env_key) {
            let env_norm = canonical_cmp_str(&val);
            if !env_norm.is_empty() && norm == env_norm {
                return false;
            }
            if env_key == "LOCALAPPDATA" && norm == format!("{env_norm}\\programs") {
                return false;
            }
        }
    }
    let p = Path::new(clean);
    let last_is_pokat = p
        .file_name()
        .map(|n| n.to_string_lossy().eq_ignore_ascii_case("pokat"))
        .unwrap_or(false);
    if last_is_pokat {
        return true;
    }
    p.join("pokat.exe").exists()
        || p.join("uninstall.exe").exists()
        || p.join("pokat-uninstall.exe").exists()
}

fn extract_target_dir_from_args(default_dir: &str, passthrough_args: &[String]) -> String {
    for arg in passthrough_args {
        let f = arg.trim();
        if f.len() >= 3 && f[..3].eq_ignore_ascii_case("/D=") {
            let custom = f[3..].trim_matches('"').trim_end_matches(['\\', '/']);
            if !custom.is_empty() {
                return custom.to_string();
            }
        }
    }
    default_dir.to_string()
}

unsafe fn com_release(obj: *mut c_void) {
    if !obj.is_null() {
        let vtbl = *(obj as *const *const usize);
        let release: extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(*vtbl.add(2));
        release(obj);
    }
}

pub fn pick_folder_dialog(hwnd: HWND, initial_dir: &str) -> Option<String> {
    unsafe {
        let hr_init = CoInitializeEx(
            std::ptr::null_mut(),
            COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE,
        );
        let should_uninit = hr_init >= 0;

        let mut dialog: *mut c_void = std::ptr::null_mut();
        let hr = CoCreateInstance(
            &CLSID_FILE_OPEN_DIALOG,
            std::ptr::null_mut(),
            CLSCTX_INPROC_SERVER,
            &IID_IFILE_OPEN_DIALOG,
            &mut dialog,
        );
        if hr < 0 || dialog.is_null() {
            if should_uninit {
                CoUninitialize();
            }
            return None;
        }

        let vtbl = *(dialog as *const *const usize);
        let show_fn: extern "system" fn(*mut c_void, HWND) -> i32 = std::mem::transmute(*vtbl.add(3));
        let set_opts: extern "system" fn(*mut c_void, u32) -> i32 = std::mem::transmute(*vtbl.add(9));
        let get_opts: extern "system" fn(*mut c_void, *mut u32) -> i32 = std::mem::transmute(*vtbl.add(10));
        let set_folder: extern "system" fn(*mut c_void, *mut c_void) -> i32 = std::mem::transmute(*vtbl.add(12));
        let set_title: extern "system" fn(*mut c_void, *const u16) -> i32 = std::mem::transmute(*vtbl.add(17));
        let get_result: extern "system" fn(*mut c_void, *mut *mut c_void) -> i32 = std::mem::transmute(*vtbl.add(20));

        let mut opts: u32 = 0;
        let _ = get_opts(dialog, &mut opts);
        let _ = set_opts(dialog, opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);

        let title = to_wide_null("Pokat 설치 폴더 선택");
        let _ = set_title(dialog, title.as_ptr());

        if !initial_dir.trim().is_empty() {
            let candidate = Path::new(initial_dir);
            let start = if candidate.exists() {
                Some(candidate.to_path_buf())
            } else {
                candidate.parent().filter(|p| p.exists()).map(|p| p.to_path_buf())
            };
            if let Some(dir) = start {
                let w = to_wide_null(&dir.to_string_lossy());
                let mut item: *mut c_void = std::ptr::null_mut();
                if SHCreateItemFromParsingName(w.as_ptr(), std::ptr::null_mut(), &IID_ISHELL_ITEM, &mut item) >= 0
                    && !item.is_null()
                {
                    let _ = set_folder(dialog, item);
                    com_release(item);
                }
            }
        }

        let mut chosen: Option<String> = None;
        if show_fn(dialog, hwnd) >= 0 {
            let mut result_item: *mut c_void = std::ptr::null_mut();
            if get_result(dialog, &mut result_item) >= 0 && !result_item.is_null() {
                let item_vtbl = *(result_item as *const *const usize);
                let get_display: extern "system" fn(*mut c_void, i32, *mut *mut u16) -> i32 =
                    std::mem::transmute(*item_vtbl.add(5));
                let mut raw_ptr: *mut u16 = std::ptr::null_mut();
                if get_display(result_item, SIGDN_FILESYSPATH, &mut raw_ptr) >= 0 && !raw_ptr.is_null() {
                    let mut len = 0usize;
                    while *raw_ptr.add(len) != 0 {
                        len += 1;
                    }
                    let slice = std::slice::from_raw_parts(raw_ptr, len);
                    let path_str = String::from_utf16_lossy(slice).trim().to_string();
                    CoTaskMemFree(raw_ptr as *mut c_void);
                    if !path_str.is_empty() {
                        chosen = Some(normalize_install_dir(&path_str));
                    }
                }
                com_release(result_item);
            }
        }

        com_release(dialog);
        if should_uninit {
            CoUninitialize();
        }
        chosen
    }
}

fn desktop_shortcut_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        paths.push(PathBuf::from(&profile).join("Desktop").join("Pokat.lnk"));
    }
    if let Ok(onedrive) = std::env::var("OneDrive") {
        let p = PathBuf::from(&onedrive).join("Desktop").join("Pokat.lnk");
        if !paths.contains(&p) {
            paths.push(p);
        }
    }
    paths
}

fn start_menu_paths() -> (Option<PathBuf>, Option<PathBuf>) {
    if let Ok(appdata) = std::env::var("APPDATA") {
        let base = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs");
        return (Some(base.join("Pokat.lnk")), Some(base.join("Pokat")));
    }
    (None, None)
}

pub fn payload_sha256_hex() -> String {
    let digest = Sha256::digest(EMBEDDED_NSIS_PAYLOAD);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn uninstaller_sha256_hex() -> String {
    let digest = Sha256::digest(EMBEDDED_UNINSTALLER);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn register_modern_uninstaller(install_dir: &str) -> Result<(), String> {
    if EMBEDDED_UNINSTALLER.is_empty() {
        return Ok(());
    }
    let dir = Path::new(install_dir);
    let uninst_exe = dir.join("pokat-uninstall.exe");
    let old_exe = dir.join("pokat-uninstall.old.exe");
    let _ = fs::remove_file(&old_exe);

    if let Err(_) = fs::write(&uninst_exe, EMBEDDED_UNINSTALLER) {
        if uninst_exe.exists() {
            let _ = fs::rename(&uninst_exe, &old_exe);
        }
        fs::write(&uninst_exe, EMBEDDED_UNINSTALLER)
            .map_err(|e| format!("제거 프로그램을 설치하지 못했습니다: {e}"))?;
        let _ = fs::remove_file(&old_exe);
    }

    let key_w = to_wide_null(UNINSTALL_KEY);
    let mut hkey: HKEY = std::ptr::null_mut();
    let rc = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, key_w.as_ptr(), 0, KEY_SET_VALUE, &mut hkey) };
    if rc == ERROR_SUCCESS && !hkey.is_null() {
        let uninstall_cmd = format!("\"{}\"", uninst_exe.display());
        let quiet_cmd = format!("\"{}\" /S", uninst_exe.display());
        let display_icon = format!("\"{}\",0", dir.join("pokat.exe").display());
        let _ = write_reg_sz(hkey, "UninstallString", &uninstall_cmd);
        let _ = write_reg_sz(hkey, "QuietUninstallString", &quiet_cmd);
        let _ = write_reg_sz(hkey, "DisplayIcon", &display_icon);
        unsafe {
            RegCloseKey(hkey);
        }
    }
    Ok(())
}

pub fn run_embedded_nsis_silent_passthrough(passthrough_args: &[String]) -> Result<i32, String> {
    if EMBEDDED_NSIS_PAYLOAD.is_empty() {
        return Err("내장 설치 페이로드가 비어 있습니다.".to_string());
    }
    let tmp_exe = std::env::temp_dir().join(format!("pokat-nsis-core-{}.exe", std::process::id()));
    fs::write(&tmp_exe, EMBEDDED_NSIS_PAYLOAD)
        .map_err(|e| format!("임시 설치 파일을 준비하지 못했습니다: {e}"))?;

    let existing = detect_existing_install();
    let default_dir = default_install_dir(existing.as_ref());
    let target_dir = extract_target_dir_from_args(&default_dir, passthrough_args);
    let flag_refs: Vec<&str> = passthrough_args.iter().map(|s| s.as_str()).collect();
    let raw = build_nsis_raw_args(&default_dir, &flag_refs);

    let mut cmd = Command::new(&tmp_exe);
    cmd.raw_arg(&raw).creation_flags(CREATE_NO_WINDOW);
    let status = cmd
        .status()
        .map_err(|e| format!("설치 엔진을 실행하지 못했습니다: {e}"));
    let _ = fs::remove_file(&tmp_exe);
    let status = status?;
    let code = status.code().unwrap_or(1);
    if status.success() {
        let _ = register_modern_uninstaller(&target_dir);
    }
    Ok(code)
}

pub fn run_embedded_nsis<F>(
    install_dir: &str,
    create_desktop_shortcut: bool,
    progress_cb: F,
) -> Result<(), String>
where
    F: Fn(f32, &str),
{
    if EMBEDDED_NSIS_PAYLOAD.is_empty() {
        return Err("내장 설치 파일이 포함되어 있지 않습니다.".to_string());
    }

    let existing_shortcuts: Vec<(PathBuf, bool)> = desktop_shortcut_paths()
        .into_iter()
        .map(|p| {
            let ex = p.exists();
            (p, ex)
        })
        .collect();

    progress_cb(0.08, "설치 파일 준비 중...");
    let tmp_exe = std::env::temp_dir().join(format!("pokat-nsis-core-{}.exe", std::process::id()));
    fs::write(&tmp_exe, EMBEDDED_NSIS_PAYLOAD)
        .map_err(|e| format!("임시 설치 파일을 쓰지 못했습니다: {e}"))?;

    let raw = build_nsis_raw_args(install_dir, &["/S"]);
    let mut cmd = Command::new(&tmp_exe);
    cmd.raw_arg(&raw).creation_flags(CREATE_NO_WINDOW);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = fs::remove_file(&tmp_exe);
            return Err(format!("설치 엔진 실행 실패: {e}"));
        }
    };

    let started = Instant::now();
    let exit_status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {
                let elapsed = started.elapsed().as_secs_f32();
                let p = (0.14 + 0.78 * (1.0 - (-elapsed / 1.8).exp())).clamp(0.14, 0.92);
                let msg = if elapsed < 0.7 {
                    "설치 파일 준비 중..."
                } else if elapsed < 2.2 {
                    "Pokat 설치 중..."
                } else if elapsed < 4.0 {
                    "바로가기 및 앱 등록 중..."
                } else {
                    "환경 구성 마무리 중..."
                };
                progress_cb(p, msg);
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => break Err(format!("설치 상태 확인 실패: {e}")),
        }
    };

    let _ = fs::remove_file(&tmp_exe);

    let status = exit_status?;
    if !status.success() {
        let code = status.code().unwrap_or(-1);
        return Err(format!(
            "설치 프로그램이 오류 코드 {code}로 종료되었습니다."
        ));
    }

    if !create_desktop_shortcut {
        for (path, existed_before) in existing_shortcuts {
            if !existed_before && path.exists() {
                let _ = fs::remove_file(path);
            }
        }
    }

    if let Err(e) = register_modern_uninstaller(install_dir) {
        return Err(e);
    }

    progress_cb(1.0, "설치 완료");
    Ok(())
}

fn stop_pokat_processes() {
    let _ = Command::new("taskkill")
        .args(["/IM", "pokat.exe", "/T"])
        .creation_flags(CREATE_NO_WINDOW)
        .status();
    std::thread::sleep(Duration::from_millis(250));
    let _ = Command::new("taskkill")
        .args(["/F", "/IM", "pokat.exe", "/T"])
        .creation_flags(CREATE_NO_WINDOW)
        .status();

    // Stop ONLY Pokat's managed llama-server.exe (never touch Ollama or unrelated processes).
    let ps_script = "Get-CimInstance Win32_Process -Filter \"Name='llama-server.exe'\" -ErrorAction SilentlyContinue | Where-Object { ($_.ExecutablePath -like '*PokatAI*engine*') -or ($_.CommandLine -like '*PokatAI*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
    let _ = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            ps_script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status();

    std::thread::sleep(Duration::from_millis(300));
}

fn delete_registry_cleanup() {
    unsafe {
        let run_w = to_wide_null(RUN_KEY);
        let mut hrun: HKEY = std::ptr::null_mut();
        if RegOpenKeyExW(HKEY_CURRENT_USER, run_w.as_ptr(), 0, KEY_SET_VALUE, &mut hrun) == ERROR_SUCCESS
            && !hrun.is_null()
        {
            let val_w = to_wide_null("Pokat");
            let _ = RegDeleteValueW(hrun, val_w.as_ptr());
            RegCloseKey(hrun);
        }

        let uninst_w = to_wide_null(UNINSTALL_KEY);
        let rc = RegDeleteTreeW(HKEY_CURRENT_USER, uninst_w.as_ptr());
        if rc != ERROR_SUCCESS {
            let _ = RegDeleteKeyW(HKEY_CURRENT_USER, uninst_w.as_ptr());
        }
    }
}

pub fn run_uninstall<F>(
    install_dir: &str,
    remove_user_data: bool,
    progress_cb: F,
) -> Result<(), String>
where
    F: Fn(f32, &str),
{
    let clean_dir = install_dir
        .trim()
        .trim_matches('"')
        .trim_end_matches(['\\', '/']);
    if !is_safe_pokat_install_dir(clean_dir) {
        return Err("안전하지 않은 설치 경로여서 제거를 중단했습니다.".to_string());
    }

    progress_cb(0.10, "실행 중인 Pokat 종료 중...");
    stop_pokat_processes();

    progress_cb(0.24, "프로그램 파일 제거 중...");
    let dir = Path::new(clean_dir);
    let nsis_uninst = dir.join("uninstall.exe");
    if nsis_uninst.exists() {
        let raw = build_nsis_uninstall_raw_args(clean_dir);
        let mut cmd = Command::new(&nsis_uninst);
        cmd.raw_arg(&raw).creation_flags(CREATE_NO_WINDOW);
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("제거 엔진 실행 실패: {e}"))?;
        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(st)) => break st,
                Ok(None) => {
                    let elapsed = started.elapsed().as_secs_f32();
                    let p = (0.26 + 0.50 * (1.0 - (-elapsed / 1.4).exp())).clamp(0.26, 0.76);
                    progress_cb(p, "프로그램 파일 제거 중...");
                    std::thread::sleep(Duration::from_millis(40));
                }
                Err(e) => return Err(format!("제거 상태 확인 실패: {e}")),
            }
        };
        if !status.success() {
            let code = status.code().unwrap_or(-1);
            return Err(format!("제거 프로그램이 오류 코드 {code}로 종료되었습니다."));
        }
    }

    // Remove NSIS uninstaller itself (since `_?=` keeps it on disk) and any leftover executables.
    for fname in ["uninstall.exe", "pokat.exe", "pokat-uninstall.old.exe"] {
        let fp = dir.join(fname);
        if fp.exists() {
            let _ = fs::remove_file(fp);
        }
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.starts_with("pokat.prev.") && name.ends_with(".exe") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    progress_cb(0.82, "바로가기 및 앱 등록 정리 중...");
    for shortcut in desktop_shortcut_paths() {
        if shortcut.exists() {
            let _ = fs::remove_file(shortcut);
        }
    }
    let (sm_lnk, sm_dir) = start_menu_paths();
    if let Some(p) = sm_lnk {
        if p.exists() {
            let _ = fs::remove_file(p);
        }
    }
    if let Some(d) = sm_dir {
        if d.exists() {
            let _ = fs::remove_dir_all(d);
        }
    }
    delete_registry_cleanup();

    if remove_user_data {
        progress_cb(0.92, "설정 및 대화 기록 정리 중...");
        if let Ok(appdata) = std::env::var("APPDATA") {
            let pokat_cfg = PathBuf::from(appdata).join("Pokat");
            if pokat_cfg.exists() {
                let _ = fs::remove_dir_all(pokat_cfg);
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let webview_dir = PathBuf::from(local).join("com.pokat.assistant");
            if webview_dir.exists() {
                let _ = fs::remove_dir_all(webview_dir);
            }
        }
    }

    progress_cb(1.0, "제거 완료");
    Ok(())
}

pub fn schedule_self_cleanup(install_dir: &str) {
    let clean_dir = install_dir
        .trim()
        .trim_matches('"')
        .trim_end_matches(['\\', '/']);
    if !is_safe_pokat_install_dir(clean_dir) {
        return;
    }
    let exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => return,
    };
    let exe_norm = canonical_cmp_str(&exe.to_string_lossy());
    let dir_norm = canonical_cmp_str(clean_dir);
    if !exe_norm.starts_with(&format!("{dir_norm}\\")) {
        return;
    }
    let cmd_line = format!(
        "/C ping 127.0.0.1 -n 2 >NUL & del /F /Q \"{}\" >NUL 2>&1 & rmdir \"{}\" >NUL 2>&1",
        exe.display(),
        clean_dir
    );
    let _ = Command::new("cmd.exe")
        .raw_arg(&cmd_line)
        .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
        .spawn();
}

pub fn launch_installed_pokat(install_dir: &str) -> Result<(), String> {
    let exe = Path::new(install_dir).join("pokat.exe");
    if !exe.exists() {
        return Err("설치된 pokat.exe 파일을 찾지 못했습니다.".to_string());
    }
    Command::new(&exe)
        .current_dir(install_dir)
        .spawn()
        .map_err(|e| format!("Pokat 실행 실패: {e}"))?;
    Ok(())
}
