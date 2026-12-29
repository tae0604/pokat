use std::ffi::c_void;
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    CreateBitmap, CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject,
    DrawTextW, GetDC, ReleaseDC, SelectObject, SetBkColor, SetBkMode, SetTextColor, AC_SRC_ALPHA,
    AC_SRC_OVER, ANTIALIASED_QUALITY, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION,
    CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH, DIB_RGB_COLORS, DT_CALCRECT, DT_LEFT,
    DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, FF_DONTCARE, FW_BOLD, FW_NORMAL,
    OUT_DEFAULT_PRECIS, RGBQUAD, TRANSPARENT,
};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateIconIndirect, CreateWindowExW, DefWindowProcW, DestroyIcon, DispatchMessageW,
    GetMessageW, KillTimer, PostMessageW, RegisterClassExW, SetSystemCursor, SetTimer,
    SetWindowDisplayAffinity, ShowWindow, SystemParametersInfoW, TranslateMessage,
    UpdateLayeredWindow, HCURSOR, ICONINFO, MSG, SPI_SETCURSORS, SW_HIDE, SW_SHOWNOACTIVATE,
    ULW_ALPHA, WM_APP, WM_MOUSEACTIVATE, WM_NCHITTEST, WM_TIMER, WNDCLASSEXW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const WM_POKAT_SYNC: u32 = WM_APP + 1;
const TIMER_ID: usize = 1;
const TIMER_MS: u32 = 50;
const WDA_EXCLUDEFROMCAPTURE_FLAG: u32 = 0x0000_0011;
const OCR_NORMAL_ID: u32 = 32512;
const OCR_HAND_ID: u32 = 32649;
const HTTRANSPARENT_VAL: isize = -1;
const MA_NOACTIVATE_VAL: isize = 3;
const RIPPLE_LIFETIME_MS: u128 = 420;

static CURSOR_APPLIED: AtomicBool = AtomicBool::new(false);
static OVERLAY_ACTIVE: AtomicBool = AtomicBool::new(false);
static CAPTURE_EXCLUDED: AtomicBool = AtomicBool::new(false);
static OVERLAY_HWND: AtomicIsize = AtomicIsize::new(0);
static THREAD_STARTED: OnceLock<()> = OnceLock::new();

#[derive(Clone)]
struct ClickRipple {
    x: i32,
    y: i32,
    created_at: Instant,
}

struct OverlayState {
    active: bool,
    detail: String,
    phase: f32,
    ripples: Vec<ClickRipple>,
}

fn state() -> &'static Mutex<OverlayState> {
    static STATE: OnceLock<Mutex<OverlayState>> = OnceLock::new();
    STATE.get_or_init(|| {
        Mutex::new(OverlayState {
            active: false,
            detail: "화면 확인 중".to_string(),
            phase: 0.0,
            ripples: Vec::new(),
        })
    })
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// --- Custom Pokat AI Cursor ---

fn point_in_polygon(px: f32, py: f32, poly: &[(f32, f32)]) -> bool {
    let mut inside = false;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let (xi, yi) = poly[i];
        let (xj, yj) = poly[j];
        let intersects = ((yi > py) != (yj > py))
            && (px < (xj - xi) * (py - yi) / (yj - yi + 1e-6) + xi);
        if intersects {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn dist_to_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let dx = bx - ax;
    let dy = by - ay;
    let len_sq = dx * dx + dy * dy;
    let t = if len_sq < 1e-6 {
        0.0
    } else {
        (((px - ax) * dx + (py - ay) * dy) / len_sq).clamp(0.0, 1.0)
    };
    let cx = ax + t * dx;
    let cy = ay + t * dy;
    ((px - cx).powi(2) + (py - cy).powi(2)).sqrt()
}

fn dist_to_polygon_edge(px: f32, py: f32, poly: &[(f32, f32)]) -> f32 {
    let mut best = f32::MAX;
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[(i + 1) % poly.len()];
        best = best.min(dist_to_segment(px, py, a.0, a.1, b.0, b.1));
    }
    best
}

fn render_pokat_cursor_bgra() -> Vec<u8> {
    let w = 32usize;
    let h = 32usize;
    let mut buf = vec![0u8; w * h * 4];

    // Clean minimal pointer arrow (Figma collaborator style, no extra badge dot)
    let arrow: &[(f32, f32)] = &[
        (3.0, 3.0),
        (3.0, 23.0),
        (8.4, 17.8),
        (12.6, 26.2),
        (15.4, 24.8),
        (11.2, 16.5),
        (19.0, 16.5),
    ];

    for y in 0..h {
        for x in 0..w {
            let px = x as f32 + 0.5;
            let py = y as f32 + 0.5;

            let inside = point_in_polygon(px, py, arrow);
            let edge_d = dist_to_polygon_edge(px, py, arrow);
            let sd_arrow = if inside { -edge_d } else { edge_d };

            let mut out_r = 0.0f32;
            let mut out_g = 0.0f32;
            let mut out_b = 0.0f32;
            let mut out_a = 0.0f32;

            // Soft subtle shadow so the arrow reads cleanly on light backgrounds
            let sh_inside = point_in_polygon(px - 0.6, py - 1.1, arrow);
            let sh_edge = dist_to_polygon_edge(px - 0.6, py - 1.1, arrow);
            let sd_shadow = if sh_inside { -sh_edge } else { sh_edge };
            if sd_shadow < 2.8 {
                out_a = ((2.8 - sd_shadow) / 2.6).clamp(0.0, 1.0) * 0.22;
            }

            // Sharp 1.6px pure white outer edge + solid clean #0077FF fill
            let border_cov = (1.65 - sd_arrow).clamp(0.0, 1.0);
            if border_cov > 0.0 {
                let fill_cov = (0.05 - sd_arrow).clamp(0.0, 1.0);
                let sr = 255.0 * (1.0 - fill_cov);
                let sg = 255.0 * (1.0 - fill_cov) + 119.0 * fill_cov;
                let sb = 255.0;

                let inv = 1.0 - border_cov;
                out_r = sr * border_cov + out_r * inv;
                out_g = sg * border_cov + out_g * inv;
                out_b = sb * border_cov + out_b * inv;
                out_a = border_cov + out_a * inv;
            }

            let idx = (y * w + x) * 4;
            buf[idx] = out_b.clamp(0.0, 255.0).round() as u8;
            buf[idx + 1] = out_g.clamp(0.0, 255.0).round() as u8;
            buf[idx + 2] = out_r.clamp(0.0, 255.0).round() as u8;
            buf[idx + 3] = (out_a.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
    }
    buf
}

pub fn create_pokat_cursor() -> Result<HCURSOR, String> {
    let pixels = render_pokat_cursor_bgra();
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: 32,
            biHeight: -32, // top-down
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

    unsafe {
        let hdc = GetDC(std::ptr::null_mut());
        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm_color = CreateDIBSection(hdc, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        ReleaseDC(std::ptr::null_mut(), hdc);
        if hbm_color.is_null() || bits.is_null() {
            return Err("CreateDIBSection for cursor failed".to_string());
        }
        std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits as *mut u8, pixels.len());

        // Zero 1bpp AND mask so alpha channel drives transparency cleanly
        let mask_bytes = [0u8; 32 * 4];
        let hbm_mask = CreateBitmap(32, 32, 1, 1, mask_bytes.as_ptr() as *const c_void);
        if hbm_mask.is_null() {
            DeleteObject(hbm_color);
            return Err("CreateBitmap for cursor mask failed".to_string());
        }

        let ii = ICONINFO {
            fIcon: 0, // cursor
            xHotspot: 2,
            yHotspot: 2,
            hbmMask: hbm_mask,
            hbmColor: hbm_color,
        };
        let hcur = CreateIconIndirect(&ii);
        DeleteObject(hbm_color);
        DeleteObject(hbm_mask);
        if hcur.is_null() {
            return Err("CreateIconIndirect failed".to_string());
        }
        Ok(hcur)
    }
}

fn apply_ai_cursor() {
    if CURSOR_APPLIED
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        if let Ok(h1) = create_pokat_cursor() {
            unsafe {
                if SetSystemCursor(h1, OCR_NORMAL_ID) == 0 {
                    DestroyIcon(h1);
                }
            }
        }
        if let Ok(h2) = create_pokat_cursor() {
            unsafe {
                if SetSystemCursor(h2, OCR_HAND_ID) == 0 {
                    DestroyIcon(h2);
                }
            }
        }
    }
}

pub fn restore_system_cursor() {
    if CURSOR_APPLIED.swap(false, Ordering::SeqCst) {
        unsafe {
            SystemParametersInfoW(SPI_SETCURSORS, 0, std::ptr::null_mut(), 0);
        }
    }
}

// --- Full-Screen Click-Through Premultiplied BGRA Renderer ---

fn blend_premul_pixel(buf: &mut [u8], w: i32, h: i32, x: i32, y: i32, r: u8, g: u8, b: u8, alpha: f32) {
    if x < 0 || y < 0 || x >= w || y >= h || alpha <= 0.001 {
        return;
    }
    let a = alpha.clamp(0.0, 1.0);
    let idx = ((y * w + x) * 4) as usize;
    let dst_b = buf[idx] as f32;
    let dst_g = buf[idx + 1] as f32;
    let dst_r = buf[idx + 2] as f32;
    let dst_a = buf[idx + 3] as f32 / 255.0;

    let inv = 1.0 - a;
    let out_b = (b as f32 * a) + dst_b * inv;
    let out_g = (g as f32 * a) + dst_g * inv;
    let out_r = (r as f32 * a) + dst_r * inv;
    let out_a = a + dst_a * inv;

    buf[idx] = out_b.round().clamp(0.0, 255.0) as u8;
    buf[idx + 1] = out_g.round().clamp(0.0, 255.0) as u8;
    buf[idx + 2] = out_r.round().clamp(0.0, 255.0) as u8;
    buf[idx + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
}

fn rounded_rect_sdf(px: f32, py: f32, x0: f32, y0: f32, x1: f32, y1: f32, r: f32) -> f32 {
    let cx = (x0 + x1) * 0.5;
    let cy = (y0 + y1) * 0.5;
    let hx = (x1 - x0) * 0.5 - r;
    let hy = (y1 - y0) * 0.5 - r;
    let dx = (px - cx).abs() - hx;
    let dy = (py - cy).abs() - hy;
    let outside = dx.max(0.0).hypot(dy.max(0.0));
    let inside = dx.max(dy).min(0.0);
    outside + inside - r
}

fn measure_text_width(text: &str, font_height: i32, weight: i32) -> i32 {
    if text.is_empty() {
        return 0;
    }
    let wide = to_wide_null(text);
    let font_name = to_wide_null("Malgun Gothic");
    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        let hdc = CreateCompatibleDC(hdc_screen);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
        let hfont = CreateFontW(
            -font_height,
            0,
            0,
            0,
            weight,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            OUT_DEFAULT_PRECIS as u32,
            CLIP_DEFAULT_PRECIS as u32,
            ANTIALIASED_QUALITY as u32,
            (DEFAULT_PITCH | FF_DONTCARE) as u32,
            font_name.as_ptr(),
        );
        let old_font = SelectObject(hdc, hfont);
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        DrawTextW(
            hdc,
            wide.as_ptr(),
            (wide.len() - 1) as i32,
            &mut rect,
            DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX,
        );
        SelectObject(hdc, old_font);
        DeleteObject(hfont);
        DeleteDC(hdc);
        (rect.right - rect.left).max(0)
    }
}

fn stamp_text_alpha(
    buf: &mut [u8],
    canvas_w: i32,
    canvas_h: i32,
    x: i32,
    y: i32,
    box_w: i32,
    box_h: i32,
    text: &str,
    font_height: i32,
    weight: i32,
    color: (u8, u8, u8),
    text_alpha: f32,
) {
    if text.is_empty() || box_w <= 0 || box_h <= 0 {
        return;
    }
    let wide = to_wide_null(text);
    let font_name = to_wide_null("Malgun Gothic");
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: box_w,
            biHeight: -box_h,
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

    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        let hdc = CreateCompatibleDC(hdc_screen);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if !hbm.is_null() && !bits.is_null() {
            let old_bm = SelectObject(hdc, hbm);
            let hfont = CreateFontW(
                -font_height,
                0,
                0,
                0,
                weight,
                0,
                0,
                0,
                DEFAULT_CHARSET as u32,
                OUT_DEFAULT_PRECIS as u32,
                CLIP_DEFAULT_PRECIS as u32,
                ANTIALIASED_QUALITY as u32,
                (DEFAULT_PITCH | FF_DONTCARE) as u32,
                font_name.as_ptr(),
            );
            let old_font = SelectObject(hdc, hfont);
            SetBkColor(hdc, 0x0000_0000);
            SetBkMode(hdc, TRANSPARENT as i32);
            SetTextColor(hdc, 0x00FF_FFFF);

            let slice_len = (box_w * box_h * 4) as usize;
            std::ptr::write_bytes(bits as *mut u8, 0, slice_len);

            let mut rect = RECT { left: 0, top: 0, right: box_w, bottom: box_h };
            DrawTextW(
                hdc,
                wide.as_ptr(),
                (wide.len() - 1) as i32,
                &mut rect,
                DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );

            let src = std::slice::from_raw_parts(bits as *const u8, slice_len);
            for dy in 0..box_h {
                for dx in 0..box_w {
                    let si = ((dy * box_w + dx) * 4) as usize;
                    let lum = (src[si] as f32 + src[si + 1] as f32 + src[si + 2] as f32) / (3.0 * 255.0);
                    if lum > 0.02 {
                        blend_premul_pixel(
                            buf,
                            canvas_w,
                            canvas_h,
                            x + dx,
                            y + dy,
                            color.0,
                            color.1,
                            color.2,
                            (lum * 1.15).min(1.0) * text_alpha,
                        );
                    }
                }
            }

            SelectObject(hdc, old_font);
            DeleteObject(hfont);
            SelectObject(hdc, old_bm);
            DeleteObject(hbm);
        }
        DeleteDC(hdc);
    }
}

pub fn render_overlay_frame(
    buf: &mut [u8],
    sw: i32,
    sh: i32,
    _detail: &str,
    _phase: f32,
    ripples: &[(i32, i32, f32)],
) {
    buf.fill(0);

    // Measure flat top-attached notch tab first so the top border fuses seamlessly with zero seam.
    let title_text = "Pokat 제어 중";
    let stop_text = "Ctrl+Alt+X";

    let title_w = measure_text_width(title_text, 12, FW_BOLD as i32);
    let stop_w = measure_text_width(stop_text, 11, FW_NORMAL as i32);

    let pad_x = 14;
    let text_gap = 10;
    let tab_w = (pad_x + title_w + text_gap + stop_w + pad_x).min((sw - 32).max(120));
    let tab_h = 24;
    let tab_r = 8.0f32;
    let tab_x0 = (sw - tab_w) / 2;
    let tab_y0 = 0;
    let tab_x1 = tab_x0 + tab_w;
    let tab_y1 = tab_y0 + tab_h;
    let tab_alpha = 0.94f32;

    // 1. Crisp 2px #0077FF screen edge border (no neon glow halo, flat solid alpha)
    let border_px = 2i32;
    let border_alpha = 0.85f32;
    for y in 0..border_px.min(sh) {
        let py = y as f32 + 0.5;
        for x in 0..sw {
            let px = x as f32 + 0.5;
            let sd = rounded_rect_sdf(
                px,
                py,
                tab_x0 as f32,
                -(tab_r + 2.0),
                tab_x1 as f32,
                tab_y1 as f32,
                tab_r,
            );
            let tab_cov = (0.7 - sd).clamp(0.0, 1.0);
            let top_a = border_alpha * (1.0 - tab_cov) + tab_alpha * tab_cov;
            blend_premul_pixel(buf, sw, sh, x, y, 0, 119, 255, top_a);
            blend_premul_pixel(buf, sw, sh, x, sh - 1 - y, 0, 119, 255, border_alpha);
        }
    }
    for x in 0..border_px.min(sw) {
        for y in border_px..(sh - border_px).max(border_px) {
            blend_premul_pixel(buf, sw, sh, x, y, 0, 119, 255, border_alpha);
            blend_premul_pixel(buf, sw, sh, sw - 1 - x, y, 0, 119, 255, border_alpha);
        }
    }

    // 2. Minimal crisp click ring (no center glow blob)
    for &(rx, ry, progress) in ripples {
        let p = progress.clamp(0.0, 1.0);
        let radius = 8.0 + p * 18.0;
        let alpha = (1.0 - p).powf(1.2) * 0.75;
        let half = (radius + 3.0).ceil() as i32;
        for dy in -half..=half {
            for dx in -half..=half {
                let d = ((dx * dx + dy * dy) as f32).sqrt();
                let ring_d = (d - radius).abs();
                if ring_d <= 1.5 {
                    let ra = ((1.5 - ring_d) / 1.2).clamp(0.0, 1.0) * alpha;
                    blend_premul_pixel(buf, sw, sh, rx + dx, ry + dy, 0, 119, 255, ra);
                }
            }
        }
    }

    // 3. Flat top-attached #0077FF notch tab body (bottom rounded corners only, zero shadow/rim)
    for y in border_px.min(sh)..(tab_y1 + 2).min(sh) {
        let py = y as f32 + 0.5;
        for x in (tab_x0 - 2).max(0)..(tab_x1 + 2).min(sw) {
            let px = x as f32 + 0.5;
            let sd = rounded_rect_sdf(
                px,
                py,
                tab_x0 as f32,
                -(tab_r + 2.0),
                tab_x1 as f32,
                tab_y1 as f32,
                tab_r,
            );
            let cov = (0.7 - sd).clamp(0.0, 1.0);
            if cov > 0.0 {
                blend_premul_pixel(buf, sw, sh, x, y, 0, 119, 255, cov * tab_alpha);
            }
        }
    }

    let cur_x = tab_x0 + pad_x;
    stamp_text_alpha(
        buf,
        sw,
        sh,
        cur_x,
        tab_y0,
        title_w + 4,
        tab_h,
        title_text,
        12,
        FW_BOLD as i32,
        (255, 255, 255),
        0.98,
    );
    stamp_text_alpha(
        buf,
        sw,
        sh,
        cur_x + title_w + text_gap,
        tab_y0,
        stop_w + 4,
        tab_h,
        stop_text,
        11,
        FW_NORMAL as i32,
        (255, 255, 255),
        0.78,
    );
}

fn push_layered_frame(hwnd: HWND) {
    let (sw, sh) = crate::win32::get_screen_metrics();
    let (detail, phase, ripples) = {
        let mut st = match state().lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let now = Instant::now();
        st.ripples.retain(|r| now.duration_since(r.created_at).as_millis() < RIPPLE_LIFETIME_MS);
        let rs: Vec<(i32, i32, f32)> = st
            .ripples
            .iter()
            .map(|r| {
                let p = now.duration_since(r.created_at).as_millis() as f32 / RIPPLE_LIFETIME_MS as f32;
                (r.x, r.y, p)
            })
            .collect();
        (st.detail.clone(), st.phase, rs)
    };

    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: sw,
            biHeight: -sh,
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

    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc_screen, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if !hbm.is_null() && !bits.is_null() {
            let old = SelectObject(hdc_mem, hbm);
            let slice = std::slice::from_raw_parts_mut(bits as *mut u8, (sw * sh * 4) as usize);
            render_overlay_frame(slice, sw, sh, &detail, phase, &ripples);

            let pt_dst = POINT { x: 0, y: 0 };
            let pt_src = POINT { x: 0, y: 0 };
            let sz = SIZE { cx: sw, cy: sh };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            UpdateLayeredWindow(
                hwnd,
                hdc_screen,
                &pt_dst,
                &sz,
                hdc_mem,
                &pt_src,
                0,
                &blend,
                ULW_ALPHA,
            );

            SelectObject(hdc_mem, old);
            DeleteObject(hbm);
        }
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
    }
}

unsafe extern "system" fn overlay_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_NCHITTEST => HTTRANSPARENT_VAL,
        WM_MOUSEACTIVATE => MA_NOACTIVATE_VAL,
        WM_TIMER if wparam == TIMER_ID => {
            let active = if let Ok(mut st) = state().lock() {
                st.phase += 0.24;
                st.active
            } else {
                false
            };
            if active {
                push_layered_frame(hwnd);
            } else {
                KillTimer(hwnd, TIMER_ID);
                ShowWindow(hwnd, SW_HIDE);
            }
            0
        }
        WM_POKAT_SYNC => {
            let active = state().lock().map(|g| g.active).unwrap_or(false);
            if active {
                push_layered_frame(hwnd);
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                SetTimer(hwnd, TIMER_ID, TIMER_MS, None);
            } else {
                KillTimer(hwnd, TIMER_ID);
                ShowWindow(hwnd, SW_HIDE);
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn ensure_overlay_window() -> HWND {
    let existing = OVERLAY_HWND.load(Ordering::SeqCst);
    if existing != 0 {
        return existing as HWND;
    }

    THREAD_STARTED.get_or_init(|| {
        std::thread::spawn(|| unsafe {
            let hinst = GetModuleHandleW(std::ptr::null());
            let class_name = to_wide_null("PokatControlOverlayClass");
            let title = to_wide_null("PokatControlOverlay");

            let wc = WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                style: 0,
                lpfnWndProc: Some(overlay_wnd_proc),
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: hinst,
                hIcon: std::ptr::null_mut(),
                hCursor: std::ptr::null_mut(),
                hbrBackground: std::ptr::null_mut(),
                lpszMenuName: std::ptr::null(),
                lpszClassName: class_name.as_ptr(),
                hIconSm: std::ptr::null_mut(),
            };
            RegisterClassExW(&wc);

            let (sw, sh) = crate::win32::get_screen_metrics();
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class_name.as_ptr(),
                title.as_ptr(),
                WS_POPUP,
                0,
                0,
                sw,
                sh,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                hinst,
                std::ptr::null(),
            );

            if !hwnd.is_null() {
                let excluded = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE_FLAG) != 0;
                CAPTURE_EXCLUDED.store(excluded, Ordering::SeqCst);
                OVERLAY_HWND.store(hwnd as isize, Ordering::SeqCst);
                if OVERLAY_ACTIVE.load(Ordering::SeqCst) {
                    PostMessageW(hwnd, WM_POKAT_SYNC, 0, 0);
                }

                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        });
    });

    for _ in 0..40 {
        let h = OVERLAY_HWND.load(Ordering::SeqCst);
        if h != 0 {
            return h as HWND;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    std::ptr::null_mut()
}

pub fn show(detail: &str) {
    if let Ok(mut st) = state().lock() {
        st.active = true;
        if !detail.trim().is_empty() {
            st.detail = detail.trim().to_string();
        }
    }
    OVERLAY_ACTIVE.store(true, Ordering::SeqCst);
    apply_ai_cursor();

    let hwnd = ensure_overlay_window();
    if !hwnd.is_null() {
        unsafe {
            PostMessageW(hwnd, WM_POKAT_SYNC, 0, 0);
        }
    }
}

#[allow(dead_code)]
pub fn update_detail(detail: &str) {
    if !OVERLAY_ACTIVE.load(Ordering::SeqCst) {
        return;
    }
    if let Ok(mut st) = state().lock() {
        if st.active && !detail.trim().is_empty() {
            st.detail = detail.trim().to_string();
        }
    }
}

pub fn trigger_click_ripple(px: i32, py: i32) {
    if !OVERLAY_ACTIVE.load(Ordering::SeqCst) {
        return;
    }
    if let Ok(mut st) = state().lock() {
        if st.active {
            st.ripples.push(ClickRipple {
                x: px,
                y: py,
                created_at: Instant::now(),
            });
            if st.ripples.len() > 8 {
                st.ripples.remove(0);
            }
        }
    }
    let hwnd = OVERLAY_HWND.load(Ordering::SeqCst) as HWND;
    if !hwnd.is_null() {
        unsafe {
            PostMessageW(hwnd, WM_POKAT_SYNC, 0, 0);
        }
    }
}

pub fn hide() {
    OVERLAY_ACTIVE.store(false, Ordering::SeqCst);
    if let Ok(mut st) = state().lock() {
        st.active = false;
        st.ripples.clear();
    }
    let hwnd = OVERLAY_HWND.load(Ordering::SeqCst) as HWND;
    if !hwnd.is_null() {
        unsafe {
            PostMessageW(hwnd, WM_POKAT_SYNC, 0, 0);
        }
    }
    restore_system_cursor();
}

#[allow(dead_code)]
pub fn is_active() -> bool {
    OVERLAY_ACTIVE.load(Ordering::SeqCst)
}

#[allow(dead_code)]
pub fn is_capture_excluded() -> bool {
    CAPTURE_EXCLUDED.load(Ordering::SeqCst)
}

pub fn temporarily_hide_for_capture() -> bool {
    if !OVERLAY_ACTIVE.load(Ordering::SeqCst) || CAPTURE_EXCLUDED.load(Ordering::SeqCst) {
        return false;
    }
    let hwnd = OVERLAY_HWND.load(Ordering::SeqCst) as HWND;
    if !hwnd.is_null() {
        unsafe {
            ShowWindow(hwnd, SW_HIDE);
        }
        true
    } else {
        false
    }
}

pub fn restore_after_capture() {
    if OVERLAY_ACTIVE.load(Ordering::SeqCst) && !CAPTURE_EXCLUDED.load(Ordering::SeqCst) {
        let hwnd = OVERLAY_HWND.load(Ordering::SeqCst) as HWND;
        if !hwnd.is_null() {
            unsafe {
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
        }
    }
}

pub fn shutdown() {
    hide();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pokat_cursor_creates_and_destroys_cleanly() {
        let hcur = create_pokat_cursor().expect("create_pokat_cursor should succeed");
        assert!(!hcur.is_null());
        unsafe {
            DestroyIcon(hcur);
        }
    }

    #[test]
    fn overlay_frame_renders_border_pill_and_ripple() {
        let sw = 1280i32;
        let sh = 720i32;
        let mut buf = vec![0u8; (sw * sh * 4) as usize];
        render_overlay_frame(&mut buf, sw, sh, "클릭 (420, 480)", 0.7, &[(640, 360, 0.35)]);

        let px = |x: i32, y: i32| -> (u8, u8, u8, u8) {
            let i = ((y * sw + x) * 4) as usize;
            (buf[i + 2], buf[i + 1], buf[i], buf[i + 3])
        };

        // Top crisp 2px border edge is clean #0077FF
        let (_br, _bg, bb, ba) = px(100, 1);
        assert!(bb > 180 && ba > 180, "expected blue border, got b={bb} a={ba}");

        // Top-attached flat #0077FF notch tab body (or crisp white text glyph over it)
        let (pr, pg, pb, pa) = px(sw / 2, 12);
        assert!(
            pa > 200 && pb > 200,
            "expected top-attached notch tab pixel, got rgba=({pr},{pg},{pb},{pa})"
        );
        // Area below the 24px tab stays completely transparent (no floating pill)
        assert_eq!(px(sw / 2, 34).3, 0);

        // Minimal click ring around (640, 360) with radius ~14.3px
        let (_rr, _rg, rb, ra) = px(654, 360);
        assert!(rb > 40 && ra > 40, "expected ripple ring, got b={rb} a={ra}");

        // Interior center pixel is completely click-through transparent
        assert_eq!(px(640, 500).3, 0);

        // Save composite preview over a realistic desktop mock for visual inspection
        let out_dir = std::env::var("POKAT_OVERLAY_PREVIEW_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| std::env::temp_dir().join("pokat-test"));
        let _ = std::fs::create_dir_all(&out_dir);
        let mut img = image::RgbImage::new(sw as u32, sh as u32);
        for y in 0..sh {
            for x in 0..sw {
                // Top half light window, bottom half dark band to test contrast on both!
                let (bg_r, bg_g, bg_b) = if y < sh / 2 {
                    (244.0f32, 246.0f32, 250.0f32)
                } else {
                    (24.0f32, 26.0f32, 32.0f32)
                };
                let i = ((y * sw + x) * 4) as usize;
                let a = buf[i + 3] as f32 / 255.0;
                let r = (buf[i + 2] as f32 + bg_r * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
                let g = (buf[i + 1] as f32 + bg_g * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
                let b = (buf[i] as f32 + bg_b * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
                img.put_pixel(x as u32, y as u32, image::Rgb([r, g, b]));
            }
        }
        // Stamp magnified 2x cursor preview in bottom-right corner for visual check
        let cur = render_pokat_cursor_bgra();
        for cy in 0..32 {
            for cx in 0..32 {
                let ci = (cy * 32 + cx) * 4;
                let ca = cur[ci + 3] as f32 / 255.0;
                if ca > 0.01 {
                    for sy in 0..3 {
                        for sx in 0..3 {
                            let dx = (sw - 140 + cx as i32 * 3 + sx) as u32;
                            let dy = (sh - 140 + cy as i32 * 3 + sy) as u32;
                            let p = img.get_pixel_mut(dx, dy);
                            p[0] = (cur[ci + 2] as f32 * ca + p[0] as f32 * (1.0 - ca)).round() as u8;
                            p[1] = (cur[ci + 1] as f32 * ca + p[1] as f32 * (1.0 - ca)).round() as u8;
                            p[2] = (cur[ci] as f32 * ca + p[2] as f32 * (1.0 - ca)).round() as u8;
                        }
                    }
                }
            }
        }
        let _ = img.save(out_dir.join("overlay-preview.png"));
    }

    #[test]
    fn overlay_window_excludes_capture_on_win11() {
        let hwnd = ensure_overlay_window();
        assert!(!hwnd.is_null(), "overlay window handle should be created");
        assert!(is_capture_excluded(), "WDA_EXCLUDEFROMCAPTURE should succeed on Windows 11");
    }
}
