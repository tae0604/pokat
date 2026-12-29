#![cfg_attr(not(test), windows_subsystem = "windows")]

mod nsis_runner;
mod render;

use std::ffi::c_void;
use std::mem::size_of;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use render::{
    detect_mode_from_versions, render_frame, HitLayout, HoverTarget, InstallMode, UiPhase, UiState,
    APP_VERSION, LOGICAL_H, LOGICAL_W,
};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, EndPaint,
    GetDC, InvalidateRect, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    DIB_RGB_COLORS, PAINTSTRUCT, RGBQUAD, SRCCOPY,
};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    ReleaseCapture, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT, VK_ESCAPE, VK_RETURN, VK_SPACE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetClientRect, GetMessageW,
    GetSystemMetrics, GetWindowRect, KillTimer, LoadCursorW, LoadIconW, PostMessageW,
    PostQuitMessage, RegisterClassExW, SendMessageW, SetCursor, SetForegroundWindow, SetTimer,
    SetWindowPos, ShowWindow, TranslateMessage, HTCAPTION, HWND_TOPMOST, IDC_ARROW, IDC_HAND, MSG,
    SM_CXSCREEN, SM_CYSCREEN, SWP_NOMOVE, SWP_NOSIZE, SW_MINIMIZE, SW_SHOW, WM_APP, WM_CLOSE,
    WM_DESTROY, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE,
    WM_NCLBUTTONDOWN, WM_PAINT, WM_SETCURSOR, WM_TIMER, WNDCLASSEXW, WS_CLIPCHILDREN,
    WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU,
};

const WM_APP_PROGRESS: u32 = WM_APP + 10;
const WM_MOUSELEAVE: u32 = 0x02A3;
const TIMER_ID: usize = 1;
const TIMER_MS: u32 = 33;
const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
const DWMWCP_ROUND: u32 = 2;

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(
        hwnd: HWND,
        dw_attribute: u32,
        pv_attribute: *const c_void,
        cb_attribute: u32,
    ) -> i32;
}

#[link(name = "user32")]
extern "system" {
    fn GetDpiForWindow(hwnd: HWND) -> u32;
    fn GetDpiForSystem() -> u32;
}

#[link(name = "kernel32")]
extern "system" {
    fn AttachConsole(dw_process_id: u32) -> i32;
}

const ATTACH_PARENT_PROCESS: u32 = 0xFFFF_FFFF;

struct WorkerUpdate {
    progress: f32,
    status: String,
    finished: Option<Result<(), String>>,
}

struct AppContext {
    ui: UiState,
    hits: HitLayout,
    dpi: u32,
    auto_start: bool,
    tracking_leave: bool,
    install_started_at: Option<Instant>,
    done_at: Option<Instant>,
    launched: bool,
    worker: Arc<Mutex<WorkerUpdate>>,
    canvas_buf: Vec<u8>,
    canvas_w: i32,
    canvas_h: i32,
}

fn app_ctx() -> &'static Mutex<AppContext> {
    static CTX: OnceLock<Mutex<AppContext>> = OnceLock::new();
    CTX.get_or_init(|| {
        let existing = nsis_runner::detect_existing_install();
        let installed_ver = existing.as_ref().and_then(|e| e.version.clone());
        let mode = detect_mode_from_versions(installed_ver.as_deref(), APP_VERSION);
        let install_dir = nsis_runner::default_install_dir(existing.as_ref());
        Mutex::new(AppContext {
            ui: UiState {
                mode,
                installed_version: installed_ver,
                install_dir,
                create_desktop_shortcut: true,
                phase: UiPhase::Ready,
                hover: HoverTarget::None,
                pressed: HoverTarget::None,
            },
            hits: HitLayout::default(),
            dpi: 96,
            auto_start: false,
            tracking_leave: false,
            install_started_at: None,
            done_at: None,
            launched: false,
            worker: Arc::new(Mutex::new(WorkerUpdate {
                progress: 0.0,
                status: String::new(),
                finished: None,
            })),
            canvas_buf: Vec::new(),
            canvas_w: 0,
            canvas_h: 0,
        })
    })
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn save_bgra_png(path: &Path, bgra: &[u8], w: u32, h: u32) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for i in (0..rgba.len()).step_by(4) {
        rgba[i] = bgra[i + 2];
        rgba[i + 1] = bgra[i + 1];
        rgba[i + 2] = bgra[i];
        rgba[i + 3] = 255;
    }
    image::save_buffer(path, &rgba, w, h, image::ColorType::Rgba8).map_err(|e| e.to_string())
}

fn start_install(hwnd: HWND) {
    let (install_dir, desktop_shortcut, worker_arc) = {
        let mut ctx = match app_ctx().lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if matches!(ctx.ui.phase, UiPhase::Installing { .. }) {
            return;
        }
        ctx.ui.phase = UiPhase::Installing {
            progress: 0.06,
            status: "설치 파일 준비 중...".to_string(),
            anim_t: 0.0,
        };
        ctx.ui.hover = HoverTarget::None;
        ctx.ui.pressed = HoverTarget::None;
        ctx.install_started_at = Some(Instant::now());
        ctx.done_at = None;
        ctx.launched = false;
        if let Ok(mut w) = ctx.worker.lock() {
            w.progress = 0.06;
            w.status = "설치 파일 준비 중...".to_string();
            w.finished = None;
        }
        (
            ctx.ui.install_dir.clone(),
            ctx.ui.create_desktop_shortcut,
            ctx.worker.clone(),
        )
    };

    unsafe {
        SetTimer(hwnd, TIMER_ID, TIMER_MS, None);
        InvalidateRect(hwnd, std::ptr::null(), 0);
    }

    let hwnd_raw = hwnd as isize;
    std::thread::spawn(move || {
        let res = nsis_runner::run_embedded_nsis(&install_dir, desktop_shortcut, |p, status| {
            if let Ok(mut w) = worker_arc.lock() {
                w.progress = p;
                w.status = status.to_string();
            }
            unsafe {
                PostMessageW(hwnd_raw as HWND, WM_APP_PROGRESS, 0, 0);
            }
        });
        if let Ok(mut w) = worker_arc.lock() {
            w.finished = Some(res);
        }
        unsafe {
            PostMessageW(hwnd_raw as HWND, WM_APP_PROGRESS, 0, 0);
        }
    });
}

fn finish_and_launch(hwnd: HWND) {
    let install_dir = {
        let mut ctx = match app_ctx().lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if ctx.launched {
            return;
        }
        ctx.launched = true;
        ctx.ui.install_dir.clone()
    };
    let _ = nsis_runner::launch_installed_pokat(&install_dir);
    unsafe {
        KillTimer(hwnd, TIMER_ID);
        PostMessageW(hwnd, WM_CLOSE, 0, 0);
    }
}

fn handle_click_target(hwnd: HWND, target: HoverTarget) {
    match target {
        HoverTarget::Minimize => unsafe {
            ShowWindow(hwnd, SW_MINIMIZE);
        },
        HoverTarget::Close => unsafe {
            let can_close = app_ctx()
                .lock()
                .map(|c| !matches!(c.ui.phase, UiPhase::Installing { .. }))
                .unwrap_or(true);
            if can_close {
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
            }
        },
        HoverTarget::ChangeDir => {
            let initial = app_ctx()
                .lock()
                .map(|c| c.ui.install_dir.clone())
                .unwrap_or_default();
            if let Some(chosen) = nsis_runner::pick_folder_dialog(hwnd, &initial) {
                if let Ok(mut ctx) = app_ctx().lock() {
                    ctx.ui.install_dir = chosen;
                }
                unsafe {
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                }
            }
        }
        HoverTarget::DesktopCheckbox => {
            if let Ok(mut ctx) = app_ctx().lock() {
                ctx.ui.create_desktop_shortcut = !ctx.ui.create_desktop_shortcut;
            }
            unsafe {
                InvalidateRect(hwnd, std::ptr::null(), 0);
            }
        }
        HoverTarget::PrimaryBtn => {
            let action = app_ctx().lock().ok().map(|c| match c.ui.phase {
                UiPhase::Ready | UiPhase::Error(_) => 1,
                UiPhase::Done => 2,
                UiPhase::Installing { .. } => 0,
            });
            match action {
                Some(1) => start_install(hwnd),
                Some(2) => finish_and_launch(hwnd),
                _ => {}
            }
        }
        HoverTarget::SecondaryBtn => {
            let is_err = app_ctx()
                .lock()
                .map(|c| matches!(c.ui.phase, UiPhase::Error(_)))
                .unwrap_or(false);
            if is_err {
                unsafe {
                    PostMessageW(hwnd, WM_CLOSE, 0, 0);
                }
            }
        }
        HoverTarget::None => {}
    }
}

fn paint_window(hwnd: HWND) {
    unsafe {
        let mut ps: PAINTSTRUCT = std::mem::zeroed();
        let hdc = BeginPaint(hwnd, &mut ps);
        let mut rc = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        GetClientRect(hwnd, &mut rc);
        let w = (rc.right - rc.left).max(1);
        let h = (rc.bottom - rc.top).max(1);
        let dpi = GetDpiForWindow(hwnd).max(96);

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [RGBQUAD {
                rgbBlue: 0,
                rgbGreen: 0,
                rgbRed: 0,
                rgbReserved: 0,
            }; 1],
        };

        let hdc_mem = CreateCompatibleDC(hdc);
        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if !hbm.is_null() && !bits.is_null() {
            let old_bm = SelectObject(hdc_mem, hbm);
            let byte_len = (w * h * 4) as usize;
            if let Ok(mut ctx) = app_ctx().lock() {
                ctx.dpi = dpi;
                if ctx.canvas_w != w || ctx.canvas_h != h || ctx.canvas_buf.len() != byte_len {
                    ctx.canvas_w = w;
                    ctx.canvas_h = h;
                    ctx.canvas_buf.resize(byte_len, 255);
                }
                let ui_snapshot = ctx.ui.clone();
                let mut local_buf = std::mem::take(&mut ctx.canvas_buf);
                let hits = render_frame(&mut local_buf, w, h, dpi, &ui_snapshot);
                ctx.canvas_buf = local_buf;
                ctx.hits = hits;
                std::ptr::copy_nonoverlapping(ctx.canvas_buf.as_ptr(), bits as *mut u8, byte_len);
            }
            BitBlt(hdc, 0, 0, w, h, hdc_mem, 0, 0, SRCCOPY);
            SelectObject(hdc_mem, old_bm);
            DeleteObject(hbm);
        }
        DeleteDC(hdc_mem);
        EndPaint(hwnd, &ps);
    }
}

fn sync_worker_state(hwnd: HWND) {
    let mut should_invalidate = false;
    let mut should_launch = false;

    if let Ok(mut ctx) = app_ctx().lock() {
        let (prog, status, fin) = match ctx.worker.lock() {
            Ok(mut w) => (w.progress, w.status.clone(), w.finished.take()),
            Err(_) => return,
        };

        if let Some(res) = fin {
            match res {
                Ok(()) => {
                    ctx.ui.phase = UiPhase::Done;
                    ctx.done_at = Some(Instant::now());
                    should_invalidate = true;
                }
                Err(msg) => {
                    ctx.ui.phase = UiPhase::Error(msg);
                    unsafe {
                        KillTimer(hwnd, TIMER_ID);
                    }
                    should_invalidate = true;
                }
            }
        } else {
            let started_at = ctx.install_started_at;
            if let UiPhase::Installing {
                progress,
                status: cur_status,
                anim_t,
            } = &mut ctx.ui.phase
            {
                *progress = (*progress + (prog - *progress) * 0.25).max(prog * 0.92).min(0.99);
                if !status.is_empty() {
                    *cur_status = status;
                }
                if let Some(started) = started_at {
                    *anim_t = started.elapsed().as_secs_f32();
                }
                should_invalidate = true;
            } else if matches!(ctx.ui.phase, UiPhase::Done) {
                if let Some(done_at) = ctx.done_at {
                    if done_at.elapsed() >= Duration::from_millis(750) {
                        should_launch = true;
                    }
                }
            }
        }
    }

    if should_invalidate {
        unsafe {
            InvalidateRect(hwnd, std::ptr::null(), 0);
        }
    }
    if should_launch {
        finish_and_launch(hwnd);
    }
}

fn lparam_point(lparam: LPARAM) -> (i32, i32) {
    let x = (lparam & 0xFFFF) as i16 as i32;
    let y = ((lparam >> 16) & 0xFFFF) as i16 as i32;
    (x, y)
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            paint_window(hwnd);
            0
        }
        WM_MOUSEMOVE => {
            let (x, y) = lparam_point(lparam);
            let changed = if let Ok(mut ctx) = app_ctx().lock() {
                if !ctx.tracking_leave {
                    let mut tme = TRACKMOUSEEVENT {
                        cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    TrackMouseEvent(&mut tme);
                    ctx.tracking_leave = true;
                }
                let hit = ctx.hits.hit_test(x, y);
                let prev = ctx.ui.hover;
                ctx.ui.hover = hit;
                prev != hit
            } else {
                false
            };
            if changed {
                InvalidateRect(hwnd, std::ptr::null(), 0);
            }
            0
        }
        WM_MOUSELEAVE => {
            let changed = if let Ok(mut ctx) = app_ctx().lock() {
                ctx.tracking_leave = false;
                let prev = ctx.ui.hover;
                ctx.ui.hover = HoverTarget::None;
                ctx.ui.pressed = HoverTarget::None;
                prev != HoverTarget::None
            } else {
                false
            };
            if changed {
                InvalidateRect(hwnd, std::ptr::null(), 0);
            }
            0
        }
        WM_SETCURSOR => {
            let is_interactive = app_ctx()
                .lock()
                .map(|c| c.ui.hover != HoverTarget::None)
                .unwrap_or(false);
            let cursor_id = if is_interactive { IDC_HAND } else { IDC_ARROW };
            SetCursor(LoadCursorW(std::ptr::null_mut(), cursor_id));
            1
        }
        WM_LBUTTONDOWN => {
            let (x, y) = lparam_point(lparam);
            let hit = app_ctx()
                .lock()
                .map(|c| c.hits.hit_test(x, y))
                .unwrap_or(HoverTarget::None);
            if hit == HoverTarget::None {
                ReleaseCapture();
                SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION as usize, 0);
            } else {
                if let Ok(mut ctx) = app_ctx().lock() {
                    ctx.ui.pressed = hit;
                }
                InvalidateRect(hwnd, std::ptr::null(), 0);
            }
            0
        }
        WM_LBUTTONUP => {
            let (x, y) = lparam_point(lparam);
            let fire = if let Ok(mut ctx) = app_ctx().lock() {
                let hit = ctx.hits.hit_test(x, y);
                let pressed = ctx.ui.pressed;
                ctx.ui.pressed = HoverTarget::None;
                if pressed != HoverTarget::None && pressed == hit {
                    Some(hit)
                } else {
                    None
                }
            } else {
                None
            };
            InvalidateRect(hwnd, std::ptr::null(), 0);
            if let Some(target) = fire {
                handle_click_target(hwnd, target);
            }
            0
        }
        WM_KEYDOWN => {
            let vk = wparam as u16;
            if vk == VK_RETURN || vk == VK_SPACE {
                let trigger = app_ctx().lock().ok().and_then(|c| match c.ui.phase {
                    UiPhase::Ready | UiPhase::Error(_) => Some(HoverTarget::PrimaryBtn),
                    UiPhase::Done => Some(HoverTarget::PrimaryBtn),
                    UiPhase::Installing { .. } => None,
                });
                if let Some(t) = trigger {
                    handle_click_target(hwnd, t);
                }
            } else if vk == VK_ESCAPE {
                handle_click_target(hwnd, HoverTarget::Close);
            }
            0
        }
        WM_TIMER if wparam == TIMER_ID => {
            sync_worker_state(hwnd);
            0
        }
        WM_APP_PROGRESS => {
            sync_worker_state(hwnd);
            0
        }
        WM_CLOSE => {
            KillTimer(hwnd, TIMER_ID);
            PostQuitMessage(0);
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn create_main_window() -> Result<HWND, String> {
    unsafe {
        let hinst = GetModuleHandleW(std::ptr::null());
        let class_name = to_wide_null("PokatSetupWindowClass");
        let title = to_wide_null("Pokat 설치");
        let icon = LoadIconW(hinst, 1usize as *const u16);

        let wc = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            style: 0,
            lpfnWndProc: Some(wnd_proc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinst,
            hIcon: icon,
            hCursor: LoadCursorW(std::ptr::null_mut(), IDC_ARROW),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class_name.as_ptr(),
            hIconSm: icon,
        };
        RegisterClassExW(&wc);

        let dpi = GetDpiForSystem().max(96);
        let scale = dpi as f32 / 96.0;
        let win_w = (LOGICAL_W as f32 * scale).round() as i32;
        let win_h = (LOGICAL_H as f32 * scale).round() as i32;
        let sw = GetSystemMetrics(SM_CXSCREEN);
        let sh = GetSystemMetrics(SM_CYSCREEN);
        let x = ((sw - win_w) / 2).max(0);
        let y = ((sh - win_h) / 2).max(0);

        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            title.as_ptr(),
            WS_POPUP | WS_MINIMIZEBOX | WS_SYSMENU | WS_CLIPCHILDREN,
            x,
            y,
            win_w,
            win_h,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            hinst,
            std::ptr::null(),
        );
        if hwnd.is_null() {
            return Err("설치 창을 생성하지 못했습니다.".to_string());
        }
        let pref = DWMWCP_ROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &pref as *const u32 as *const c_void,
            size_of::<u32>() as u32,
        );
        Ok(hwnd)
    }
}

fn capture_window_screen(hwnd: HWND, out_path: &Path) -> Result<(), String> {
    unsafe {
        let mut rc = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        GetWindowRect(hwnd, &mut rc);
        let pad = 28;
        let sw = GetSystemMetrics(SM_CXSCREEN);
        let sh = GetSystemMetrics(SM_CYSCREEN);
        let x0 = (rc.left - pad).max(0);
        let y0 = (rc.top - pad).max(0);
        let x1 = (rc.right + pad).min(sw);
        let y1 = (rc.bottom + pad).min(sh);
        let w = (x1 - x0).max(1);
        let h = (y1 - y0).max(1);

        let hdc_screen = GetDC(std::ptr::null_mut());
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [RGBQUAD {
                rgbBlue: 0,
                rgbGreen: 0,
                rgbRed: 0,
                rgbReserved: 0,
            }; 1],
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc_screen, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if hbm.is_null() || bits.is_null() {
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("화면 캡처 DIB 생성 실패".to_string());
        }
        let old = SelectObject(hdc_mem, hbm);
        BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, x0, y0, SRCCOPY);
        let slice = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);
        let res = save_bgra_png(out_path, slice, w as u32, h as u32);
        SelectObject(hdc_mem, old);
        DeleteObject(hbm);
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
        res
    }
}

fn write_console_line(msg: &str) {
    unsafe {
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }
    println!("{msg}");
}

fn run_preview_state(state_name: &str, out_path: &Path, dpi: u32) -> Result<(), String> {
    let scale = dpi as f32 / 96.0;
    let w = (LOGICAL_W as f32 * scale).round() as i32;
    let h = (LOGICAL_H as f32 * scale).round() as i32;
    let mut ui = UiState {
        mode: InstallMode::Fresh,
        installed_version: None,
        install_dir: r"C:\Users\PokatUser\AppData\Local\Pokat".to_string(),
        create_desktop_shortcut: true,
        phase: UiPhase::Ready,
        hover: HoverTarget::None,
        pressed: HoverTarget::None,
    };
    match state_name {
        "ready" => {}
        "update" => {
            ui.mode = InstallMode::Update;
            ui.installed_version = Some("0.9.4".to_string());
        }
        "reinstall" => {
            ui.mode = InstallMode::Reinstall;
            ui.installed_version = Some(APP_VERSION.to_string());
        }
        "installing" => {
            ui.phase = UiPhase::Installing {
                progress: 0.62,
                status: "Pokat 설치 중...".to_string(),
                anim_t: 0.85,
            };
        }
        "done" => {
            ui.phase = UiPhase::Done;
        }
        "error" => {
            ui.phase = UiPhase::Error("설치 파일에 접근할 수 없습니다. 실행 중인 Pokat을 닫고 다시 시도해 주세요.".to_string());
        }
        other => return Err(format!("unknown preview state: {other}")),
    }
    let mut buf = vec![255u8; (w * h * 4) as usize];
    let _ = render_frame(&mut buf, w, h, dpi, &ui);
    save_bgra_png(out_path, &buf, w as u32, h as u32)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    if args.iter().any(|a| a == "--verify-payload") {
        let len = nsis_runner::EMBEDDED_NSIS_PAYLOAD.len();
        let mz_ok = len >= 2
            && nsis_runner::EMBEDDED_NSIS_PAYLOAD[0] == b'M'
            && nsis_runner::EMBEDDED_NSIS_PAYLOAD[1] == b'Z';
        let hash = nsis_runner::payload_sha256_hex();
        write_console_line(&format!("payload_bytes={len} mz_ok={mz_ok} sha256={hash}"));
        std::process::exit(if len > 0 && mz_ok { 0 } else { 1 });
    }

    if let Some(state_arg) = args.iter().find_map(|a| a.strip_prefix("--preview-state=")) {
        let out_arg = args
            .iter()
            .find_map(|a| a.strip_prefix("--preview-out="))
            .unwrap_or("preview.png");
        let dpi: u32 = args
            .iter()
            .find_map(|a| a.strip_prefix("--preview-dpi="))
            .and_then(|s| s.parse().ok())
            .unwrap_or(144);
        if let Err(e) = run_preview_state(state_arg, Path::new(out_arg), dpi) {
            write_console_line(&format!("preview failed: {e}"));
            std::process::exit(1);
        }
        std::process::exit(0);
    }

    if let Some(out_arg) = args.iter().find_map(|a| a.strip_prefix("--preview-window=")) {
        let hwnd = match create_main_window() {
            Ok(h) => h,
            Err(e) => {
                write_console_line(&e);
                std::process::exit(1);
            }
        };
        unsafe {
            ShowWindow(hwnd, SW_SHOW);
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
            SetForegroundWindow(hwnd);
            InvalidateRect(hwnd, std::ptr::null(), 0);
            let deadline = Instant::now() + Duration::from_millis(450);
            let mut msg: MSG = std::mem::zeroed();
            while Instant::now() < deadline {
                let pending = windows_sys::Win32::UI::WindowsAndMessaging::PeekMessageW(
                    &mut msg,
                    std::ptr::null_mut(),
                    0,
                    0,
                    windows_sys::Win32::UI::WindowsAndMessaging::PM_REMOVE,
                );
                if pending != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                } else {
                    std::thread::sleep(Duration::from_millis(16));
                }
            }
        }
        let capture_res = capture_window_screen(hwnd, Path::new(out_arg));
        if let Err(e) = capture_res {
            write_console_line(&format!("window capture failed: {e}"));
            std::process::exit(1);
        }
        std::process::exit(0);
    }

    let is_silent = args
        .iter()
        .any(|a| a.eq_ignore_ascii_case("/S") || a.eq_ignore_ascii_case("--silent"));
    if is_silent {
        let code = nsis_runner::run_embedded_nsis_silent_passthrough(&args).unwrap_or(1);
        std::process::exit(code);
    }

    let auto_start = args.iter().any(|a| {
        a.eq_ignore_ascii_case("/AUTO")
            || a.eq_ignore_ascii_case("/P")
            || a.eq_ignore_ascii_case("/UPDATE")
    });
    if let Ok(mut ctx) = app_ctx().lock() {
        ctx.auto_start = auto_start;
    }

    let hwnd = match create_main_window() {
        Ok(h) => h,
        Err(_) => std::process::exit(1),
    };

    unsafe {
        ShowWindow(hwnd, SW_SHOW);
        SetForegroundWindow(hwnd);
        if auto_start {
            start_install(hwnd);
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_install_directory() {
        assert_eq!(
            nsis_runner::normalize_install_dir(r"D:\Apps"),
            r"D:\Apps\Pokat"
        );
        assert_eq!(
            nsis_runner::normalize_install_dir(r"D:\Apps\Pokat\"),
            r"D:\Apps\Pokat"
        );
        assert_eq!(
            nsis_runner::normalize_install_dir(r"E:\"),
            r"E:\Pokat"
        );
        assert_eq!(
            nsis_runner::normalize_install_dir(r#""C:\Program Files\My Pokat\pokat""#),
            r"C:\Program Files\My Pokat\pokat"
        );
    }

    #[test]
    fn builds_nsis_raw_args_with_unquoted_trailing_dir() {
        let dir = r"C:\My Folder\Pokat";
        let args = nsis_runner::build_nsis_raw_args(dir, &[]);
        assert_eq!(args, r"/S /D=C:\My Folder\Pokat");

        let with_custom = nsis_runner::build_nsis_raw_args(dir, &["/R", "/UPDATE", r#"/D="D:\Other Path\Pokat""#]);
        assert!(with_custom.starts_with("/S "));
        assert!(with_custom.ends_with(r"/D=D:\Other Path\Pokat"));
        assert!(!with_custom.contains('"'));
    }

    #[test]
    fn detects_install_mode_from_versions() {
        assert_eq!(detect_mode_from_versions(None, "1.0.0"), InstallMode::Fresh);
        assert_eq!(detect_mode_from_versions(Some(""), "1.0.0"), InstallMode::Fresh);
        assert_eq!(detect_mode_from_versions(Some("1.0.0"), "1.0.0"), InstallMode::Reinstall);
        assert_eq!(detect_mode_from_versions(Some("v1.0.0"), "1.0.0"), InstallMode::Reinstall);
        assert_eq!(detect_mode_from_versions(Some("0.9.5"), "1.0.0"), InstallMode::Update);
    }

    #[test]
    fn truncates_long_paths_cleanly() {
        let short = r"C:\Pokat";
        assert_eq!(render::truncate_path_display(short, 40), short);

        let long = r"C:\Users\SomeVeryLongUserName\AppData\Local\Programs\Pokat";
        let t = render::truncate_path_display(long, 38);
        assert!(t.contains("..."));
        assert!(t.ends_with("Pokat"));
        assert!(t.chars().count() <= 42);
    }

    #[test]
    fn renders_all_ui_states_cleanly() {
        let w = LOGICAL_W;
        let h = LOGICAL_H;
        let cases = [
            UiPhase::Ready,
            UiPhase::Installing {
                progress: 0.55,
                status: "Pokat 설치 중...".to_string(),
                anim_t: 0.4,
            },
            UiPhase::Done,
            UiPhase::Error("오류 테스트".to_string()),
        ];
        for phase in cases {
            let mut buf = vec![0u8; (w * h * 4) as usize];
            let ui = UiState {
                mode: InstallMode::Fresh,
                installed_version: None,
                install_dir: r"C:\Users\Test\AppData\Local\Pokat".to_string(),
                create_desktop_shortcut: true,
                phase,
                hover: HoverTarget::None,
                pressed: HoverTarget::None,
            };
            let hits = render_frame(&mut buf, w, h, 96, &ui);
            assert!(buf.iter().skip(3).step_by(4).all(|&a| a == 255));
            assert!(hits.minimize.x1 > hits.minimize.x0);
        }
    }
}
