use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ImageBuffer, RgbImage, Rgba};
use serde::{Deserialize, Serialize};
use std::ffi::c_void;
use std::io::Cursor;
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, RGBQUAD, SRCCOPY,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
    KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_WHEEL, MOUSEINPUT,
};
use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindowRect,
    GetWindowTextLengthW, GetWindowTextW, IsIconic, IsWindowVisible, PostMessageW, SetCursorPos,
    SetForegroundWindow, ShowWindow, SM_CXSCREEN, SM_CYSCREEN, SW_RESTORE, SW_SHOWNORMAL, WM_CLOSE,
};

static STOP_REQUESTED: AtomicBool = AtomicBool::new(false);

#[allow(dead_code)]
pub fn input_struct_size() -> usize {
    size_of::<INPUT>()
}

pub fn trigger_emergency_stop() {
    STOP_REQUESTED.store(true, Ordering::SeqCst);
    crate::overlay::hide();
}

pub fn clear_emergency_stop() {
    STOP_REQUESTED.store(false, Ordering::SeqCst);
}

pub fn is_stop_requested() -> bool {
    STOP_REQUESTED.load(Ordering::SeqCst)
}

fn assert_not_stopped() -> Result<(), String> {
    if is_stop_requested() {
        return Err("EMERGENCY_STOP: 사용자가 긴급 정지를 요청했습니다.".to_string());
    }
    Ok(())
}

pub fn get_screen_metrics() -> (i32, i32) {
    unsafe {
        let w = GetSystemMetrics(SM_CXSCREEN);
        let h = GetSystemMetrics(SM_CYSCREEN);
        (if w > 0 { w } else { 1920 }, if h > 0 { h } else { 1080 })
    }
}

pub fn resolve_coords_with_metrics(x: f64, y: f64, mode: &str, width: i32, height: i32) -> (i32, i32) {
    if mode == "pixels" {
        let px = x.round().clamp(0.0, (width - 1).max(0) as f64) as i32;
        let py = y.round().clamp(0.0, (height - 1).max(0) as f64) as i32;
        (px, py)
    } else {
        let nx = x.clamp(0.0, 1000.0);
        let ny = y.clamp(0.0, 1000.0);
        let px = ((nx / 1000.0) * (width - 1).max(0) as f64).round() as i32;
        let py = ((ny / 1000.0) * (height - 1).max(0) as f64).round() as i32;
        (px, py)
    }
}

pub fn resolve_coords(x: f64, y: f64, mode: &str) -> (i32, i32) {
    let (w, h) = get_screen_metrics();
    resolve_coords_with_metrics(x, y, mode, w, h)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPosition {
    pub x: i32,
    pub y: i32,
    pub norm_x: i32,
    pub norm_y: i32,
    pub screen_width: i32,
    pub screen_height: i32,
}

pub fn get_cursor_position() -> CursorPosition {
    let mut pt = POINT { x: 0, y: 0 };
    unsafe {
        GetCursorPos(&mut pt);
    }
    let (w, h) = get_screen_metrics();
    let norm_x = ((pt.x as f64 / (w - 1).max(1) as f64) * 1000.0).round() as i32;
    let norm_y = ((pt.y as f64 / (h - 1).max(1) as f64) * 1000.0).round() as i32;
    CursorPosition {
        x: pt.x,
        y: pt.y,
        norm_x: norm_x.clamp(0, 1000),
        norm_y: norm_y.clamp(0, 1000),
        screen_width: w,
        screen_height: h,
    }
}

fn send_mouse_input(dw_flags: u32, mouse_data: u32) -> Result<(), String> {
    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: mouse_data,
                dwFlags: dw_flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let sent = unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
    if sent != 1 {
        return Err(format!("SendInput(mouse) failed (sent={sent}, size={})", size_of::<INPUT>()));
    }
    Ok(())
}

fn send_inputs_batch(inputs: &[INPUT]) -> Result<(), String> {
    if inputs.is_empty() {
        return Ok(());
    }
    let sent = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32) };
    if sent != inputs.len() as u32 {
        return Err(format!(
            "SendInput(batch) failed (sent={sent}/{}, size={})",
            inputs.len(),
            size_of::<INPUT>()
        ));
    }
    Ok(())
}

fn make_key_input(w_vk: u16, w_scan: u16, dw_flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: w_vk,
                wScan: w_scan,
                dwFlags: dw_flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn send_key_input(w_vk: u16, w_scan: u16, dw_flags: u32) -> Result<(), String> {
    let input = make_key_input(w_vk, w_scan, dw_flags);
    let sent = unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
    if sent != 1 {
        return Err(format!("SendInput(key) failed (sent={sent}, size={})", size_of::<INPUT>()));
    }
    Ok(())
}

async fn smooth_move_mouse(target_x: i32, target_y: i32, steps: i32, duration_ms: u64) -> Result<(), String> {
    assert_not_stopped()?;
    let start = get_cursor_position();
    let mut last_x = start.x;
    let mut last_y = start.y;
    let delay = Duration::from_millis((duration_ms / steps.max(1) as u64).max(4));

    for i in 1..=steps {
        assert_not_stopped()?;
        let cur = get_cursor_position();
        if i > 1 {
            if cur.x <= 2 && cur.y <= 2 {
                trigger_emergency_stop();
                return Err("EMERGENCY_STOP: 마우스가 좌측 상단 안전 모서리(0,0)로 이동되어 자동 조작이 중단되었습니다.".to_string());
            }
            let dist = ((cur.x - last_x) as f64).hypot((cur.y - last_y) as f64);
            if dist > 110.0 {
                trigger_emergency_stop();
                return Err("EMERGENCY_STOP: 사용자가 마우스를 직접 움직여 자동 조작이 안전하게 중단되었습니다.".to_string());
            }
        }
        let t = i as f64 / steps as f64;
        let ease = 1.0 - (1.0 - t).powi(2);
        let nx = (start.x as f64 + (target_x - start.x) as f64 * ease).round() as i32;
        let ny = (start.y as f64 + (target_y - start.y) as f64 * ease).round() as i32;
        unsafe {
            SetCursorPos(nx, ny);
        }
        last_x = nx;
        last_y = ny;
        if i < steps {
            tokio::time::sleep(delay).await;
        }
    }
    unsafe {
        SetCursorPos(target_x, target_y);
    }
    Ok(())
}

pub async fn mouse_move(x: f64, y: f64, mode: &str) -> Result<serde_json::Value, String> {
    let (tx, ty) = resolve_coords(x, y, mode);
    smooth_move_mouse(tx, ty, 5, 36).await?;
    Ok(serde_json::json!({ "x": tx, "y": ty }))
}

pub async fn mouse_click(
    x: f64,
    y: f64,
    button: &str,
    double_click: bool,
    mode: &str,
) -> Result<serde_json::Value, String> {
    let (tx, ty) = resolve_coords(x, y, mode);
    smooth_move_mouse(tx, ty, 5, 36).await?;
    tokio::time::sleep(Duration::from_millis(12)).await;
    assert_not_stopped()?;

    let (down_flag, up_flag) = match button {
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    };

    let count = if double_click { 2 } else { 1 };
    for i in 0..count {
        assert_not_stopped()?;
        crate::overlay::trigger_click_ripple(tx, ty);
        send_mouse_input(down_flag, 0)?;
        tokio::time::sleep(Duration::from_millis(12)).await;
        send_mouse_input(up_flag, 0)?;
        if i + 1 < count {
            tokio::time::sleep(Duration::from_millis(45)).await;
        }
    }

    Ok(serde_json::json!({
        "x": tx,
        "y": ty,
        "button": button,
        "doubleClick": double_click,
    }))
}

pub async fn mouse_drag(
    from_x: f64,
    from_y: f64,
    to_x: f64,
    to_y: f64,
    mode: &str,
) -> Result<serde_json::Value, String> {
    let (sx, sy) = resolve_coords(from_x, from_y, mode);
    let (ex, ey) = resolve_coords(to_x, to_y, mode);
    smooth_move_mouse(sx, sy, 4, 30).await?;
    tokio::time::sleep(Duration::from_millis(15)).await;
    assert_not_stopped()?;
    crate::overlay::trigger_click_ripple(sx, sy);
    send_mouse_input(MOUSEEVENTF_LEFTDOWN, 0)?;
    tokio::time::sleep(Duration::from_millis(20)).await;
    let res = smooth_move_mouse(ex, ey, 8, 85).await;
    crate::overlay::trigger_click_ripple(ex, ey);
    tokio::time::sleep(Duration::from_millis(15)).await;
    let _ = send_mouse_input(MOUSEEVENTF_LEFTUP, 0);
    res?;
    Ok(serde_json::json!({
        "fromX": sx,
        "fromY": sy,
        "toX": ex,
        "toY": ey,
    }))
}

pub async fn mouse_scroll(
    delta_y: f64,
    x: Option<f64>,
    y: Option<f64>,
    mode: &str,
) -> Result<serde_json::Value, String> {
    assert_not_stopped()?;
    if let (Some(px), Some(py)) = (x, y) {
        let (tx, ty) = resolve_coords(px, py, mode);
        smooth_move_mouse(tx, ty, 4, 30).await?;
    }
    let wheel_delta = (delta_y * 120.0).round() as i32;
    send_mouse_input(MOUSEEVENTF_WHEEL, wheel_delta as u32)?;
    Ok(serde_json::json!({ "deltaY": delta_y }))
}

fn resolve_vk(name: &str) -> Result<(u16, bool), String> {
    let k = name.trim().to_lowercase();
    let res = match k.as_str() {
        "ctrl" | "control" => (0x11, false),
        "lctrl" => (0xA2, false),
        "rctrl" => (0xA3, true),
        "shift" => (0x10, false),
        "lshift" => (0xA0, false),
        "rshift" => (0xA1, false),
        "alt" | "menu" => (0x12, false),
        "lalt" => (0xA4, false),
        "ralt" => (0xA5, true),
        "win" | "windows" | "meta" | "super" | "cmd" => (0x5B, true),
        "enter" | "return" => (0x0D, false),
        "tab" => (0x09, false),
        "esc" | "escape" => (0x1B, false),
        "backspace" | "bs" => (0x08, false),
        "delete" | "del" => (0x2E, true),
        "insert" => (0x2D, true),
        "space" | " " => (0x20, false),
        "up" => (0x26, true),
        "down" => (0x28, true),
        "left" => (0x25, true),
        "right" => (0x27, true),
        "home" => (0x24, true),
        "end" => (0x23, true),
        "pageup" | "pgup" => (0x21, true),
        "pagedown" | "pgdn" => (0x22, true),
        "capslock" => (0x14, false),
        "printscreen" | "prtsc" => (0x2C, true),
        "f1" => (0x70, false),
        "f2" => (0x71, false),
        "f3" => (0x72, false),
        "f4" => (0x73, false),
        "f5" => (0x74, false),
        "f6" => (0x75, false),
        "f7" => (0x76, false),
        "f8" => (0x77, false),
        "f9" => (0x78, false),
        "f10" => (0x79, false),
        "f11" => (0x7A, false),
        "f12" => (0x7B, false),
        "plus" | "=" => (0xBB, false),
        "minus" | "-" => (0xBD, false),
        "," => (0xBC, false),
        "." => (0xBE, false),
        "/" => (0xBF, false),
        ";" => (0xBA, false),
        "'" => (0xDE, false),
        "[" => (0xDB, false),
        "]" => (0xDD, false),
        "\\" => (0xDC, false),
        "`" => (0xC0, false),
        other if other.len() == 1 => {
            let ch = other.chars().next().unwrap().to_ascii_uppercase();
            if ch.is_ascii_uppercase() || ch.is_ascii_digit() {
                (ch as u16, false)
            } else {
                return Err(format!("알 수 없는 키 이름: \"{name}\""));
            }
        }
        _ => return Err(format!("알 수 없는 키 이름: \"{name}\"")),
    };
    Ok(res)
}

pub async fn keyboard_type(text: &str, press_enter: bool) -> Result<serde_json::Value, String> {
    assert_not_stopped()?;
    let units: Vec<u16> = text.encode_utf16().filter(|&u| u != 0x000D).collect();
    for chunk in units.chunks(32) {
        assert_not_stopped()?;
        let mut batch: Vec<INPUT> = Vec::with_capacity(chunk.len() * 2);
        for &unit in chunk {
            if unit == 0x000A {
                batch.push(make_key_input(0x0D, 0, 0));
                batch.push(make_key_input(0x0D, 0, KEYEVENTF_KEYUP));
            } else if unit == 0x0009 {
                batch.push(make_key_input(0x09, 0, 0));
                batch.push(make_key_input(0x09, 0, KEYEVENTF_KEYUP));
            } else {
                batch.push(make_key_input(0, unit, KEYEVENTF_UNICODE));
                batch.push(make_key_input(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
            }
        }
        send_inputs_batch(&batch)?;
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    if press_enter {
        assert_not_stopped()?;
        tokio::time::sleep(Duration::from_millis(12)).await;
        send_inputs_batch(&[
            make_key_input(0x0D, 0, 0),
            make_key_input(0x0D, 0, KEYEVENTF_KEYUP),
        ])?;
    }
    Ok(serde_json::json!({ "length": text.chars().count() }))
}

pub async fn keyboard_hotkey(keys: Vec<String>) -> Result<serde_json::Value, String> {
    assert_not_stopped()?;
    if keys.is_empty() {
        return Err("단축키 배열이 비어 있습니다.".to_string());
    }
    let mut resolved = Vec::with_capacity(keys.len());
    for k in &keys {
        resolved.push(resolve_vk(k)?);
    }
    let mut pressed = Vec::with_capacity(resolved.len());
    let mut err: Option<String> = None;

    for (vk, ext) in resolved {
        if let Err(e) = assert_not_stopped() {
            err = Some(e);
            break;
        }
        let flags = if ext { KEYEVENTF_EXTENDEDKEY } else { 0 };
        if let Err(e) = send_key_input(vk, 0, flags) {
            err = Some(e);
            break;
        }
        pressed.push((vk, ext));
        tokio::time::sleep(Duration::from_millis(8)).await;
    }
    tokio::time::sleep(Duration::from_millis(15)).await;
    for (vk, ext) in pressed.into_iter().rev() {
        let flags = KEYEVENTF_KEYUP | if ext { KEYEVENTF_EXTENDEDKEY } else { 0 };
        let _ = send_key_input(vk, 0, flags);
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    if let Some(e) = err {
        return Err(e);
    }
    Ok(serde_json::json!({ "keys": keys }))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub hwnd: isize,
    pub title: String,
    pub rect: WindowRect,
    pub normalized_rect: NormRect,
    pub is_foreground: bool,
}

fn read_window_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), len + 1);
        if copied <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..copied as usize]).trim().to_string()
    }
}

struct EnumContext {
    results: Vec<WindowInfo>,
    fg: HWND,
    screen_w: i32,
    screen_h: i32,
}

unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam as *mut EnumContext);
    if IsWindowVisible(hwnd) == 0 {
        return 1;
    }
    let title = read_window_title(hwnd);
    if title.is_empty()
        || title == "Program Manager"
        || title == "PokatControlOverlay"
        || title == "Default IME"
        || title == "MSCTFIME UI"
        || title == "NVIDIA GeForce Overlay"
        || title == "NVIDIA GeForce Overlay DT"
        || title == "Windows Input Experience"
        || title == "Windows 입력 환경"
        || title == "Microsoft Text Input Application"
    {
        return 1;
    }
    let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    if GetWindowRect(hwnd, &mut rect) == 0 {
        return 1;
    }
    let w = rect.right - rect.left;
    let h = rect.bottom - rect.top;
    if w < 80 || h < 40 {
        return 1;
    }
    let sw = ctx.screen_w.max(1) as f64;
    let sh = ctx.screen_h.max(1) as f64;
    ctx.results.push(WindowInfo {
        hwnd: hwnd as isize,
        title,
        rect: WindowRect {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: w,
            height: h,
        },
        normalized_rect: NormRect {
            left: ((rect.left.max(0) as f64 / sw) * 1000.0).round() as i32,
            top: ((rect.top.max(0) as f64 / sh) * 1000.0).round() as i32,
            right: ((rect.right.min(ctx.screen_w) as f64 / sw) * 1000.0).round() as i32,
            bottom: ((rect.bottom.min(ctx.screen_h) as f64 / sh) * 1000.0).round() as i32,
        },
        is_foreground: hwnd == ctx.fg,
    });
    1
}

pub fn list_visible_windows() -> Vec<WindowInfo> {
    let (sw, sh) = get_screen_metrics();
    let fg = unsafe { GetForegroundWindow() };
    let mut ctx = EnumContext {
        results: Vec::new(),
        fg,
        screen_w: sw,
        screen_h: sh,
    };
    unsafe {
        EnumWindows(Some(enum_windows_proc), &mut ctx as *mut EnumContext as LPARAM);
    }
    ctx.results
}

pub fn get_foreground_window_title() -> String {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            String::new()
        } else {
            read_window_title(fg)
        }
    }
}

pub fn focus_window(title_contains: &str) -> serde_json::Value {
    let needle = title_contains.trim().to_lowercase();
    if needle.is_empty() {
        return serde_json::json!({ "ok": false });
    }
    let wins = list_visible_windows();
    if let Some(m) = wins.into_iter().find(|w| w.title.to_lowercase().contains(&needle)) {
        unsafe {
            let hwnd = m.hwnd as HWND;
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            }
            SetForegroundWindow(hwnd);
        }
        serde_json::json!({ "ok": true, "title": m.title })
    } else {
        serde_json::json!({ "ok": false })
    }
}

pub fn close_window(title_contains: &str) -> serde_json::Value {
    let needle = title_contains.trim().to_lowercase();
    if needle.is_empty() {
        return serde_json::json!({ "ok": false });
    }
    let wins = list_visible_windows();
    if let Some(m) = wins.into_iter().find(|w| {
        let tl = w.title.trim().to_lowercase();
        tl != "pokat" && tl.contains(&needle)
    }) {
        let ok = unsafe { PostMessageW(m.hwnd as HWND, WM_CLOSE, 0, 0) };
        serde_json::json!({ "ok": ok != 0, "title": m.title })
    } else {
        serde_json::json!({ "ok": false })
    }
}

fn map_app_alias(raw: &str) -> Option<&'static str> {
    match raw.trim().to_lowercase().as_str() {
        "메모장" | "notepad" => Some("notepad.exe"),
        "계산기" | "calc" | "calculator" => Some("calc.exe"),
        "탐색기" | "파일 탐색기" | "explorer" => Some("explorer.exe"),
        "그림판" | "paint" | "mspaint" => Some("mspaint.exe"),
        "설정" | "윈도우 설정" | "settings" => Some("ms-settings:"),
        "작업 관리자" | "작업관리자" | "taskmgr" => Some("taskmgr.exe"),
        "cmd" | "명령 프롬프트" => Some("cmd.exe"),
        "powershell" | "파워셸" => Some("powershell.exe"),
        "크롬" | "크롬 브라우저" | "구글 크롬" | "chrome" | "google chrome" => Some("chrome"),
        "엣지" | "엣지 브라우저" | "마이크로소프트 엣지" | "edge" | "msedge" | "microsoft edge" => Some("msedge"),
        "브레이브" | "브레이브 브라우저" | "brave" | "brave browser" => Some("brave"),
        "파이어폭스" | "firefox" => Some("firefox"),
        "유튜브" | "youtube" => Some("https://www.youtube.com"),
        "유튜브 뮤직" | "유튜브뮤직" | "youtube music" | "ytmusic" => Some("https://music.youtube.com"),
        "네이버" | "naver" => Some("https://www.naver.com"),
        "구글" | "google" => Some("https://www.google.com"),
        "멜론" | "melon" => Some("https://www.melon.com"),
        "스포티파이" | "spotify" => Some("spotify"),
        "카카오톡" | "카톡" | "kakaotalk" => Some("kakaotalk"),
        "노션" | "notion" => Some("notion"),
        "슬랙" | "slack" => Some("slack"),
        "디스코드" | "discord" => Some("discord"),
        "스팀" | "steam" => Some("steam"),
        "엑셀" | "excel" => Some("excel"),
        "워드" | "word" => Some("winword"),
        "파워포인트" | "powerpoint" | "ppt" => Some("powerpnt"),
        "스토어" | "마이크로소프트 스토어" | "microsoft store" => Some("ms-windows-store:"),
        "터미널" | "윈도우 터미널" | "wt" => Some("wt.exe"),
        "제어판" | "control" => Some("control.exe"),
        "캡처도구" | "캡처 도구" | "snippingtool" => Some("snippingtool.exe"),
        "vscode" | "코드" => Some("code"),
        _ => None,
    }
}

fn resolve_installed_app_path(alias: &str) -> Option<(String, Option<String>)> {
    let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".to_string());
    let pf86 = std::env::var("ProgramFiles(x86)").unwrap_or_else(|_| r"C:\Program Files (x86)".to_string());
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let appdata = std::env::var("APPDATA").unwrap_or_default();

    let check = |candidates: Vec<String>| -> Option<String> {
        candidates
            .into_iter()
            .find(|p| !p.is_empty() && std::path::Path::new(p).exists())
    };

    match alias.to_lowercase().as_str() {
        "chrome" => check(vec![
            format!(r"{pf}\Google\Chrome\Application\chrome.exe"),
            format!(r"{pf86}\Google\Chrome\Application\chrome.exe"),
            format!(r"{local}\Google\Chrome\Application\chrome.exe"),
        ])
        .map(|p| (p, None)),
        "brave" => check(vec![
            format!(r"{pf}\BraveSoftware\Brave-Browser\Application\brave.exe"),
            format!(r"{pf86}\BraveSoftware\Brave-Browser\Application\brave.exe"),
            format!(r"{local}\BraveSoftware\Brave-Browser\Application\brave.exe"),
        ])
        .map(|p| (p, None)),
        "msedge" => check(vec![
            format!(r"{pf86}\Microsoft\Edge\Application\msedge.exe"),
            format!(r"{pf}\Microsoft\Edge\Application\msedge.exe"),
        ])
        .map(|p| (p, None)),
        "firefox" => check(vec![
            format!(r"{pf}\Mozilla Firefox\firefox.exe"),
            format!(r"{pf86}\Mozilla Firefox\firefox.exe"),
        ])
        .map(|p| (p, None)),
        "discord" => {
            if !local.is_empty() {
                let upd = format!(r"{local}\Discord\Update.exe");
                if std::path::Path::new(&upd).exists() {
                    return Some((upd, Some("--processStart Discord.exe".to_string())));
                }
                let disc_dir = std::path::PathBuf::from(format!(r"{local}\Discord"));
                if let Ok(entries) = std::fs::read_dir(&disc_dir) {
                    let mut app_dirs: Vec<_> = entries
                        .flatten()
                        .filter(|e| {
                            e.file_name().to_string_lossy().starts_with("app-")
                                && e.path().join("Discord.exe").exists()
                        })
                        .map(|e| e.path().join("Discord.exe"))
                        .collect();
                    app_dirs.sort();
                    if let Some(latest) = app_dirs.pop() {
                        return Some((latest.to_string_lossy().to_string(), None));
                    }
                }
            }
            None
        }
        "kakaotalk" => check(vec![
            format!(r"{pf86}\Kakao\KakaoTalk\KakaoTalk.exe"),
            format!(r"{pf}\Kakao\KakaoTalk\KakaoTalk.exe"),
            format!(r"{local}\Programs\Kakao\KakaoTalk\KakaoTalk.exe"),
        ])
        .map(|p| (p, None)),
        "spotify" => check(vec![
            format!(r"{appdata}\Spotify\Spotify.exe"),
            format!(r"{local}\Microsoft\WindowsApps\Spotify.exe"),
        ])
        .map(|p| (p, None)),
        "code" => check(vec![
            format!(r"{local}\Programs\Microsoft VS Code\Code.exe"),
            format!(r"{pf}\Microsoft VS Code\Code.exe"),
        ])
        .map(|p| (p, None)),
        "notion" => check(vec![
            format!(r"{local}\Programs\Notion\Notion.exe"),
            format!(r"{pf}\Notion\Notion.exe"),
        ])
        .map(|p| (p, None)),
        "steam" => check(vec![
            format!(r"{pf86}\Steam\steam.exe"),
            format!(r"{pf}\Steam\steam.exe"),
        ])
        .map(|p| (p, None)),
        _ => None,
    }
}

fn is_browser_exe(exe: &str) -> bool {
    matches!(exe, "chrome" | "msedge" | "brave" | "firefox")
}

fn normalize_browser_arg(raw_arg: &str) -> String {
    let t = raw_arg.trim();
    let lower = t.to_lowercase();
    let has_known_prefix = t.starts_with('-')
        || t.starts_with('"')
        || lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("file://")
        || lower.starts_with("about:")
        || lower.starts_with("chrome://")
        || lower.starts_with("edge://")
        || lower.starts_with("brave://")
        || lower.starts_with("ms-settings:")
        || t.contains(":\\")
        || t.starts_with("\\\\");
    if !has_known_prefix && t.contains('.') && !t.chars().any(char::is_whitespace) {
        format!("https://{t}")
    } else {
        t.to_string()
    }
}

pub fn resolve_app_launch(target: &str, args: Option<&str>) -> Result<(String, Option<String>), String> {
    let raw = target.trim();
    if raw.is_empty() {
        return Err("실행할 앱이나 주소가 비어 있습니다.".to_string());
    }
    let clean_args = args.map(str::trim).filter(|s| !s.is_empty());

    if clean_args.is_none() {
        if let Some((first, rest)) = raw.split_once(char::is_whitespace) {
            let rest_trimmed = rest.trim();
            if !rest_trimmed.is_empty() {
                if let Some(browser) = map_app_alias(first) {
                    if is_browser_exe(browser) {
                        return Ok((browser.to_string(), Some(normalize_browser_arg(rest_trimmed))));
                    }
                }
            }
        }
    }

    let mapped = map_app_alias(raw).unwrap_or(raw);
    let final_args = clean_args.map(|a| {
        if is_browser_exe(mapped) {
            normalize_browser_arg(a)
        } else {
            a.to_string()
        }
    });
    Ok((mapped.to_string(), final_args))
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn open_app_or_url(target: &str, args: Option<&str>) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let (raw_exe, raw_args) = resolve_app_launch(target, args)?;

    let (exe, launch_args) = if !raw_exe.contains("://")
        && !raw_exe.contains('\\')
        && !raw_exe.ends_with(':')
    {
        if let Some((resolved_path, default_arg)) = resolve_installed_app_path(&raw_exe) {
            (resolved_path, raw_args.or(default_arg))
        } else {
            (raw_exe.clone(), raw_args)
        }
    } else {
        (raw_exe.clone(), raw_args)
    };

    let op_w = to_wide_null("open");
    let file_w = to_wide_null(&exe);
    let params_w = launch_args.as_deref().map(to_wide_null);

    let ret = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op_w.as_ptr(),
            file_w.as_ptr(),
            params_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;

    if ret <= 32 {
        let exe_b64 = BASE64.encode(exe.as_bytes());
        let args_b64 = BASE64.encode(launch_args.as_deref().unwrap_or("").as_bytes());
        let is_plain_name = !exe.contains("://") && !exe.contains('\\') && !exe.contains(':');
        let ps_cmd = format!(
            r#"
$ErrorActionPreference = 'Stop'
$e = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{exe_b64}'))
$a = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{args_b64}'))
try {{
  if ($a) {{ Start-Process -FilePath $e -ArgumentList $a | Out-Null }}
  else {{ Start-Process -FilePath $e | Out-Null }}
  Write-Output 'LAUNCHED_DIRECT'
  exit 0
}} catch {{
  if ({plain_flag}) {{
    $sa = Get-StartApps -ErrorAction SilentlyContinue | Where-Object {{ $_.Name -like "*$e*" }} | Select-Object -First 1
    if ($sa -and $sa.AppID) {{
      Start-Process -FilePath 'explorer.exe' -ArgumentList ("shell:AppsFolder\" + $sa.AppID) | Out-Null
      Write-Output ('LAUNCHED_STARTAPP:' + $sa.Name)
      exit 0
    }}
  }}
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}}
"#,
            plain_flag = if is_plain_name { "$true" } else { "$false" },
        );
        let out = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
            .creation_flags(0x0800_0000)
            .output()
            .map_err(|e| format!("앱 또는 주소를 실행할 수 없습니다 ({exe}): {e}"))?;
        if !out.status.success() {
            let err_txt = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("앱 또는 주소를 실행할 수 없습니다 ({exe}): {err_txt}"));
        }
    }

    Ok(match launch_args {
        Some(a) => format!("{exe} {a}"),
        None => exe,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiElementInfo {
    pub name: String,
    pub control_type: String,
    pub x: i32,
    pub y: i32,
    pub is_ad: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiInspectResult {
    pub window_title: String,
    pub elements: Vec<UiElementInfo>,
}

pub fn is_likely_ad_label(label: &str) -> bool {
    let lower = label.to_lowercase();
    [
        "스폰서",
        "광고",
        "sponsored",
        "ad ·",
        "googleadservices",
        "doubleclick",
        "제휴 링크",
        "프로모션",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
}

#[derive(Deserialize)]
struct RawUiElement {
    name: String,
    #[serde(rename = "controlType")]
    control_type: String,
    x: i32,
    y: i32,
}

pub fn inspect_foreground_ui(
    window_title: Option<&str>,
    filter: Option<&str>,
    max_items: usize,
) -> Result<UiInspectResult, String> {
    use std::os::windows::process::CommandExt;
    let wins = list_visible_windows();
    let needle = window_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());

    let target_win = if let Some(n) = needle {
        wins.into_iter().find(|w| {
            let tl = w.title.trim().to_lowercase();
            tl != "pokat" && tl.contains(&n)
        })
    } else {
        wins.iter()
            .find(|w| w.is_foreground && w.title.trim().to_lowercase() != "pokat")
            .cloned()
            .or_else(|| {
                wins.into_iter()
                    .find(|w| w.title.trim().to_lowercase() != "pokat")
            })
    }
    .ok_or_else(|| "검사할 대상 창을 찾지 못했습니다.".to_string())?;

    let (sw, sh) = get_screen_metrics();
    let limit = max_items.clamp(5, 100);
    let filter_b64 = BASE64.encode(filter.unwrap_or("").trim().to_lowercase().as_bytes());

    let ps_script = format!(
        r#"
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$hwnd = [IntPtr]({hwnd})
$sw = [double]{sw}
$sh = [double]{sh}
$maxItems = {limit}
$filterText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{filter_b64}'))
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if (-not $root) {{ Write-Output '[]'; exit 0 }}
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$allowed = @(
  'ControlType.Button','ControlType.Hyperlink','ControlType.Edit','ControlType.ComboBox',
  'ControlType.MenuItem','ControlType.TabItem','ControlType.ListItem','ControlType.CheckBox',
  'ControlType.RadioButton','ControlType.TreeItem','ControlType.Slider'
)
$queue = New-Object System.Collections.Generic.Queue[object]
$queue.Enqueue(@{{ el = $root; depth = 0 }})
$visited = 0
$maxVisited = 2600
$maxDepth = 26
$seen = @{{}}
$items = New-Object System.Collections.Generic.List[object]
while ($queue.Count -gt 0 -and $visited -lt $maxVisited -and $items.Count -lt $maxItems) {{
  $node = $queue.Dequeue()
  $el = $node.el
  $depth = $node.depth
  $visited++
  if ($depth -gt 0) {{
    $cur = $el.Current
    $ct = $cur.ControlType.ProgrammaticName
    if ($allowed -contains $ct -and -not $cur.IsOffscreen) {{
      $nm = ''
      if ($cur.Name) {{ $nm = $cur.Name.Trim() }}
      if ($nm.Length -gt 0) {{
        $shortCt = $ct -replace '^ControlType\.',''
        $r = $cur.BoundingRectangle
        $validRect = (-not [double]::IsInfinity($r.Left)) -and (-not [double]::IsNaN($r.Left)) -and $r.Width -ge 8 -and $r.Height -ge 8
        if ($validRect) {{
          $cx = $r.Left + ($r.Width / 2.0)
          $cy = $r.Top + ($r.Height / 2.0)
          if ($cx -ge 0 -and $cx -le $sw -and $cy -ge 0 -and $cy -le $sh) {{
            $matchFilter = ($filterText.Length -eq 0) -or ($nm.ToLower().Contains($filterText)) -or ($shortCt.ToLower().Contains($filterText))
            if ($matchFilter) {{
              $nx = [int][math]::Max(0, [math]::Min(1000, [math]::Round(($cx / [math]::Max(1, $sw - 1)) * 1000)))
              $ny = [int][math]::Max(0, [math]::Min(1000, [math]::Round(($cy / [math]::Max(1, $sh - 1)) * 1000)))
              $label = if ($nm.Length -gt 120) {{ $nm.Substring(0, 120) }} else {{ $nm }}
              $key = ($label.ToLower()) + '|' + [int][math]::Floor($nx / 10) + '|' + [int][math]::Floor($ny / 10)
              if (-not $seen.ContainsKey($key)) {{
                $seen[$key] = $true
                $items.Add([pscustomobject]@{{
                  name = $label
                  controlType = $shortCt
                  x = $nx
                  y = $ny
                }})
              }}
            }}
          }}
        }}
      }}
    }}
  }}
  if ($depth -lt $maxDepth) {{
    $child = $walker.GetFirstChild($el)
    while ($child -ne $null) {{
      $queue.Enqueue(@{{ el = $child; depth = ($depth + 1) }})
      $child = $walker.GetNextSibling($child)
    }}
  }}
}}
if ($items.Count -eq 0) {{
  Write-Output '[]'
}} else {{
  $items | ConvertTo-Json -Compress -Depth 3
}}
"#,
        hwnd = target_win.hwnd,
        sw = sw,
        sh = sh,
        limit = limit,
        filter_b64 = filter_b64,
    );

    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|e| format!("UI 요소 검사 실행 실패: {e}"))?;

    let raw_out = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let parsed: Vec<RawUiElement> = if raw_out.is_empty() || raw_out == "[]" {
        vec![]
    } else if raw_out.starts_with('{') {
        serde_json::from_str::<RawUiElement>(&raw_out)
            .map(|one| vec![one])
            .unwrap_or_default()
    } else {
        serde_json::from_str::<Vec<RawUiElement>>(&raw_out).unwrap_or_default()
    };

    let elements = parsed
        .into_iter()
        .map(|el| {
            let is_ad = is_likely_ad_label(&el.name);
            UiElementInfo {
                name: el.name,
                control_type: el.control_type,
                x: el.x,
                y: el.y,
                is_ad,
            }
        })
        .collect();

    Ok(UiInspectResult {
        window_title: target_win.title,
        elements,
    })
}

pub fn clipboard_read() -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw -ErrorAction SilentlyContinue",
        ])
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|e| format!("클립보드 읽기 실패: {e}"))?;

    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let clipped = if text.chars().count() > 16_000 {
        let mut s: String = text.chars().take(16_000).collect();
        s.push_str("\n... [일부 생략됨]");
        s
    } else {
        text
    };
    Ok(clipped)
}

pub fn clipboard_write(text: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let b64 = BASE64.encode(text.as_bytes());
    let ps = format!(
        "$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{b64}')); Set-Clipboard -Value $t"
    );
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|e| format!("클립보드 복사 실패: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("클립보드 쓰기 실패: {err}"));
    }
    Ok(())
}

pub async fn system_control(action: &str) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let act = action.trim().to_lowercase();
    match act.as_str() {
        "volume_up" => {
            let mut batch = Vec::with_capacity(6);
            for _ in 0..3 {
                batch.push(make_key_input(0xAF, 0, KEYEVENTF_EXTENDEDKEY));
                batch.push(make_key_input(0xAF, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP));
            }
            send_inputs_batch(&batch)?;
            Ok("볼륨을 올렸습니다.".to_string())
        }
        "volume_down" => {
            let mut batch = Vec::with_capacity(6);
            for _ in 0..3 {
                batch.push(make_key_input(0xAE, 0, KEYEVENTF_EXTENDEDKEY));
                batch.push(make_key_input(0xAE, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP));
            }
            send_inputs_batch(&batch)?;
            Ok("볼륨을 내렸습니다.".to_string())
        }
        "volume_mute" | "mute" => {
            send_inputs_batch(&[
                make_key_input(0xAD, 0, KEYEVENTF_EXTENDEDKEY),
                make_key_input(0xAD, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP),
            ])?;
            Ok("음소거 상태를 전환했습니다.".to_string())
        }
        "media_play_pause" | "play_pause" => {
            send_inputs_batch(&[
                make_key_input(0xB3, 0, KEYEVENTF_EXTENDEDKEY),
                make_key_input(0xB3, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP),
            ])?;
            Ok("미디어 재생/일시정지를 전환했습니다.".to_string())
        }
        "media_next" => {
            send_inputs_batch(&[
                make_key_input(0xB0, 0, KEYEVENTF_EXTENDEDKEY),
                make_key_input(0xB0, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP),
            ])?;
            Ok("다음 트랙으로 이동했습니다.".to_string())
        }
        "media_prev" => {
            send_inputs_batch(&[
                make_key_input(0xB1, 0, KEYEVENTF_EXTENDEDKEY),
                make_key_input(0xB1, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP),
            ])?;
            Ok("이전 트랙으로 이동했습니다.".to_string())
        }
        "lock_screen" | "lock" => {
            std::process::Command::new("rundll32.exe")
                .args(["user32.dll,LockWorkStation"])
                .creation_flags(0x0800_0000)
                .spawn()
                .map_err(|e| format!("화면 잠금 실패: {e}"))?;
            Ok("Windows 화면을 잠갔습니다.".to_string())
        }
        _ => Err(format!("지원하지 않는 시스템 제어 명령입니다: {action}")),
    }
}

pub fn send_notification(title: &str, message: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let t_b64 = BASE64.encode(title.trim().as_bytes());
    let m_b64 = BASE64.encode(message.trim().as_bytes());
    let ps = format!(
        r#"
$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{t_b64}'))
$m = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{m_b64}'))
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.BalloonTipTitle = $t
$n.BalloonTipText = $m
$n.Visible = $true
$n.ShowBalloonTip(4000)
Start-Sleep -Milliseconds 1200
$n.Dispose()
"#
    );
    std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &ps])
        .creation_flags(0x0800_0000)
        .spawn()
        .map_err(|e| format!("알림 전송 실패: {e}"))?;
    Ok(())
}

/// Captures a screen rectangle as raw 32-bit BGRA pixels via Win32 GDI.
fn capture_rect_bgra(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    if w <= 0 || h <= 0 {
        return Err("캡처 영역 크기가 유효하지 않습니다.".to_string());
    }
    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        if hdc_screen.is_null() {
            return Err("GetDC(0) failed".to_string());
        }
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.is_null() {
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("CreateCompatibleDC failed".to_string());
        }
        let hbm = CreateCompatibleBitmap(hdc_screen, w, h);
        if hbm.is_null() {
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("CreateCompatibleBitmap failed".to_string());
        }
        let old = SelectObject(hdc_mem, hbm);
        let blt_ok = BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, x, y, SRCCOPY);

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [RGBQUAD { rgbBlue: 0, rgbGreen: 0, rgbRed: 0, rgbReserved: 0 }; 1],
        };

        let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
        let lines = if blt_ok != 0 {
            GetDIBits(
                hdc_mem,
                hbm,
                0,
                h as u32,
                buf.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        SelectObject(hdc_mem, old);
        DeleteObject(hbm);
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);

        if blt_ok == 0 || lines == 0 {
            return Err("화면 캡처(BitBlt/GetDIBits)에 실패했습니다.".to_string());
        }
        Ok(buf)
    }
}

pub fn capture_rect_png(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<u8>, String> {
    let bgra = capture_rect_bgra(x, y, w, h)?;
    let mut img = ImageBuffer::<Rgba<u8>, Vec<u8>>::new(w as u32, h as u32);
    for (i, pixel) in img.pixels_mut().enumerate() {
        let base = i * 4;
        *pixel = Rgba([bgra[base + 2], bgra[base + 1], bgra[base], 255]);
    }
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenCaptureResult {
    pub image_base64: String,
    pub mime_type: String,
    pub screen_width: i32,
    pub screen_height: i32,
    pub image_width: u32,
    pub image_height: u32,
    pub cursor: CursorPosition,
    pub active_window: String,
}

const DIGIT_3X5: [[u8; 5]; 10] = [
    [0b111, 0b101, 0b101, 0b101, 0b111], // 0
    [0b010, 0b110, 0b010, 0b010, 0b111], // 1
    [0b111, 0b001, 0b111, 0b100, 0b111], // 2
    [0b111, 0b001, 0b111, 0b001, 0b111], // 3
    [0b101, 0b101, 0b111, 0b001, 0b001], // 4
    [0b111, 0b100, 0b111, 0b001, 0b111], // 5
    [0b111, 0b100, 0b111, 0b101, 0b111], // 6
    [0b111, 0b001, 0b010, 0b010, 0b010], // 7
    [0b111, 0b101, 0b111, 0b101, 0b111], // 8
    [0b111, 0b101, 0b111, 0b001, 0b111], // 9
];

fn blend_pixel(img: &mut RgbImage, x: i32, y: i32, r: u8, g: u8, b: u8, alpha: f32) {
    if x < 0 || y < 0 || x >= img.width() as i32 || y >= img.height() as i32 {
        return;
    }
    let p = img.get_pixel_mut(x as u32, y as u32);
    let inv = 1.0 - alpha;
    p[0] = (p[0] as f32 * inv + r as f32 * alpha).round() as u8;
    p[1] = (p[1] as f32 * inv + g as f32 * alpha).round() as u8;
    p[2] = (p[2] as f32 * inv + b as f32 * alpha).round() as u8;
}

fn draw_badge_digits(img: &mut RgbImage, x0: i32, y0: i32, value: u32) {
    let w = 24i32;
    let h = 11i32;
    for dy in 0..h {
        for dx in 0..w {
            blend_pixel(img, x0 + dx, y0 + dy, 0, 119, 255, 0.85);
        }
    }
    let d0 = ((value / 100) % 10) as usize;
    let d1 = ((value / 10) % 10) as usize;
    let d2 = (value % 10) as usize;
    let digits = [d0, d1, d2];
    for (idx, &d) in digits.iter().enumerate() {
        let gx = x0 + 3 + (idx as i32) * 7;
        let gy = y0 + 3;
        for (ry, &row) in DIGIT_3X5[d].iter().enumerate() {
            for rx in 0..3 {
                if (row >> (2 - rx)) & 1 == 1 {
                    let px = gx + rx;
                    let py = gy + ry as i32;
                    blend_pixel(img, px, py, 255, 255, 255, 1.0);
                }
            }
        }
    }
}

fn draw_coord_grid_rgb(img: &mut RgbImage) {
    let iw = img.width() as i32;
    let ih = img.height() as i32;
    for i in 1..10 {
        let gx = (iw * i) / 10;
        let gy = (ih * i) / 10;
        for y in 0..ih {
            if (y / 4) % 2 == 0 {
                blend_pixel(img, gx, y, 0, 119, 255, 0.35);
            }
        }
        for x in 0..iw {
            if (x / 4) % 2 == 0 {
                blend_pixel(img, x, gy, 0, 119, 255, 0.35);
            }
        }
        draw_badge_digits(img, (gx - 12).clamp(0, iw - 24), 2, (i * 100) as u32);
        draw_badge_digits(img, 2, (gy - 5).clamp(0, ih - 11), (i * 100) as u32);
    }
}

pub fn capture_screen_jpeg(max_width: u32, draw_grid: bool) -> Result<ScreenCaptureResult, String> {
    let (sw, sh) = get_screen_metrics();
    let bgra = capture_rect_bgra(0, 0, sw, sh)?;
    let mut rgb = RgbImage::new(sw as u32, sh as u32);
    for (i, pixel) in rgb.pixels_mut().enumerate() {
        let base = i * 4;
        *pixel = image::Rgb([bgra[base + 2], bgra[base + 1], bgra[base]]);
    }

    let mut resized = if (sw as u32) > max_width && max_width >= 320 {
        let scale = max_width as f64 / sw as f64;
        let nh = ((sh as f64) * scale).round().max(180.0) as u32;
        image::imageops::resize(&rgb, max_width, nh, FilterType::Triangle)
    } else {
        rgb
    };

    if draw_grid {
        draw_coord_grid_rgb(&mut resized);
    }

    let iw = resized.width();
    let ih = resized.height();
    let mut jpeg_bytes = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut jpeg_bytes, 74);
    enc.encode_image(&resized).map_err(|e| e.to_string())?;

    Ok(ScreenCaptureResult {
        image_base64: BASE64.encode(&jpeg_bytes),
        mime_type: "image/jpeg".to_string(),
        screen_width: sw,
        screen_height: sh,
        image_width: iw,
        image_height: ih,
        cursor: get_cursor_position(),
        active_window: get_foreground_window_title(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn input_struct_is_40_bytes_on_x64() {
        assert_eq!(input_struct_size(), 40);
    }

    #[test]
    fn coord_mapping_and_clamping() {
        assert_eq!(resolve_coords_with_metrics(0.0, 0.0, "normalized_1000", 1920, 1080), (0, 0));
        assert_eq!(resolve_coords_with_metrics(1000.0, 1000.0, "normalized_1000", 1920, 1080), (1919, 1079));
        assert_eq!(resolve_coords_with_metrics(-50.0, 1500.0, "normalized_1000", 1920, 1080), (0, 1079));
        assert_eq!(resolve_coords_with_metrics(500.0, 500.0, "normalized_1000", 1920, 1080), (960, 540));
        assert_eq!(resolve_coords_with_metrics(2000.0, -5.0, "pixels", 1920, 1080), (1919, 0));
    }

    #[test]
    fn screen_and_cursor_are_valid() {
        let (w, h) = get_screen_metrics();
        assert!(w >= 320 && h >= 200);
        let cur = get_cursor_position();
        assert_eq!(cur.screen_width, w);
        assert!(cur.norm_x >= 0 && cur.norm_x <= 1000);
    }

    #[test]
    fn enum_windows_runs_safely() {
        let _wins = list_visible_windows();
    }

    #[test]
    fn gdi_capture_returns_valid_jpeg() {
        let res = capture_screen_jpeg(960, true).expect("GDI screen capture should succeed");
        assert!(!res.image_base64.is_empty());
        assert_eq!(res.image_width, 960);
        let bytes = BASE64.decode(&res.image_base64).unwrap();
        assert_eq!(&bytes[0..2], &[0xFF, 0xD8]); // JPEG SOI marker
    }

    #[test]
    fn resolve_app_launch_handles_browser_and_url() {
        assert_eq!(
            resolve_app_launch("크롬", Some("https://www.youtube.com")).unwrap(),
            ("chrome".to_string(), Some("https://www.youtube.com".to_string()))
        );
        assert_eq!(
            resolve_app_launch("chrome https://www.youtube.com/watch?v=1&t=2", None).unwrap(),
            (
                "chrome".to_string(),
                Some("https://www.youtube.com/watch?v=1&t=2".to_string())
            )
        );
        assert_eq!(
            resolve_app_launch("브레이브", Some("youtube.com")).unwrap(),
            ("brave".to_string(), Some("https://youtube.com".to_string()))
        );
        assert_eq!(
            resolve_app_launch("https://www.youtube.com", None).unwrap(),
            ("https://www.youtube.com".to_string(), None)
        );
    }

    #[test]
    fn ad_label_detection_works() {
        assert!(is_likely_ad_label("스폰서 - 게임 사전예약"));
        assert!(is_likely_ad_label("Sponsored Link — Open"));
        assert!(is_likely_ad_label("광고 · 지금 확인하기"));
        assert!(!is_likely_ad_label("일반 브이로그 12:34"));
    }

    #[test]
    fn map_app_alias_covers_korean_and_web_apps() {
        assert_eq!(map_app_alias("유튜브"), Some("https://www.youtube.com"));
        assert_eq!(map_app_alias("네이버"), Some("https://www.naver.com"));
        assert_eq!(map_app_alias("카카오톡"), Some("kakaotalk"));
        assert_eq!(map_app_alias("카톡"), Some("kakaotalk"));
        assert_eq!(map_app_alias("구글"), Some("https://www.google.com"));
        assert_eq!(map_app_alias("크롬"), Some("chrome"));
        assert_eq!(map_app_alias("메모장"), Some("notepad.exe"));
    }
}
