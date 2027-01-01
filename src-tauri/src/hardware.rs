use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::mem::size_of;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendedModelCard {
    pub id: String,
    pub label: String,
    pub subtitle: String,
    pub size_gb: f64,
    pub min_vram_gb: f64,
    pub vision: bool,
    pub tools: bool,
    pub recommended: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageDriveOption {
    pub letter: String,
    pub path: String,
    pub media_type: String,
    pub free_gb: f64,
    pub total_gb: f64,
    pub recommended: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub cpu_name: String,
    pub cpu_threads: usize,
    pub total_ram_gb: f64,
    pub avail_ram_gb: f64,
    pub gpu_name: String,
    pub vram_mb: u64,
    pub vram_gb: f64,
    pub gpu_vendor: String,
    pub recommended_storage_dir: String,
    pub recommended_storage_media: String,
    pub storage_free_gb: f64,
    pub drives: Vec<StorageDriveOption>,
    pub tier: String,
    pub recommended_model: String,
    pub recommended_reason: String,
    pub catalog: Vec<RecommendedModelCard>,
    pub alternative_models: Vec<RecommendedModelCard>,
}

static CACHED_PROFILE: OnceLock<HardwareProfile> = OnceLock::new();

pub fn recommend_model_for_specs(vram_mb: u64, total_ram_gb: f64) -> (&'static str, &'static str, &'static str) {
    if vram_mb >= 5_000 || (vram_mb == 0 && total_ram_gb >= 22.0) {
        (
            "high",
            "pebble-pro",
            "PC와 스마트폰이 동일한 가중치를 공유하는 포켓 기본 비전 및 터미널 모델",
        )
    } else if vram_mb >= 2_500 || total_ram_gb >= 10.0 {
        (
            "mid",
            "pebble-lite",
            "일반 노트북과 중급 스마트폰 맞춤 경량 즉답 비전 및 터미널 모델",
        )
    } else {
        (
            "light",
            "pebble-mini",
            "적은 메모리에서도 빠르게 응답하는 포켓 초경량 즉답 모델",
        )
    }
}

fn detect_ram_gb() -> (f64, f64) {
    unsafe {
        let mut mem = MEMORYSTATUSEX {
            dwLength: size_of::<MEMORYSTATUSEX>() as u32,
            dwMemoryLoad: 0,
            ullTotalPhys: 0,
            ullAvailPhys: 0,
            ullTotalPageFile: 0,
            ullAvailPageFile: 0,
            ullTotalVirtual: 0,
            ullAvailVirtual: 0,
            ullAvailExtendedVirtual: 0,
        };
        if GlobalMemoryStatusEx(&mut mem) != 0 && mem.ullTotalPhys > 0 {
            let total = (mem.ullTotalPhys as f64 / 1_073_741_824.0 * 10.0).round() / 10.0;
            let avail = (mem.ullAvailPhys as f64 / 1_073_741_824.0 * 10.0).round() / 10.0;
            (total, avail)
        } else {
            (16.0, 8.0)
        }
    }
}

fn disk_space_gb(root: &str) -> Option<(f64, f64)> {
    if !Path::new(root).exists() {
        return None;
    }
    let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
    let mut free_avail = 0u64;
    let mut total = 0u64;
    let mut total_free = 0u64;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_avail,
            &mut total,
            &mut total_free,
        )
    };
    if ok != 0 && total > 0 {
        let free_gb = (free_avail as f64 / 1_073_741_824.0 * 10.0).round() / 10.0;
        let total_gb = (total as f64 / 1_073_741_824.0 * 10.0).round() / 10.0;
        Some((free_gb, total_gb))
    } else {
        None
    }
}

fn detect_drive_media_types() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let ps = r#"
$disks = @{}
Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
  $mt = switch ([int]$_.MediaType) { 4 {'SSD'} 3 {'HDD'} default {'Disk'} }
  $disks[[string]$_.DeviceId] = $mt
}
Get-CimInstance -Namespace root/Microsoft/Windows/Storage -ClassName MSFT_Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
  $m = $disks[[string]$_.DiskNumber]
  if (-not $m) { $m = 'Disk' }
  Write-Output ($_.DriveLetter + '|' + $m)
}
"#;
    if let Ok(out) = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if let Some((letter, media)) = line.split_once('|') {
                let l = letter.trim().to_uppercase();
                let m = media.trim();
                if !l.is_empty() && !m.is_empty() {
                    map.insert(l, m.to_string());
                }
            }
        }
    }
    map
}

fn discover_storage_drives() -> (Vec<StorageDriveOption>, String, f64, String) {
    let media_map = detect_drive_media_types();
    let mut drives: Vec<StorageDriveOption> = Vec::new();

    if let Some((free_gb, total_gb)) = disk_space_gb("C:\\") {
        let path = dirs::data_local_dir()
            .unwrap_or_else(|| std::path::PathBuf::from("C:\\"))
            .join("PokatAI")
            .to_string_lossy()
            .to_string();
        let media_type = media_map
            .get("C")
            .cloned()
            .unwrap_or_else(|| "Disk".to_string());
        drives.push(StorageDriveOption {
            letter: "C".to_string(),
            path,
            media_type,
            free_gb,
            total_gb,
            recommended: false,
        });
    }

    for letter in 'D'..='Z' {
        let root = format!("{letter}:\\");
        if let Some((free_gb, total_gb)) = disk_space_gb(&root) {
            if total_gb >= 60.0 {
                let l = letter.to_string();
                let media_type = media_map
                    .get(&l)
                    .cloned()
                    .unwrap_or_else(|| "Disk".to_string());
                drives.push(StorageDriveOption {
                    letter: l,
                    path: format!("{letter}:\\PokatAI"),
                    media_type,
                    free_gb,
                    total_gb,
                    recommended: false,
                });
            }
        }
    }

    if drives.is_empty() {
        let fallback_path = dirs::data_local_dir()
            .unwrap_or_else(|| std::path::PathBuf::from("C:\\PokatAI"))
            .join("PokatAI")
            .to_string_lossy()
            .to_string();
        drives.push(StorageDriveOption {
            letter: "C".to_string(),
            path: fallback_path.clone(),
            media_type: "Disk".to_string(),
            free_gb: 20.0,
            total_gb: 100.0,
            recommended: true,
        });
        return (drives, fallback_path, 20.0, "Disk".to_string());
    }

    // Priority: (1) SSD with >= 25 GB free, (2) existing {path}\models with >= 8 GB free,
    // (3) largest free space (preferring >= 15 GB), (4) index 0
    let rec_idx = drives
        .iter()
        .position(|d| d.media_type == "SSD" && d.free_gb >= 25.0)
        .or_else(|| {
            drives
                .iter()
                .position(|d| Path::new(&d.path).join("models").join("manifests").exists() && d.free_gb >= 8.0)
        })
        .or_else(|| {
            drives
                .iter()
                .enumerate()
                .filter(|(_, d)| d.free_gb >= 15.0)
                .max_by(|a, b| a.1.free_gb.partial_cmp(&b.1.free_gb).unwrap_or(std::cmp::Ordering::Equal))
                .map(|(i, _)| i)
        })
        .unwrap_or(0);

    drives[rec_idx].recommended = true;
    let rec = drives[rec_idx].clone();
    (drives, rec.path, rec.free_gb, rec.media_type)
}

fn detect_cpu_name() -> String {
    let output = Command::new("reg")
        .args([
            "query",
            r"HKLM\HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            "/v",
            "ProcessorNameString",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    if let Ok(out) = output {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if line.contains("ProcessorNameString") {
                if let Some(idx) = line.find("REG_SZ") {
                    let name = line[idx + 6..].trim();
                    if !name.is_empty() {
                        return name.to_string();
                    }
                }
            }
        }
    }
    "Windows x64 Processor".to_string()
}

fn detect_gpu() -> (String, u64, String) {
    // 1. Fast accurate path for NVIDIA GPUs via nvidia-smi
    if let Ok(out) = Command::new("nvidia-smi")
        .args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(first_line) = text.lines().next() {
                let parts: Vec<&str> = first_line.split(',').map(|s| s.trim()).collect();
                if parts.len() >= 2 {
                    let name = parts[0].to_string();
                    let vram_mb = parts[1].parse::<f64>().unwrap_or(0.0).round() as u64;
                    if !name.is_empty() && vram_mb > 0 {
                        return (name, vram_mb, "nvidia".to_string());
                    }
                }
            }
        }
    }

    // 2. Fallback: Windows Display Class Registry (64-bit qwMemorySize supports >4GB VRAM accurately)
    let ps = r#"
$bestName = ''; $bestMem = 0
Get-ChildItem 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
  $m = [int64]($p.'HardwareInformation.qwMemorySize')
  if ($p.DriverDesc -and $m -gt $bestMem) { $bestMem = $m; $bestName = $p.DriverDesc }
}
if ($bestName) { Write-Output "$bestName|$([math]::Round($bestMem/1MB))" }
"#;
    if let Ok(out) = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        let text = String::from_utf8_lossy(&out.stdout);
        if let Some(line) = text.lines().find(|l| l.contains('|')) {
            let parts: Vec<&str> = line.split('|').collect();
            if parts.len() == 2 {
                let name = parts[0].trim().to_string();
                let vram_mb = parts[1].trim().parse::<u64>().unwrap_or(0);
                let lower = name.to_lowercase();
                let vendor = if lower.contains("nvidia") || lower.contains("geforce") || lower.contains("rtx") {
                    "nvidia"
                } else if lower.contains("amd") || lower.contains("radeon") {
                    "amd"
                } else if lower.contains("intel") || lower.contains("arc") {
                    "intel"
                } else {
                    "unknown"
                };
                return (name, vram_mb, vendor.to_string());
            }
        }
    }

    ("내장 그래픽 / CPU 모드".to_string(), 0, "none".to_string())
}

fn build_catalog(recommended_id: &str) -> Vec<RecommendedModelCard> {
    let mut cards: Vec<RecommendedModelCard> = crate::pebble::PEBBLE_SPECS
        .iter()
        .map(|s| RecommendedModelCard {
            id: s.id.to_string(),
            label: s.display_name.to_string(),
            subtitle: s.subtitle.to_string(),
            size_gb: s.size_gb,
            min_vram_gb: s.min_vram_gb,
            vision: true,
            tools: true,
            recommended: s.id == recommended_id,
        })
        .collect();

    let extras = vec![
        (
            "gemma4:12b",
            "Gemma 4 12B",
            "Google 12B 고성능 멀티모달 및 도구 호출 모델",
            7.5,
            10.0,
            true,
            true,
        ),
        (
            "qwen3.5:9b",
            "Qwen3.5 9B",
            "Alibaba 9B 균형형 비전 및 추론 모델",
            6.1,
            8.0,
            true,
            true,
        ),
        (
            "qwen3-vl:8b-instruct",
            "Qwen3-VL 8B Instruct",
            "초고속 즉답 전용 비전 모델",
            5.8,
            8.0,
            true,
            true,
        ),
        (
            "qwen3.5:2b",
            "Qwen3.5 2B",
            "Alibaba 2B 경량 고속 멀티모달 모델",
            2.5,
            2.5,
            true,
            true,
        ),
    ];

    for (id, label, subtitle, size_gb, min_vram_gb, vision, tools) in extras {
        cards.push(RecommendedModelCard {
            id: id.to_string(),
            label: label.to_string(),
            subtitle: subtitle.to_string(),
            size_gb,
            min_vram_gb,
            vision,
            tools,
            recommended: id == recommended_id,
        });
    }
    cards
}

fn build_alternative_models(vram_mb: u64, _total_ram_gb: f64) -> Vec<RecommendedModelCard> {
    if vram_mb >= 10_000 {
        vec![
            RecommendedModelCard {
                id: "gemma4:12b".to_string(),
                label: "Gemma 4 12B".to_string(),
                subtitle: "Google 최신 12B 멀티모달 (비전, 오디오, 도구)".to_string(),
                size_gb: 7.5,
                min_vram_gb: 10.0,
                vision: true,
                tools: true,
                recommended: true,
            },
            RecommendedModelCard {
                id: "qwen3.5:9b".to_string(),
                label: "Qwen3.5 9B".to_string(),
                subtitle: "Alibaba 최신 9B 고속 비전 및 추론".to_string(),
                size_gb: 6.1,
                min_vram_gb: 8.0,
                vision: true,
                tools: true,
                recommended: false,
            },
            RecommendedModelCard {
                id: "llama3.2-vision:11b".to_string(),
                label: "Llama 3.2 Vision 11B".to_string(),
                subtitle: "Meta 11B 오픈소스 비전 모델".to_string(),
                size_gb: 7.9,
                min_vram_gb: 10.0,
                vision: true,
                tools: false,
                recommended: false,
            },
        ]
    } else if vram_mb >= 6_000 {
        vec![
            RecommendedModelCard {
                id: "qwen3.5:9b".to_string(),
                label: "Qwen3.5 9B".to_string(),
                subtitle: "Alibaba 9B 균형 잡힌 비전 및 도구 모델".to_string(),
                size_gb: 6.1,
                min_vram_gb: 8.0,
                vision: true,
                tools: true,
                recommended: true,
            },
            RecommendedModelCard {
                id: "gemma4:e4b".to_string(),
                label: "Gemma 4 E4B".to_string(),
                subtitle: "Google 경량 멀티모달 (노트북/중급 GPU)".to_string(),
                size_gb: 6.1,
                min_vram_gb: 6.0,
                vision: true,
                tools: true,
                recommended: false,
            },
            RecommendedModelCard {
                id: "qwen3-vl:8b-instruct".to_string(),
                label: "Qwen3-VL 8B Instruct".to_string(),
                subtitle: "초고속 즉답 전용 비전 모델".to_string(),
                size_gb: 5.8,
                min_vram_gb: 8.0,
                vision: true,
                tools: true,
                recommended: false,
            },
        ]
    } else {
        vec![
            RecommendedModelCard {
                id: "qwen3.5:2b".to_string(),
                label: "Qwen3.5 2B".to_string(),
                subtitle: "일반 노트북용 초경량 멀티모달".to_string(),
                size_gb: 2.5,
                min_vram_gb: 2.5,
                vision: true,
                tools: true,
                recommended: true,
            },
            RecommendedModelCard {
                id: "qwen3.5:4b".to_string(),
                label: "Qwen3.5 4B".to_string(),
                subtitle: "조금 더 똑똑한 소형 비전 모델".to_string(),
                size_gb: 3.1,
                min_vram_gb: 4.0,
                vision: true,
                tools: true,
                recommended: false,
            },
            RecommendedModelCard {
                id: "gemma4:e2b".to_string(),
                label: "Gemma 4 E2B".to_string(),
                subtitle: "Google 경량 엣지 멀티모달".to_string(),
                size_gb: 4.5,
                min_vram_gb: 4.0,
                vision: true,
                tools: true,
                recommended: false,
            },
        ]
    }
}

pub fn detect_hardware_profile() -> HardwareProfile {
    CACHED_PROFILE
        .get_or_init(|| {
            let cpu_threads = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(8);
            let cpu_name = detect_cpu_name();
            let (total_ram_gb, avail_ram_gb) = detect_ram_gb();
            let (gpu_name, vram_mb, gpu_vendor) = detect_gpu();
            let vram_gb = ((vram_mb as f64 / 1024.0) * 10.0).round() / 10.0;
            let (drives, recommended_storage_dir, storage_free_gb, recommended_storage_media) =
                discover_storage_drives();
            let (tier, rec_model, rec_reason) = recommend_model_for_specs(vram_mb, total_ram_gb);
            let catalog = build_catalog(rec_model);
            let alternative_models = build_alternative_models(vram_mb, total_ram_gb);

            HardwareProfile {
                cpu_name,
                cpu_threads,
                total_ram_gb,
                avail_ram_gb,
                gpu_name,
                vram_mb,
                vram_gb,
                gpu_vendor,
                recommended_storage_dir,
                recommended_storage_media,
                storage_free_gb,
                drives,
                tier: tier.to_string(),
                recommended_model: rec_model.to_string(),
                recommended_reason: rec_reason.to_string(),
                catalog,
                alternative_models,
            }
        })
        .clone()
}

pub fn read_live_system_specs() -> serde_json::Value {
    let profile = detect_hardware_profile();
    let telemetry = crate::proactive::read_system_telemetry();
    let mut mem = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        dwMemoryLoad: 0,
        ullTotalPhys: 0,
        ullAvailPhys: 0,
        ullTotalPageFile: 0,
        ullAvailPageFile: 0,
        ullTotalVirtual: 0,
        ullAvailVirtual: 0,
        ullAvailExtendedVirtual: 0,
    };
    let (ram_total_gb, ram_avail_gb, ram_used_gb, ram_used_pct) =
        if unsafe { GlobalMemoryStatusEx(&mut mem) } != 0 && mem.ullTotalPhys > 0 {
            let gb = 1_073_741_824.0_f64;
            let total = (mem.ullTotalPhys as f64 / gb * 10.0).round() / 10.0;
            let avail = (mem.ullAvailPhys as f64 / gb * 10.0).round() / 10.0;
            let used = (total - avail).max(0.0);
            let used_r = (used * 10.0).round() / 10.0;
            let pct = crate::proactive::compute_ram_usage_pct(mem.ullTotalPhys, mem.ullAvailPhys);
            (total, avail, used_r, pct)
        } else {
            let total = profile.total_ram_gb;
            let avail = profile.avail_ram_gb;
            let used = ((total - avail).max(0.0) * 10.0).round() / 10.0;
            let pct = if total > 0.0 {
                ((used / total) * 100.0).round().clamp(0.0, 100.0) as u32
            } else {
                0
            };
            (total, avail, used, pct)
        };

    let drives: Vec<serde_json::Value> = profile
        .drives
        .iter()
        .map(|d| {
            let root = format!("{}:\\", d.letter);
            let (free_gb, total_gb) = disk_space_gb(&root).unwrap_or((d.free_gb, d.total_gb));
            let used_gb = ((total_gb - free_gb).max(0.0) * 10.0).round() / 10.0;
            let used_pct = if total_gb > 0.0 {
                ((used_gb / total_gb) * 100.0).round().clamp(0.0, 100.0) as u32
            } else {
                0
            };
            serde_json::json!({
                "drive": format!("{}:", d.letter),
                "mediaType": d.media_type,
                "totalGb": total_gb,
                "usedGb": used_gb,
                "freeGb": free_gb,
                "usedPct": used_pct,
            })
        })
        .collect();

    serde_json::json!({
        "cpu": {
            "name": profile.cpu_name,
            "threads": profile.cpu_threads,
            "usagePct": telemetry.cpu_percent,
        },
        "gpu": {
            "name": profile.gpu_name,
            "vramGb": profile.vram_gb,
            "vendor": profile.gpu_vendor,
        },
        "ram": {
            "totalGb": ram_total_gb,
            "usedGb": ram_used_gb,
            "availGb": ram_avail_gb,
            "usedPct": ram_used_pct,
        },
        "drives": drives,
        "battery": if telemetry.has_battery {
            serde_json::json!({
                "percent": telemetry.battery_percent,
                "isCharging": telemetry.is_charging,
            })
        } else {
            serde_json::Value::Null
        },
        "tier": profile.tier,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_recommendation_tiers_work() {
        assert_eq!(recommend_model_for_specs(12_227, 16.0).1, "pebble-pro");
        assert_eq!(recommend_model_for_specs(6_144, 16.0).1, "pebble-pro");
        assert_eq!(recommend_model_for_specs(4_096, 16.0).1, "pebble-lite");
        assert_eq!(recommend_model_for_specs(0, 32.0).1, "pebble-pro");
        assert_eq!(recommend_model_for_specs(0, 12.0).1, "pebble-lite");
        assert_eq!(recommend_model_for_specs(0, 6.0).1, "pebble-mini");
    }

    #[test]
    fn live_hardware_detection_succeeds() {
        let hw = detect_hardware_profile();
        assert!(hw.total_ram_gb >= 4.0);
        assert!(hw.cpu_threads >= 2);
        assert!(!hw.recommended_model.is_empty());
        assert!(!hw.recommended_storage_dir.is_empty());
        assert!(!hw.recommended_storage_media.is_empty());
        assert!(!hw.drives.is_empty());
        assert_eq!(hw.drives.iter().filter(|d| d.recommended).count(), 1);
        assert!(hw.catalog.iter().any(|c| c.recommended));
        assert!(!hw.alternative_models.is_empty());
        assert!(hw.alternative_models.iter().any(|c| c.recommended));
    }

    #[test]
    fn live_system_specs_has_consistent_ram_and_drives() {
        let specs = read_live_system_specs();
        let total = specs["ram"]["totalGb"].as_f64().unwrap();
        let avail = specs["ram"]["availGb"].as_f64().unwrap();
        let used = specs["ram"]["usedGb"].as_f64().unwrap();
        let pct = specs["ram"]["usedPct"].as_u64().unwrap();
        assert!(total > 0.0);
        assert!((used - (total - avail)).abs() <= 0.2);
        assert!(pct <= 100);
        assert!(!specs["cpu"]["name"].as_str().unwrap_or("").is_empty());
        assert!(!specs["drives"].as_array().unwrap().is_empty());
    }
}
