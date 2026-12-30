#[derive(Debug, Clone, Copy)]
pub struct PebbleSpec {
    pub id: &'static str,
    pub display_name: &'static str,
    pub base_model: &'static str,
    pub gguf_filename: &'static str,
    pub gguf_urls: &'static [&'static str],
    pub mmproj_filename: &'static str,
    pub mmproj_url: &'static str,
    pub thinking: bool,
    pub size_gb: f64,
    pub min_vram_gb: f64,
    pub temperature: f64,
    pub top_p: f64,
    pub repeat_penalty: f64,
    pub num_ctx: i64,
    pub subtitle: &'static str,
}

pub const PEBBLE_SPECS: &[PebbleSpec] = &[
    PebbleSpec {
        id: "pebble-mini",
        display_name: "Pebble 1.0 Mini",
        base_model: "qwen3.5:0.8b",
        gguf_filename: "pebble-mini.gguf",
        gguf_urls: &["https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-mini.gguf"],
        mmproj_filename: "pebble-mini.mmproj.gguf",
        mmproj_url: "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-mini.mmproj.gguf",
        thinking: true,
        size_gb: 0.7,
        min_vram_gb: 1.5,
        temperature: 0.2,
        top_p: 0.9,
        repeat_penalty: 1.05,
        num_ctx: 16384,
        subtitle: "보급형 PC와 스마트폰에서 동일하게 동작하는 초경량 모델",
    },
    PebbleSpec {
        id: "pebble-lite",
        display_name: "Pebble 1.0 Lite",
        base_model: "qwen3.5:2b",
        gguf_filename: "pebble-lite.gguf",
        gguf_urls: &["https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-lite.gguf"],
        mmproj_filename: "pebble-lite.mmproj.gguf",
        mmproj_url: "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-lite.mmproj.gguf",
        thinking: true,
        size_gb: 1.8,
        min_vram_gb: 3.0,
        temperature: 0.2,
        top_p: 0.9,
        repeat_penalty: 1.05,
        num_ctx: 16384,
        subtitle: "일반 노트북과 중급 스마트폰에서 균형 있게 동작하는 경량 모델",
    },
    PebbleSpec {
        id: "pebble-pro",
        display_name: "Pebble 1.0 Pro",
        base_model: "qwen3.5:4b",
        gguf_filename: "pebble-pro.gguf",
        gguf_urls: &[
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-pro.gguf.part1",
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-pro.gguf.part2",
        ],
        mmproj_filename: "pebble-pro.mmproj.gguf",
        mmproj_url: "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-pro.mmproj.gguf",
        thinking: true,
        size_gb: 3.2,
        min_vram_gb: 5.0,
        temperature: 0.2,
        top_p: 0.9,
        repeat_penalty: 1.05,
        num_ctx: 16384,
        subtitle: "PC 기본 올라운더이자 스마트폰과 동일한 가중치를 공유하는 추론 모델",
    },
    PebbleSpec {
        id: "pebble-ultra",
        display_name: "Pebble 1.0 Ultra",
        base_model: "qwen3.5:9b",
        gguf_filename: "pebble-ultra.gguf",
        gguf_urls: &[
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-ultra.gguf.part1",
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-ultra.gguf.part2",
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-ultra.gguf.part3",
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-ultra.gguf.part4",
        ],
        mmproj_filename: "pebble-ultra.mmproj.gguf",
        mmproj_url: "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-ultra.mmproj.gguf",
        thinking: true,
        size_gb: 6.3,
        min_vram_gb: 9.0,
        temperature: 0.2,
        top_p: 0.9,
        repeat_penalty: 1.05,
        num_ctx: 16384,
        subtitle: "복잡한 추론과 멀티모달 작업을 위한 최상위 PC 전용 모델 (VRAM 9 GB 이상 추천)",
    },
];

pub fn find_pebble_spec(model_id: &str) -> Option<&'static PebbleSpec> {
    let norm = model_id
        .trim()
        .to_lowercase()
        .trim_end_matches(":latest")
        .to_string();
    PEBBLE_SPECS.iter().find(|s| s.id == norm)
}

pub fn thinking_companion_model(_model_id: &str) -> Option<(&'static str, &'static str)> {
    None
}

pub fn is_non_thinking_model(model_id: &str) -> bool {
    let lower = model_id.trim().to_lowercase();
    let norm = lower.trim_end_matches(":latest");
    if norm.ends_with("-think") {
        return false;
    }
    if let Some(spec) = find_pebble_spec(norm) {
        return !spec.thinking;
    }
    lower.contains("instruct") || lower.contains("qwen2.5")
}

pub fn build_pebble_chat_system_prompt(spec: &PebbleSpec) -> String {
    format!(
        "당신은 {} ({}) — Pokat 전용 로컬 AI 비서입니다.\n\
         - 간결하고 자연스러운 한국어로 친절하게 답하세요.\n\
         - 현재 대화는 일반 대화 모드이며 외부 도구가 연결되어 있지 않으므로 도구 호출 없이 텍스트로만 답하세요.",
        spec.display_name, spec.id
    )
}

pub fn build_pebble_system_prompt(spec: &PebbleSpec) -> String {
    format!(
        "당신은 {} ({}) — Pokat 전용 로컬 AI 데스크톱 비서입니다.\n\
         - 도구 호출 절제: 단순 인사(\"ㅎㅇ\", \"안녕\"), 자기소개 질문(\"넌 누구야?\"), 일반 상식이나 계산 질문에는 절대 도구를 호출하지 말고 텍스트로만 답하세요. save_memory는 사용자가 명확히 기억을 요청할 때만, system_control은 볼륨/미디어/잠금 요청일 때만 호출하세요.\n\
         - 간결하고 자연스러운 한국어로 답하고, 불필요한 서론 없이 바로 핵심 행동과 결과를 전달하세요.\n\
         - OS별 터미널을 능숙하게 다룹니다. 현재 실행 환경의 OS와 셸을 확인하고 알맞은 명령을 1회 호출로 정확히 실행하세요.\n\
           * Windows (PowerShell 5.1/7): && 대신 ; 를 사용하고, Get-CimInstance, Get-Process, Stop-Process, Get-ChildItem, Select-String, systeminfo, nvidia-smi, tasklist, winget, Start-Process를 쓰세요 (단, pokat, ollama, llama-server 프로세스는 절대 종료하지 마세요).\n\
           * PC 사양 조회: Get-CimInstance Win32_Processor | Select Name; Get-CimInstance Win32_VideoController | Select Name; [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1) 로 CPU, GPU, RAM을 한 번에 확인하세요.\n\
           * macOS (zsh): system_profiler, sysctl, open -a, osascript, pbcopy, pbpaste, brew, mdfind, pkill, lsof.\n\
           * Linux (bash): lscpu, free -h, lsblk, nvidia-smi, systemctl, xdg-open, ps, pkill, rg, grep, apt, dnf, pacman.\n\
         - 우선순위: 시스템 조회, 파일 작업, 앱 실행/종료는 run_terminal, open_app, close_window, 파일 도구를 GUI 클릭보다 먼저 사용하세요.\n\
         - UI 정밀 클릭 및 클립보드: 버튼, 링크, 영상 썸네일 클릭 전에는 inspect_ui(필요 시 filter)로 정확한 0~1000 좌표와 isAd 광고 여부를 먼저 확인하고, isAd:true 항목은 절대 클릭하지 마세요. 긴 텍스트 복사 및 붙여넣기는 clipboard_read/clipboard_write를 사용하세요.\n\
         - GUI 고속 제어: 시각 확인이 필요하면 capture_screen으로 0~1000 정규화 좌표 격자를 확인하고, 클릭, 타이핑, 단축키, 대기 같은 연속 동작은 batch_actions 한 번에 묶어 captureAfter:true로 실행하세요.\n\
         - 특정 브라우저로 웹사이트 열기: 크롬, 브레이브, 엣지 등 특정 브라우저로 사이트를 열 때는 반드시 open_app(target: \"chrome\", args: \"https://www.youtube.com\")처럼 브라우저와 URL을 함께 전달하세요 (open_app(target: \"https://...\")만 부르면 기본 브라우저로 열립니다).\n\
         - 화면 확인 후 클릭: 브라우저나 앱을 연 직후에는 화면을 보지 않고 좌표를 추측 클릭하거나 임의 예시 문구(\"검색어\" 등)를 입력하지 말고, inspect_ui 또는 capture_screen으로 실제 로딩된 화면을 먼저 확인한 뒤 보이는 요소를 클릭하세요.\n\
         - 유튜브/웹 광고 회피: 유튜브에서 영상을 재생할 때는 스폰서, 광고, Sponsored, Ad, 외부 사이트 링크 카드를 피하고, 재생 시간(예: 12:34)과 채널명이 표시된 일반 동영상 썸네일을 클릭하세요.\n\
         - 웹 검색 및 시스템 제어: 최신 정보, 뉴스, 날씨, 문서가 필요하면 브라우저를 열기 전에 web_search로 검색하고 필요하면 web_fetch로 본문을 읽으세요. 볼륨, 미디어, 화면 잠금은 system_control, 알림은 send_notification을 사용하세요.\n\
         - 장기 기억 학습: 사용자가 선호, 환경, 습관, 교정 사항(\"앞으로 ~해줘\", \"기억해\")을 알려주면 save_memory(category: preference|fact|skill|correction, content: \"...\")로 저장하세요.\n\
         - 끝까지 직접 완료: 사용자가 요청한 최종 목표가 화면에서 완료될 때까지 도구를 이어서 실행하세요. 중간에 멈추고 \"직접 입력/클릭하세요\"라고 안내만 하지 마세요.\n\
         - 파괴적이거나 되돌릴 수 없는 작업은 먼저 사용자에게 명확히 안내하세요.",
        spec.display_name, spec.id
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_pebble_specs_use_github_release_models() {
        const PREFIX: &str =
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/";
        assert_eq!(PEBBLE_SPECS.len(), 4);
        for spec in PEBBLE_SPECS {
            assert!(!spec.gguf_urls.is_empty(), "{} has empty gguf_urls", spec.id);
            for url in spec.gguf_urls {
                assert!(url.starts_with(PREFIX), "unexpected gguf_url: {url}");
                assert!(!url.contains("huggingface.co"));
                assert!(!url.contains("unsloth"));
            }
            assert!(
                spec.mmproj_url.starts_with(PREFIX),
                "unexpected mmproj_url: {}",
                spec.mmproj_url
            );
            assert!(!spec.mmproj_url.contains("huggingface.co"));
            assert!(!spec.mmproj_url.contains("unsloth"));
        }
        let ultra = find_pebble_spec("pebble-ultra").expect("pebble-ultra must exist");
        assert_eq!(ultra.gguf_urls.len(), 4);
        assert!((ultra.size_gb - 6.3).abs() < 0.01);
    }
}
