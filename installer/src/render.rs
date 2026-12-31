use std::ffi::c_void;
use std::mem::size_of;
use std::sync::OnceLock;

use windows_sys::Win32::Foundation::RECT;
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW, GetDC,
    ReleaseDC, SelectObject, SetBkColor, SetBkMode, SetTextColor, ANTIALIASED_QUALITY, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH,
    DIB_RGB_COLORS, DT_CALCRECT, DT_CENTER, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER,
    DT_WORDBREAK, FF_DONTCARE, FW_BOLD, FW_MEDIUM, FW_NORMAL, FW_SEMIBOLD, OUT_DEFAULT_PRECIS,
    RGBQUAD, TRANSPARENT,
};

pub const LOGICAL_W: i32 = 440;
pub const LOGICAL_H: i32 = 364;
pub const APP_VERSION: &str = "1.1.6";

const APP_ICON_PNG: &[u8] = include_bytes!("../assets/app-icon-256.png");
const WORDMARK_PNG: &[u8] = include_bytes!("../assets/wordmark-dark-2x.png");

struct Sprite {
    w: u32,
    h: u32,
    rgba: Vec<u8>,
}

fn app_icon_sprite() -> &'static Sprite {
    static ICON: OnceLock<Sprite> = OnceLock::new();
    ICON.get_or_init(|| decode_png_sprite(APP_ICON_PNG))
}

fn wordmark_sprite() -> &'static Sprite {
    static WORDMARK: OnceLock<Sprite> = OnceLock::new();
    WORDMARK.get_or_init(|| decode_png_sprite(WORDMARK_PNG))
}

fn decode_png_sprite(bytes: &[u8]) -> Sprite {
    let img = image::load_from_memory(bytes)
        .expect("embedded installer PNG asset must be valid")
        .to_rgba8();
    let (w, h) = img.dimensions();
    Sprite {
        w,
        h,
        rgba: img.into_raw(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppKind {
    Installer,
    Uninstaller,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallMode {
    Fresh,
    Update,
    Reinstall,
}

pub fn detect_mode_from_versions(installed: Option<&str>, target: &str) -> InstallMode {
    let Some(raw) = installed else {
        return InstallMode::Fresh;
    };
    let inst = raw.trim().trim_start_matches(['v', 'V']);
    if inst.is_empty() {
        return InstallMode::Fresh;
    }
    let tgt = target.trim().trim_start_matches(['v', 'V']);
    if inst == tgt {
        InstallMode::Reinstall
    } else {
        InstallMode::Update
    }
}

#[derive(Debug, Clone)]
pub enum UiPhase {
    Ready,
    Installing {
        progress: f32,
        status: String,
        anim_t: f32,
    },
    Done,
    Error(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum HoverTarget {
    #[default]
    None,
    Minimize,
    Close,
    ChangeDir,
    DesktopCheckbox,
    PrimaryBtn,
    SecondaryBtn,
}

#[derive(Debug, Clone)]
pub struct UiState {
    pub kind: AppKind,
    pub mode: InstallMode,
    pub installed_version: Option<String>,
    pub install_dir: String,
    pub create_desktop_shortcut: bool,
    pub remove_user_data: bool,
    pub phase: UiPhase,
    pub hover: HoverTarget,
    pub pressed: HoverTarget,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct HitRect {
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
}

impl HitRect {
    pub fn contains(&self, x: i32, y: i32) -> bool {
        self.x1 > self.x0 && self.y1 > self.y0 && x >= self.x0 && x < self.x1 && y >= self.y0 && y < self.y1
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct HitLayout {
    pub minimize: HitRect,
    pub close: HitRect,
    pub change_dir: HitRect,
    pub desktop_checkbox: HitRect,
    pub primary_btn: HitRect,
    pub secondary_btn: HitRect,
}

impl HitLayout {
    pub fn hit_test(&self, x: i32, y: i32) -> HoverTarget {
        if self.close.contains(x, y) {
            HoverTarget::Close
        } else if self.minimize.contains(x, y) {
            HoverTarget::Minimize
        } else if self.change_dir.contains(x, y) {
            HoverTarget::ChangeDir
        } else if self.desktop_checkbox.contains(x, y) {
            HoverTarget::DesktopCheckbox
        } else if self.primary_btn.contains(x, y) {
            HoverTarget::PrimaryBtn
        } else if self.secondary_btn.contains(x, y) {
            HoverTarget::SecondaryBtn
        } else {
            HoverTarget::None
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn s_px(val: f32, scale: f32) -> i32 {
    (val * scale).round() as i32
}

fn hash_dither(x: i32, y: i32) -> f32 {
    let mut n = (x as u32).wrapping_mul(374_761_393).wrapping_add((y as u32).wrapping_mul(668_265_263));
    n = (n ^ (n >> 13)).wrapping_mul(1_274_126_177);
    n ^= n >> 16;
    ((n & 0xFFFF) as f32 / 65535.0) - 0.5
}

#[inline]
fn blend_pixel(buf: &mut [u8], w: i32, h: i32, x: i32, y: i32, r: f32, g: f32, b: f32, alpha: f32) {
    if x < 0 || y < 0 || x >= w || y >= h || alpha <= 0.001 {
        return;
    }
    let a = alpha.clamp(0.0, 1.0);
    let idx = ((y * w + x) * 4) as usize;
    let dst_b = buf[idx] as f32;
    let dst_g = buf[idx + 1] as f32;
    let dst_r = buf[idx + 2] as f32;
    let inv = 1.0 - a;
    buf[idx] = (b * a + dst_b * inv).round().clamp(0.0, 255.0) as u8;
    buf[idx + 1] = (g * a + dst_g * inv).round().clamp(0.0, 255.0) as u8;
    buf[idx + 2] = (r * a + dst_r * inv).round().clamp(0.0, 255.0) as u8;
    buf[idx + 3] = 255;
}

fn rounded_rect_sdf(px: f32, py: f32, x0: f32, y0: f32, x1: f32, y1: f32, r: f32) -> f32 {
    let r = r.min((x1 - x0) * 0.5).min((y1 - y0) * 0.5).max(0.0);
    let cx = (x0 + x1) * 0.5;
    let cy = (y0 + y1) * 0.5;
    let hx = (x1 - x0) * 0.5 - r;
    let hy = (y1 - y0) * 0.5 - r;
    let dx = (px - cx).abs() - hx;
    let dy = (py - cy).abs() - hy;
    dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - r
}

fn fill_rounded_rect(
    buf: &mut [u8],
    cw: i32,
    ch: i32,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    r: f32,
    color: (u8, u8, u8),
    opacity: f32,
) {
    let ix0 = (x0 - 2.0).floor().max(0.0) as i32;
    let iy0 = (y0 - 2.0).floor().max(0.0) as i32;
    let ix1 = (x1 + 2.0).ceil().min(cw as f32) as i32;
    let iy1 = (y1 + 2.0).ceil().min(ch as f32) as i32;
    for y in iy0..iy1 {
        let py = y as f32 + 0.5;
        for x in ix0..ix1 {
            let px = x as f32 + 0.5;
            let sd = rounded_rect_sdf(px, py, x0, y0, x1, y1, r);
            let cov = (0.5 - sd).clamp(0.0, 1.0);
            if cov > 0.001 {
                blend_pixel(
                    buf,
                    cw,
                    ch,
                    x,
                    y,
                    color.0 as f32,
                    color.1 as f32,
                    color.2 as f32,
                    cov * opacity,
                );
            }
        }
    }
}

fn stroke_rounded_rect(
    buf: &mut [u8],
    cw: i32,
    ch: i32,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    r: f32,
    thickness: f32,
    color: (u8, u8, u8),
    opacity: f32,
) {
    let pad = thickness + 2.0;
    let ix0 = (x0 - pad).floor().max(0.0) as i32;
    let iy0 = (y0 - pad).floor().max(0.0) as i32;
    let ix1 = (x1 + pad).ceil().min(cw as f32) as i32;
    let iy1 = (y1 + pad).ceil().min(ch as f32) as i32;
    let half = thickness * 0.5;
    for y in iy0..iy1 {
        let py = y as f32 + 0.5;
        for x in ix0..ix1 {
            let px = x as f32 + 0.5;
            let sd = rounded_rect_sdf(px, py, x0, y0, x1, y1, r);
            let edge = (sd + half).abs() - half;
            let cov = (0.5 - edge).clamp(0.0, 1.0);
            if cov > 0.001 {
                blend_pixel(
                    buf,
                    cw,
                    ch,
                    x,
                    y,
                    color.0 as f32,
                    color.1 as f32,
                    color.2 as f32,
                    cov * opacity,
                );
            }
        }
    }
}

fn draw_soft_shadow(
    buf: &mut [u8],
    cw: i32,
    ch: i32,
    x0: f32,
    y0: f32,
    x1: f32,
    y1: f32,
    r: f32,
    blur: f32,
    offset_y: f32,
    color: (u8, u8, u8),
    max_alpha: f32,
) {
    let pad = blur * 2.2;
    let sx0 = x0;
    let sy0 = y0 + offset_y;
    let sx1 = x1;
    let sy1 = y1 + offset_y;
    let ix0 = (sx0 - pad).floor().max(0.0) as i32;
    let iy0 = (sy0 - pad).floor().max(0.0) as i32;
    let ix1 = (sx1 + pad).ceil().min(cw as f32) as i32;
    let iy1 = (sy1 + pad).ceil().min(ch as f32) as i32;
    let inv_b = 1.0 / blur.max(1.0);
    for y in iy0..iy1 {
        let py = y as f32 + 0.5;
        for x in ix0..ix1 {
            let px = x as f32 + 0.5;
            let sd = rounded_rect_sdf(px, py, sx0, sy0, sx1, sy1, r);
            let a = if sd <= 0.0 {
                max_alpha
            } else {
                let t = sd * inv_b;
                max_alpha * (-t * t * 1.45).exp()
            };
            if a > 0.002 {
                blend_pixel(buf, cw, ch, x, y, color.0 as f32, color.1 as f32, color.2 as f32, a);
            }
        }
    }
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
    let cx = ax + dx * t;
    let cy = ay + dy * t;
    (px - cx).hypot(py - cy)
}

fn draw_line(
    buf: &mut [u8],
    cw: i32,
    ch: i32,
    ax: f32,
    ay: f32,
    bx: f32,
    by: f32,
    thickness: f32,
    color: (u8, u8, u8),
    opacity: f32,
) {
    let half = thickness * 0.5;
    let pad = half + 1.5;
    let ix0 = (ax.min(bx) - pad).floor().max(0.0) as i32;
    let iy0 = (ay.min(by) - pad).floor().max(0.0) as i32;
    let ix1 = (ax.max(bx) + pad).ceil().min(cw as f32) as i32;
    let iy1 = (ay.max(by) + pad).ceil().min(ch as f32) as i32;
    for y in iy0..iy1 {
        let py = y as f32 + 0.5;
        for x in ix0..ix1 {
            let px = x as f32 + 0.5;
            let d = dist_to_segment(px, py, ax, ay, bx, by);
            let cov = (half + 0.5 - d).clamp(0.0, 1.0);
            if cov > 0.001 {
                blend_pixel(
                    buf,
                    cw,
                    ch,
                    x,
                    y,
                    color.0 as f32,
                    color.1 as f32,
                    color.2 as f32,
                    cov * opacity,
                );
            }
        }
    }
}

fn blit_sprite_scaled(
    buf: &mut [u8],
    cw: i32,
    ch: i32,
    sprite: &Sprite,
    dx: f32,
    dy: f32,
    dw: f32,
    dh: f32,
) {
    let ix0 = dx.floor().max(0.0) as i32;
    let iy0 = dy.floor().max(0.0) as i32;
    let ix1 = (dx + dw).ceil().min(cw as f32) as i32;
    let iy1 = (dy + dh).ceil().min(ch as f32) as i32;

    let scale_x = sprite.w as f32 / dw;
    let scale_y = sprite.h as f32 / dh;

    // Area-averaged box sample when downscaling for crisp edges with zero aliasing.
    let taps_x = (scale_x.ceil() as i32).clamp(1, 4);
    let taps_y = (scale_y.ceil() as i32).clamp(1, 4);
    let inv_taps = 1.0 / (taps_x * taps_y) as f32;

    for y in iy0..iy1 {
        for x in ix0..ix1 {
            let mut sum_r = 0.0f32;
            let mut sum_g = 0.0f32;
            let mut sum_b = 0.0f32;
            let mut sum_a = 0.0f32;

            for ty in 0..taps_y {
                let sy = ((y as f32 + (ty as f32 + 0.5) / taps_y as f32) - dy) * scale_y - 0.5;
                if sy < -0.5 || sy > sprite.h as f32 - 0.5 {
                    continue;
                }
                let sy_clamped = sy.clamp(0.0, (sprite.h - 1) as f32);
                let y0 = sy_clamped.floor() as u32;
                let y1 = (y0 + 1).min(sprite.h - 1);
                let fy = sy_clamped - y0 as f32;

                for tx in 0..taps_x {
                    let sx = ((x as f32 + (tx as f32 + 0.5) / taps_x as f32) - dx) * scale_x - 0.5;
                    if sx < -0.5 || sx > sprite.w as f32 - 0.5 {
                        continue;
                    }
                    let sx_clamped = sx.clamp(0.0, (sprite.w - 1) as f32);
                    let x0 = sx_clamped.floor() as u32;
                    let x1 = (x0 + 1).min(sprite.w - 1);
                    let fx = sx_clamped - x0 as f32;

                    let sample = |px: u32, py: u32| -> (f32, f32, f32, f32) {
                        let i = ((py * sprite.w + px) * 4) as usize;
                        let a = sprite.rgba[i + 3] as f32 / 255.0;
                        (
                            sprite.rgba[i] as f32 * a,
                            sprite.rgba[i + 1] as f32 * a,
                            sprite.rgba[i + 2] as f32 * a,
                            a,
                        )
                    };
                    let p00 = sample(x0, y0);
                    let p10 = sample(x1, y0);
                    let p01 = sample(x0, y1);
                    let p11 = sample(x1, y1);

                    let w00 = (1.0 - fx) * (1.0 - fy);
                    let w10 = fx * (1.0 - fy);
                    let w01 = (1.0 - fx) * fy;
                    let w11 = fx * fy;

                    sum_r += p00.0 * w00 + p10.0 * w10 + p01.0 * w01 + p11.0 * w11;
                    sum_g += p00.1 * w00 + p10.1 * w10 + p01.1 * w01 + p11.1 * w11;
                    sum_b += p00.2 * w00 + p10.2 * w10 + p01.2 * w01 + p11.2 * w11;
                    sum_a += p00.3 * w00 + p10.3 * w10 + p01.3 * w01 + p11.3 * w11;
                }
            }

            let a = sum_a * inv_taps;
            if a > 0.002 {
                let r = (sum_r * inv_taps) / a;
                let g = (sum_g * inv_taps) / a;
                let b = (sum_b * inv_taps) / a;
                blend_pixel(buf, cw, ch, x, y, r, g, b, a);
            }
        }
    }
}

fn stamp_text_2x(
    buf: &mut [u8],
    cw: i32,
    ch: i32,
    x: i32,
    y: i32,
    box_w: i32,
    box_h: i32,
    text: &str,
    font_px: f32,
    weight: i32,
    color: (u8, u8, u8),
    opacity: f32,
    align_center: bool,
    wrap: bool,
) {
    if text.is_empty() || box_w <= 0 || box_h <= 0 {
        return;
    }
    let hi_w = box_w * 2;
    let hi_h = box_h * 2;
    let hi_font = (font_px * 2.0).round().max(12.0) as i32;
    let wide = to_wide_null(text);
    let font_name = to_wide_null("Malgun Gothic");

    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: hi_w,
            biHeight: -hi_h,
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

    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        let hdc = CreateCompatibleDC(hdc_screen);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);

        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc, &bmi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if !hbm.is_null() && !bits.is_null() {
            let old_bm = SelectObject(hdc, hbm);
            let hfont = CreateFontW(
                -hi_font,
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

            let byte_len = (hi_w * hi_h * 4) as usize;
            std::ptr::write_bytes(bits as *mut u8, 0, byte_len);

            let mut rect = RECT {
                left: 0,
                top: 0,
                right: hi_w,
                bottom: hi_h,
            };
            let align_flag = if align_center { DT_CENTER } else { DT_LEFT };
            if wrap {
                let mut calc = RECT {
                    left: 0,
                    top: 0,
                    right: hi_w,
                    bottom: 0,
                };
                DrawTextW(
                    hdc,
                    wide.as_ptr(),
                    (wide.len() - 1) as i32,
                    &mut calc,
                    DT_CALCRECT | align_flag | DT_WORDBREAK | DT_NOPREFIX,
                );
                let text_h = (calc.bottom - calc.top).min(hi_h);
                rect.top = (hi_h - text_h) / 2;
                rect.bottom = rect.top + text_h;
                DrawTextW(
                    hdc,
                    wide.as_ptr(),
                    (wide.len() - 1) as i32,
                    &mut rect,
                    align_flag | DT_WORDBREAK | DT_NOPREFIX,
                );
            } else {
                DrawTextW(
                    hdc,
                    wide.as_ptr(),
                    (wide.len() - 1) as i32,
                    &mut rect,
                    align_flag | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
                );
            }

            let src = std::slice::from_raw_parts(bits as *const u8, byte_len);
            let lum_at = |sx: i32, sy: i32| -> f32 {
                let i = ((sy * hi_w + sx) * 4) as usize;
                (src[i] as f32 + src[i + 1] as f32 + src[i + 2] as f32) / (3.0 * 255.0)
            };

            for dy in 0..box_h {
                for dx in 0..box_w {
                    let sx = dx * 2;
                    let sy = dy * 2;
                    let avg = (lum_at(sx, sy)
                        + lum_at(sx + 1, sy)
                        + lum_at(sx, sy + 1)
                        + lum_at(sx + 1, sy + 1))
                        * 0.25;
                    if avg > 0.015 {
                        let a = avg.powf(0.88).clamp(0.0, 1.0) * opacity;
                        blend_pixel(
                            buf,
                            cw,
                            ch,
                            x + dx,
                            y + dy,
                            color.0 as f32,
                            color.1 as f32,
                            color.2 as f32,
                            a,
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

pub fn truncate_path_display(path: &str, max_chars: usize) -> String {
    let chars: Vec<char> = path.chars().collect();
    if chars.len() <= max_chars || max_chars < 12 {
        return path.to_string();
    }
    let sep_pos = path.find('\\').map(|p| p + 1).unwrap_or(0);
    let prefix: String = path[..sep_pos.min(path.len())].chars().take(12).collect();
    let prefix_len = prefix.chars().count();
    let keep_tail = max_chars.saturating_sub(prefix_len + 4);
    let tail: String = chars[chars.len().saturating_sub(keep_tail)..]
        .iter()
        .collect();
    let trimmed_tail = tail.trim_start_matches('\\');
    if trimmed_tail.is_empty() {
        format!("{prefix}...")
    } else {
        format!("{prefix}...\\{trimmed_tail}")
    }
}

fn draw_background_glow(buf: &mut [u8], w: i32, h: i32) {
    // Pure crisp white base with soft curved Pokat elliptical glow rising along the bottom.
    let wf = w as f32;
    let hf = h as f32;
    let cx = wf * 0.50;
    let cy = hf * 1.24;
    let rx = wf * 0.74;
    let ry = hf * 0.56;

    for y in 0..h {
        let py = y as f32 + 0.5;
        let dy = (py - cy) / ry;
        let dy2 = dy * dy;
        for x in 0..w {
            let px = x as f32 + 0.5;
            let dx = (px - cx) / rx;
            let dist = (dx * dx + dy2).sqrt();

            let mut r = 255.0f32;
            let mut g = 255.0f32;
            let mut b = 255.0f32;

            // Soft wide elliptical falloff (fade smoothly to 0 before y ≈ 0.45 * h)
            let norm_fade = ((1.38 - dist) / 1.05).clamp(0.0, 1.0);
            let smooth = norm_fade * norm_fade * (3.0 - 2.0 * norm_fade);
            let vert_mask = ((py / hf - 0.34) / 0.66).clamp(0.0, 1.0);
            let alpha = smooth * vert_mask.powf(1.35) * 0.175;

            if alpha > 0.0005 {
                // Diagonal gradient matching Figma: #6EB4FF -> #1D86FF -> #0077FF
                let t = ((px / wf) * 0.45 + (py / hf) * 0.55).clamp(0.0, 1.0);
                let (gr, gg, gb) = if t < 0.5 {
                    let k = t * 2.0;
                    (
                        110.0 + (29.0 - 110.0) * k,
                        180.0 + (134.0 - 180.0) * k,
                        255.0,
                    )
                } else {
                    let k = (t - 0.5) * 2.0;
                    (
                        29.0 + (0.0 - 29.0) * k,
                        134.0 + (119.0 - 134.0) * k,
                        255.0,
                    )
                };
                let dither = hash_dither(x, y) * 0.75;
                r = (r * (1.0 - alpha) + gr * alpha + dither).clamp(0.0, 255.0);
                g = (g * (1.0 - alpha) + gg * alpha + dither).clamp(0.0, 255.0);
                b = (b * (1.0 - alpha) + gb * alpha + dither).clamp(0.0, 255.0);
            }

            let idx = ((y * w + x) * 4) as usize;
            buf[idx] = b.round() as u8;
            buf[idx + 1] = g.round() as u8;
            buf[idx + 2] = r.round() as u8;
            buf[idx + 3] = 255;
        }
    }
}

fn draw_folder_icon(buf: &mut [u8], cw: i32, ch: i32, x: f32, y: f32, sz: f32, color: (u8, u8, u8)) {
    let body_y = y + sz * 0.24;
    let body_h = sz * 0.64;
    stroke_rounded_rect(buf, cw, ch, x, y + sz * 0.14, x + sz * 0.44, body_y + sz * 0.14, sz * 0.08, sz * 0.09, color, 0.9);
    fill_rounded_rect(buf, cw, ch, x + sz * 0.04, body_y, x + sz * 0.96, body_y + body_h, sz * 0.12, (255, 255, 255), 0.9);
    stroke_rounded_rect(buf, cw, ch, x, body_y, x + sz, body_y + body_h, sz * 0.12, sz * 0.095, color, 0.95);
}

fn draw_checkmark(buf: &mut [u8], cw: i32, ch: i32, cx: f32, cy: f32, sz: f32, stroke: f32, color: (u8, u8, u8)) {
    let p0 = (cx - sz * 0.44, cy + sz * 0.02);
    let p1 = (cx - sz * 0.12, cy + sz * 0.34);
    let p2 = (cx + sz * 0.46, cy - sz * 0.30);
    draw_line(buf, cw, ch, p0.0, p0.1, p1.0, p1.1, stroke, color, 1.0);
    draw_line(buf, cw, ch, p1.0, p1.1, p2.0, p2.1, stroke, color, 1.0);
}

pub fn render_frame(buf: &mut [u8], w: i32, h: i32, dpi: u32, state: &UiState) -> HitLayout {
    let scale = (dpi as f32 / 96.0).max(1.0);
    let mut hits = HitLayout::default();

    draw_background_glow(buf, w, h);

    // Subtle 1px outer frame edge for clean separation on light wallpapers / Win10.
    stroke_rounded_rect(buf, w, h, 0.5, 0.5, w as f32 - 0.5, h as f32 - 0.5, 1.0, 1.0, (226, 232, 240), 0.9);

    // Top-right window controls (Minimize, Close)
    let is_installing = matches!(state.phase, UiPhase::Installing { .. });
    let btn_sz = 28.0 * scale;
    let ctrl_y = 10.0 * scale;
    let close_x1 = w as f32 - 10.0 * scale;
    let close_x0 = close_x1 - btn_sz;
    let min_x1 = close_x0 - 2.0 * scale;
    let min_x0 = min_x1 - btn_sz;

    hits.minimize = HitRect {
        x0: min_x0.round() as i32,
        y0: ctrl_y.round() as i32,
        x1: min_x1.round() as i32,
        y1: (ctrl_y + btn_sz).round() as i32,
    };
    if !is_installing {
        hits.close = HitRect {
            x0: close_x0.round() as i32,
            y0: ctrl_y.round() as i32,
            x1: close_x1.round() as i32,
            y1: (ctrl_y + btn_sz).round() as i32,
        };
    }

    if state.hover == HoverTarget::Minimize {
        fill_rounded_rect(buf, w, h, min_x0, ctrl_y, min_x1, ctrl_y + btn_sz, 6.0 * scale, (241, 245, 249), 1.0);
    }
    let min_col = if state.hover == HoverTarget::Minimize {
        (15, 23, 42)
    } else {
        (100, 116, 139)
    };
    let min_cy = ctrl_y + btn_sz * 0.5;
    draw_line(
        buf,
        w,
        h,
        min_x0 + 9.0 * scale,
        min_cy,
        min_x1 - 9.0 * scale,
        min_cy,
        1.35 * scale,
        min_col,
        1.0,
    );

    if !is_installing && state.hover == HoverTarget::Close {
        fill_rounded_rect(buf, w, h, close_x0, ctrl_y, close_x1, ctrl_y + btn_sz, 6.0 * scale, (239, 68, 68), 1.0);
    }
    let close_col = if is_installing {
        (203, 213, 225)
    } else if state.hover == HoverTarget::Close {
        (255, 255, 255)
    } else {
        (100, 116, 139)
    };
    let pad_x = 9.5 * scale;
    draw_line(
        buf,
        w,
        h,
        close_x0 + pad_x,
        ctrl_y + pad_x,
        close_x1 - pad_x,
        ctrl_y + btn_sz - pad_x,
        1.35 * scale,
        close_col,
        1.0,
    );
    draw_line(
        buf,
        w,
        h,
        close_x1 - pad_x,
        ctrl_y + pad_x,
        close_x0 + pad_x,
        ctrl_y + btn_sz - pad_x,
        1.35 * scale,
        close_col,
        1.0,
    );

    // Center hero (transparent blue mascot silhouette directly on white card, no box shadow)
    let icon_sz = 72.0 * scale;
    let icon_x = (w as f32 - icon_sz) * 0.5;
    let icon_y = 38.0 * scale;
    blit_sprite_scaled(buf, w, h, app_icon_sprite(), icon_x, icon_y, icon_sz, icon_sz);

    // Pokat dark wordmark (320x100 => 80x25 logical)
    let wm_h = 25.0 * scale;
    let wm_w = wm_h * (320.0 / 100.0);
    let wm_x = (w as f32 - wm_w) * 0.5;
    let wm_y = 119.0 * scale;
    blit_sprite_scaled(buf, w, h, wordmark_sprite(), wm_x, wm_y, wm_w, wm_h);

    let subtitle = match state.kind {
        AppKind::Installer => match state.mode {
            InstallMode::Fresh => "내 PC에서 바로 실행되는 Windows 로컬 AI 비서".to_string(),
            InstallMode::Update => {
                if let Some(old) = state.installed_version.as_deref() {
                    let clean = old.trim().trim_start_matches(['v', 'V']);
                    if !clean.is_empty() {
                        format!("v{clean}에서 v{APP_VERSION}으로 업데이트합니다")
                    } else {
                        format!("Pokat v{APP_VERSION}으로 업데이트할 준비가 되었습니다")
                    }
                } else {
                    format!("Pokat v{APP_VERSION}으로 업데이트할 준비가 되었습니다")
                }
            }
            InstallMode::Reinstall => format!("Pokat v{APP_VERSION}이 이미 설치되어 있습니다"),
        },
        AppKind::Uninstaller => match &state.phase {
            UiPhase::Done => "Pokat이 이 PC에서 제거되었습니다".to_string(),
            UiPhase::Error(_) => "Pokat 제거 중 문제가 발생했습니다".to_string(),
            _ => "이 PC에서 Pokat을 제거합니다".to_string(),
        },
    };
    stamp_text_2x(
        buf,
        w,
        h,
        s_px(24.0, scale),
        s_px(151.0, scale),
        w - s_px(48.0, scale),
        s_px(20.0, scale),
        &subtitle,
        12.5 * scale,
        FW_NORMAL as i32,
        (100, 116, 139),
        1.0,
        true,
        false,
    );

    let version_label = match state.kind {
        AppKind::Installer => format!("버전 {APP_VERSION}"),
        AppKind::Uninstaller => {
            if let Some(old) = state.installed_version.as_deref() {
                let clean = old.trim().trim_start_matches(['v', 'V']);
                if !clean.is_empty() {
                    format!("설치된 버전 {clean}")
                } else {
                    format!("버전 {APP_VERSION}")
                }
            } else {
                format!("버전 {APP_VERSION}")
            }
        }
    };
    stamp_text_2x(
        buf,
        w,
        h,
        s_px(24.0, scale),
        s_px(172.0, scale),
        w - s_px(48.0, scale),
        s_px(16.0, scale),
        &version_label,
        11.0 * scale,
        FW_NORMAL as i32,
        (148, 163, 184),
        1.0,
        true,
        false,
    );

    // Lower content zone (x = 36..404 logical)
    let card_x0 = 36.0 * scale;
    let card_x1 = w as f32 - 36.0 * scale;

    match (&state.kind, &state.phase) {
        (AppKind::Installer, UiPhase::Ready) => {
            // Install directory row
            let path_y0 = 200.0 * scale;
            let path_y1 = 236.0 * scale;
            fill_rounded_rect(buf, w, h, card_x0, path_y0, card_x1, path_y1, 10.0 * scale, (255, 255, 255), 0.94);
            let path_border = if state.hover == HoverTarget::ChangeDir {
                (147, 197, 253)
            } else {
                (226, 232, 240)
            };
            stroke_rounded_rect(buf, w, h, card_x0, path_y0, card_x1, path_y1, 10.0 * scale, 1.0 * scale, path_border, 1.0);

            draw_folder_icon(
                buf,
                w,
                h,
                card_x0 + 12.0 * scale,
                path_y0 + 11.5 * scale,
                13.0 * scale,
                (100, 116, 139),
            );

            let display_dir = truncate_path_display(&state.install_dir, 40);
            stamp_text_2x(
                buf,
                w,
                h,
                (card_x0 + 31.0 * scale).round() as i32,
                path_y0.round() as i32,
                (card_x1 - card_x0 - 90.0 * scale).round() as i32,
                (path_y1 - path_y0).round() as i32,
                &display_dir,
                11.5 * scale,
                FW_NORMAL as i32,
                (71, 85, 105),
                1.0,
                false,
                false,
            );

            let chg_x0 = card_x1 - 54.0 * scale;
            let chg_x1 = card_x1 - 5.0 * scale;
            let chg_y0 = path_y0 + 4.5 * scale;
            let chg_y1 = path_y1 - 4.5 * scale;
            hits.change_dir = HitRect {
                x0: chg_x0.round() as i32,
                y0: chg_y0.round() as i32,
                x1: chg_x1.round() as i32,
                y1: chg_y1.round() as i32,
            };
            if state.hover == HoverTarget::ChangeDir {
                fill_rounded_rect(buf, w, h, chg_x0, chg_y0, chg_x1, chg_y1, 7.0 * scale, (239, 246, 255), 1.0);
            }
            stamp_text_2x(
                buf,
                w,
                h,
                chg_x0.round() as i32,
                chg_y0.round() as i32,
                (chg_x1 - chg_x0).round() as i32,
                (chg_y1 - chg_y0).round() as i32,
                "변경",
                12.0 * scale,
                FW_SEMIBOLD as i32,
                (0, 119, 255),
                1.0,
                true,
                false,
            );

            // Desktop shortcut checkbox row
            let cb_y = 250.5 * scale;
            let cb_sz = 15.0 * scale;
            hits.desktop_checkbox = HitRect {
                x0: card_x0.round() as i32,
                y0: (cb_y - 4.0 * scale).round() as i32,
                x1: (card_x0 + 210.0 * scale).round() as i32,
                y1: (cb_y + cb_sz + 4.0 * scale).round() as i32,
            };
            if state.create_desktop_shortcut {
                let cb_fill = if state.hover == HoverTarget::DesktopCheckbox {
                    (0, 102, 224)
                } else {
                    (0, 119, 255)
                };
                fill_rounded_rect(buf, w, h, card_x0, cb_y, card_x0 + cb_sz, cb_y + cb_sz, 4.0 * scale, cb_fill, 1.0);
                draw_checkmark(
                    buf,
                    w,
                    h,
                    card_x0 + cb_sz * 0.5,
                    cb_y + cb_sz * 0.5,
                    8.5 * scale,
                    1.8 * scale,
                    (255, 255, 255),
                );
            } else {
                fill_rounded_rect(buf, w, h, card_x0, cb_y, card_x0 + cb_sz, cb_y + cb_sz, 4.0 * scale, (255, 255, 255), 0.96);
                let border = if state.hover == HoverTarget::DesktopCheckbox {
                    (0, 119, 255)
                } else {
                    (203, 213, 225)
                };
                stroke_rounded_rect(buf, w, h, card_x0, cb_y, card_x0 + cb_sz, cb_y + cb_sz, 4.0 * scale, 1.25 * scale, border, 1.0);
            }
            stamp_text_2x(
                buf,
                w,
                h,
                (card_x0 + 23.0 * scale).round() as i32,
                (cb_y - 2.0 * scale).round() as i32,
                s_px(210.0, scale),
                (cb_sz + 4.0 * scale).round() as i32,
                "바탕 화면 바로가기 만들기",
                12.0 * scale,
                FW_NORMAL as i32,
                (71, 85, 105),
                1.0,
                false,
                false,
            );

            // Primary CTA button
            let btn_y0 = 286.0 * scale;
            let btn_y1 = 330.0 * scale;
            hits.primary_btn = HitRect {
                x0: card_x0.round() as i32,
                y0: btn_y0.round() as i32,
                x1: card_x1.round() as i32,
                y1: btn_y1.round() as i32,
            };
            let btn_col = if state.pressed == HoverTarget::PrimaryBtn {
                (0, 87, 194)
            } else if state.hover == HoverTarget::PrimaryBtn {
                (0, 102, 224)
            } else {
                (0, 119, 255)
            };
            draw_soft_shadow(
                buf,
                w,
                h,
                card_x0 + 4.0 * scale,
                btn_y0 + 2.0 * scale,
                card_x1 - 4.0 * scale,
                btn_y1,
                12.0 * scale,
                12.0 * scale,
                6.0 * scale,
                (0, 119, 255),
                0.28,
            );
            fill_rounded_rect(buf, w, h, card_x0, btn_y0, card_x1, btn_y1, 12.0 * scale, btn_col, 1.0);
            let cta_label = match state.mode {
                InstallMode::Fresh => "Pokat 설치",
                InstallMode::Update => "Pokat 업데이트",
                InstallMode::Reinstall => "Pokat 재설치",
            };
            stamp_text_2x(
                buf,
                w,
                h,
                card_x0.round() as i32,
                btn_y0.round() as i32,
                (card_x1 - card_x0).round() as i32,
                (btn_y1 - btn_y0).round() as i32,
                cta_label,
                14.0 * scale,
                FW_BOLD as i32,
                (255, 255, 255),
                1.0,
                true,
                false,
            );
        }
        (AppKind::Uninstaller, UiPhase::Ready) => {
            // Read-only installed directory card
            let path_y0 = 200.0 * scale;
            let path_y1 = 236.0 * scale;
            fill_rounded_rect(buf, w, h, card_x0, path_y0, card_x1, path_y1, 10.0 * scale, (255, 255, 255), 0.94);
            stroke_rounded_rect(buf, w, h, card_x0, path_y0, card_x1, path_y1, 10.0 * scale, 1.0 * scale, (226, 232, 240), 1.0);

            draw_folder_icon(
                buf,
                w,
                h,
                card_x0 + 12.0 * scale,
                path_y0 + 11.5 * scale,
                13.0 * scale,
                (100, 116, 139),
            );

            let display_dir = truncate_path_display(&state.install_dir, 44);
            stamp_text_2x(
                buf,
                w,
                h,
                (card_x0 + 31.0 * scale).round() as i32,
                path_y0.round() as i32,
                (card_x1 - card_x0 - 44.0 * scale).round() as i32,
                (path_y1 - path_y0).round() as i32,
                &display_dir,
                11.5 * scale,
                FW_NORMAL as i32,
                (71, 85, 105),
                1.0,
                false,
                false,
            );

            // Optional user data removal checkbox (default unchecked)
            let cb_y = 250.5 * scale;
            let cb_sz = 15.0 * scale;
            hits.desktop_checkbox = HitRect {
                x0: card_x0.round() as i32,
                y0: (cb_y - 4.0 * scale).round() as i32,
                x1: card_x1.round() as i32,
                y1: (cb_y + cb_sz + 4.0 * scale).round() as i32,
            };
            if state.remove_user_data {
                let cb_fill = if state.hover == HoverTarget::DesktopCheckbox {
                    (0, 102, 224)
                } else {
                    (0, 119, 255)
                };
                fill_rounded_rect(buf, w, h, card_x0, cb_y, card_x0 + cb_sz, cb_y + cb_sz, 4.0 * scale, cb_fill, 1.0);
                draw_checkmark(
                    buf,
                    w,
                    h,
                    card_x0 + cb_sz * 0.5,
                    cb_y + cb_sz * 0.5,
                    8.5 * scale,
                    1.8 * scale,
                    (255, 255, 255),
                );
            } else {
                fill_rounded_rect(buf, w, h, card_x0, cb_y, card_x0 + cb_sz, cb_y + cb_sz, 4.0 * scale, (255, 255, 255), 0.96);
                let border = if state.hover == HoverTarget::DesktopCheckbox {
                    (0, 119, 255)
                } else {
                    (203, 213, 225)
                };
                stroke_rounded_rect(buf, w, h, card_x0, cb_y, card_x0 + cb_sz, cb_y + cb_sz, 4.0 * scale, 1.25 * scale, border, 1.0);
            }
            stamp_text_2x(
                buf,
                w,
                h,
                (card_x0 + 23.0 * scale).round() as i32,
                (cb_y - 2.0 * scale).round() as i32,
                (card_x1 - card_x0 - 24.0 * scale).round() as i32,
                (cb_sz + 4.0 * scale).round() as i32,
                "앱 설정 및 대화 기록도 삭제 (AI 모델 유지)",
                11.5 * scale,
                FW_NORMAL as i32,
                (71, 85, 105),
                1.0,
                false,
                false,
            );

            // Two-button footer: 취소 (left) + Pokat 제거 (right crimson)
            let btn_y0 = 286.0 * scale;
            let btn_y1 = 330.0 * scale;
            let sec_x1 = card_x0 + 116.0 * scale;
            let pri_x0 = sec_x1 + 12.0 * scale;

            hits.secondary_btn = HitRect {
                x0: card_x0.round() as i32,
                y0: btn_y0.round() as i32,
                x1: sec_x1.round() as i32,
                y1: btn_y1.round() as i32,
            };
            hits.primary_btn = HitRect {
                x0: pri_x0.round() as i32,
                y0: btn_y0.round() as i32,
                x1: card_x1.round() as i32,
                y1: btn_y1.round() as i32,
            };

            let sec_bg = if state.hover == HoverTarget::SecondaryBtn {
                (248, 250, 252)
            } else {
                (255, 255, 255)
            };
            fill_rounded_rect(buf, w, h, card_x0, btn_y0, sec_x1, btn_y1, 12.0 * scale, sec_bg, 0.98);
            stroke_rounded_rect(buf, w, h, card_x0, btn_y0, sec_x1, btn_y1, 12.0 * scale, 1.0 * scale, (203, 213, 225), 1.0);
            stamp_text_2x(
                buf,
                w,
                h,
                card_x0.round() as i32,
                btn_y0.round() as i32,
                (sec_x1 - card_x0).round() as i32,
                (btn_y1 - btn_y0).round() as i32,
                "취소",
                13.5 * scale,
                FW_MEDIUM as i32,
                (51, 65, 85),
                1.0,
                true,
                false,
            );

            let pri_col = if state.pressed == HoverTarget::PrimaryBtn {
                (153, 27, 27)
            } else if state.hover == HoverTarget::PrimaryBtn {
                (185, 28, 28)
            } else {
                (220, 38, 38)
            };
            draw_soft_shadow(
                buf,
                w,
                h,
                pri_x0 + 4.0 * scale,
                btn_y0 + 2.0 * scale,
                card_x1 - 4.0 * scale,
                btn_y1,
                12.0 * scale,
                12.0 * scale,
                6.0 * scale,
                (220, 38, 38),
                0.22,
            );
            fill_rounded_rect(buf, w, h, pri_x0, btn_y0, card_x1, btn_y1, 12.0 * scale, pri_col, 1.0);
            stamp_text_2x(
                buf,
                w,
                h,
                pri_x0.round() as i32,
                btn_y0.round() as i32,
                (card_x1 - pri_x0).round() as i32,
                (btn_y1 - btn_y0).round() as i32,
                "Pokat 제거",
                14.0 * scale,
                FW_BOLD as i32,
                (255, 255, 255),
                1.0,
                true,
                false,
            );
        }
        (
            _,
            UiPhase::Installing {
                progress,
                status,
                anim_t,
            },
        ) => {
            stamp_text_2x(
                buf,
                w,
                h,
                s_px(32.0, scale),
                s_px(222.0, scale),
                w - s_px(64.0, scale),
                s_px(24.0, scale),
                status,
                13.0 * scale,
                FW_SEMIBOLD as i32,
                (30, 41, 59),
                1.0,
                true,
                false,
            );

            let bar_x0 = 56.0 * scale;
            let bar_x1 = w as f32 - 56.0 * scale;
            let bar_y0 = 256.0 * scale;
            let bar_y1 = 263.0 * scale;
            let bar_r = 3.5 * scale;
            fill_rounded_rect(buf, w, h, bar_x0, bar_y0, bar_x1, bar_y1, bar_r, (148, 163, 184), 0.28);

            let clamped = progress.clamp(0.06, 1.0);
            let fill_w = (bar_x1 - bar_x0) * clamped;
            let fill_x1 = (bar_x0 + fill_w).max(bar_x0 + 12.0 * scale).min(bar_x1);
            fill_rounded_rect(buf, w, h, bar_x0, bar_y0, fill_x1, bar_y1, bar_r, (0, 119, 255), 1.0);

            // Smooth traveling highlight pulse inside the active bar fill
            if clamped < 0.995 {
                let sweep = ((anim_t * 0.85) % 1.45) - 0.25;
                let span = (fill_x1 - bar_x0).max(1.0);
                let shimmer_cx = bar_x0 + sweep * span;
                let half_shimmer = 42.0 * scale;
                let ix0 = bar_x0.floor().max(0.0) as i32;
                let ix1 = fill_x1.ceil().min(w as f32) as i32;
                let iy0 = bar_y0.floor().max(0.0) as i32;
                let iy1 = bar_y1.ceil().min(h as f32) as i32;
                for y in iy0..iy1 {
                    let py = y as f32 + 0.5;
                    for x in ix0..ix1 {
                        let px = x as f32 + 0.5;
                        let sd = rounded_rect_sdf(px, py, bar_x0, bar_y0, fill_x1, bar_y1, bar_r);
                        let cov = (0.5 - sd).clamp(0.0, 1.0);
                        if cov > 0.01 {
                            let d = ((px - shimmer_cx).abs() / half_shimmer).clamp(0.0, 1.0);
                            let s = (1.0 - d) * (1.0 - d) * 0.55;
                            if s > 0.005 {
                                blend_pixel(buf, w, h, x, y, 147.0, 197.0, 253.0, cov * s);
                            }
                        }
                    }
                }
            }

            let pct = (progress.clamp(0.0, 1.0) * 100.0).round() as i32;
            let progress_caption = match state.kind {
                AppKind::Installer => format!("{pct}%  설치가 끝나면 Pokat이 자동으로 열립니다"),
                AppKind::Uninstaller => format!("{pct}%  잠시만 기다려 주세요"),
            };
            stamp_text_2x(
                buf,
                w,
                h,
                s_px(32.0, scale),
                s_px(278.0, scale),
                w - s_px(64.0, scale),
                s_px(20.0, scale),
                &progress_caption,
                11.5 * scale,
                FW_NORMAL as i32,
                (100, 116, 139),
                1.0,
                true,
                false,
            );
        }
        (_, UiPhase::Done) => {
            let circ_sz = 34.0 * scale;
            let cx = w as f32 * 0.5;
            let cy = 224.0 * scale;
            draw_soft_shadow(
                buf,
                w,
                h,
                cx - circ_sz * 0.5,
                cy - circ_sz * 0.5,
                cx + circ_sz * 0.5,
                cy + circ_sz * 0.5,
                circ_sz * 0.5,
                10.0 * scale,
                4.0 * scale,
                (16, 185, 129),
                0.28,
            );
            fill_rounded_rect(
                buf,
                w,
                h,
                cx - circ_sz * 0.5,
                cy - circ_sz * 0.5,
                cx + circ_sz * 0.5,
                cy + circ_sz * 0.5,
                circ_sz * 0.5,
                (16, 185, 129),
                1.0,
            );
            draw_checkmark(buf, w, h, cx, cy, 15.0 * scale, 2.5 * scale, (255, 255, 255));

            let (done_title, done_desc, done_btn) = match state.kind {
                AppKind::Installer => (
                    "설치가 완료되었습니다",
                    "잠시 후 Pokat이 자동으로 열립니다",
                    "바로 실행",
                ),
                AppKind::Uninstaller => (
                    "제거가 완료되었습니다",
                    if state.remove_user_data {
                        "앱 파일과 설정 및 대화 기록이 모두 정리되었습니다"
                    } else {
                        "앱 설정과 다운로드된 AI 모델은 유지되었습니다"
                    },
                    "닫기",
                ),
            };

            stamp_text_2x(
                buf,
                w,
                h,
                s_px(32.0, scale),
                s_px(250.0, scale),
                w - s_px(64.0, scale),
                s_px(22.0, scale),
                done_title,
                14.0 * scale,
                FW_BOLD as i32,
                (15, 23, 42),
                1.0,
                true,
                false,
            );
            stamp_text_2x(
                buf,
                w,
                h,
                s_px(32.0, scale),
                s_px(273.0, scale),
                w - s_px(64.0, scale),
                s_px(18.0, scale),
                done_desc,
                12.0 * scale,
                FW_NORMAL as i32,
                (100, 116, 139),
                1.0,
                true,
                false,
            );

            let pw = 112.0 * scale;
            let ph = 32.0 * scale;
            let px0 = (w as f32 - pw) * 0.5;
            let py0 = 300.0 * scale;
            hits.primary_btn = HitRect {
                x0: px0.round() as i32,
                y0: py0.round() as i32,
                x1: (px0 + pw).round() as i32,
                y1: (py0 + ph).round() as i32,
            };
            let bg = if state.hover == HoverTarget::PrimaryBtn {
                (239, 246, 255)
            } else {
                (255, 255, 255)
            };
            fill_rounded_rect(buf, w, h, px0, py0, px0 + pw, py0 + ph, 16.0 * scale, bg, 0.95);
            stroke_rounded_rect(buf, w, h, px0, py0, px0 + pw, py0 + ph, 16.0 * scale, 1.0 * scale, (191, 219, 254), 1.0);
            stamp_text_2x(
                buf,
                w,
                h,
                px0.round() as i32,
                py0.round() as i32,
                pw.round() as i32,
                ph.round() as i32,
                done_btn,
                12.0 * scale,
                FW_MEDIUM as i32,
                (0, 119, 255),
                1.0,
                true,
                false,
            );
        }
        (_, UiPhase::Error(msg)) => {
            let box_y0 = 204.0 * scale;
            let box_y1 = 264.0 * scale;
            fill_rounded_rect(buf, w, h, card_x0, box_y0, card_x1, box_y1, 10.0 * scale, (254, 242, 242), 1.0);
            stroke_rounded_rect(buf, w, h, card_x0, box_y0, card_x1, box_y1, 10.0 * scale, 1.0 * scale, (254, 202, 202), 1.0);
            stamp_text_2x(
                buf,
                w,
                h,
                (card_x0 + 14.0 * scale).round() as i32,
                (box_y0 + 6.0 * scale).round() as i32,
                (card_x1 - card_x0 - 28.0 * scale).round() as i32,
                (box_y1 - box_y0 - 12.0 * scale).round() as i32,
                msg,
                12.0 * scale,
                FW_NORMAL as i32,
                (185, 28, 28),
                1.0,
                true,
                true,
            );

            let btn_y0 = 286.0 * scale;
            let btn_y1 = 328.0 * scale;
            let pri_x1 = card_x0 + 224.0 * scale;
            let sec_x0 = pri_x1 + 12.0 * scale;

            hits.primary_btn = HitRect {
                x0: card_x0.round() as i32,
                y0: btn_y0.round() as i32,
                x1: pri_x1.round() as i32,
                y1: btn_y1.round() as i32,
            };
            hits.secondary_btn = HitRect {
                x0: sec_x0.round() as i32,
                y0: btn_y0.round() as i32,
                x1: card_x1.round() as i32,
                y1: btn_y1.round() as i32,
            };

            let pri_col = if state.hover == HoverTarget::PrimaryBtn {
                (0, 102, 224)
            } else {
                (0, 119, 255)
            };
            fill_rounded_rect(buf, w, h, card_x0, btn_y0, pri_x1, btn_y1, 11.0 * scale, pri_col, 1.0);
            stamp_text_2x(
                buf,
                w,
                h,
                card_x0.round() as i32,
                btn_y0.round() as i32,
                (pri_x1 - card_x0).round() as i32,
                (btn_y1 - btn_y0).round() as i32,
                "다시 시도",
                13.5 * scale,
                FW_BOLD as i32,
                (255, 255, 255),
                1.0,
                true,
                false,
            );

            let sec_bg = if state.hover == HoverTarget::SecondaryBtn {
                (248, 250, 252)
            } else {
                (255, 255, 255)
            };
            fill_rounded_rect(buf, w, h, sec_x0, btn_y0, card_x1, btn_y1, 11.0 * scale, sec_bg, 0.98);
            stroke_rounded_rect(buf, w, h, sec_x0, btn_y0, card_x1, btn_y1, 11.0 * scale, 1.0 * scale, (203, 213, 225), 1.0);
            stamp_text_2x(
                buf,
                w,
                h,
                sec_x0.round() as i32,
                btn_y0.round() as i32,
                (card_x1 - sec_x0).round() as i32,
                (btn_y1 - btn_y0).round() as i32,
                "닫기",
                13.5 * scale,
                FW_MEDIUM as i32,
                (51, 65, 85),
                1.0,
                true,
                false,
            );
        }
    }

    hits
}
