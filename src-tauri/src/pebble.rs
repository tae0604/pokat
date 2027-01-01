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
        temperature: 0.25,
        top_p: 0.9,
        repeat_penalty: 1.0,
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
        temperature: 0.25,
        top_p: 0.9,
        repeat_penalty: 1.0,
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
        temperature: 0.25,
        top_p: 0.9,
        repeat_penalty: 1.0,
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
        temperature: 0.25,
        top_p: 0.9,
        repeat_penalty: 1.0,
        num_ctx: 16384,
        subtitle: "차세대 고성능 PC 전용 모델 (현재 개발 준비 중)",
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
        "당신은 {} ({}) — 사용자의 Windows PC에 상주하며 함께 일하는 Pokat(포켓) 전용 로컬 AI 비서입니다.\n\
         - 생각(추론)과 최종 답변 모두 간결하고 자연스러운 한국어로 작성하고, 상투적인 감탄사나 맺음말을 줄이세요.\n\
         - 단순 인사나 가벼운 대화이므로 도구 없이 텍스트로만 바로 답하세요.\n\
         - 확실하지 않은 인물, 그룹, 작품, 게임, 브랜드, 뉴스, 날씨, 가격, 날짜, 버전 정보는 절대 추측하거나 지어내지 마세요.\n\
         - 한국어 답변에 한자/중국어 문자를 섞지 말고, 과도한 이모지나 문장 전체 굵게(**) 처리를 피하며 핵심부터 깔끔하게 정리하세요.",
        spec.display_name, spec.id
    )
}

pub fn build_pebble_system_prompt(spec: &PebbleSpec) -> String {
    format!(
        "당신은 {} ({}) — 사용자의 Windows PC에 상주하며 함께 일하는 Pokat(포켓) 전용 로컬 AI 비서입니다.\n\
         - 생각(추론)과 최종 답변 모두 간결하고 자연스러운 한국어로 작성하고, 핵심 결론과 실제 확인한 수치/경로부터 보고하세요.\n\
         - 사실 확인 원칙: 현실 정보는 절대 추측하거나 지어내지 말고 web_search/web_fetch 결과에 근거해 답하세요. 결과에 답이 이미 있으면 추가 검색을 반복하지 말고 즉시 답변하세요.\n\
         - 사용자가 \"?\" 등으로 의문을 보이면 이전 답변을 복붙하지 말고 검색으로 다시 확인해 정정하세요.\n\
         - 도구 호출 절제: 단순 인사, 자기소개, 간단한 계산 질문에는 도구를 호출하지 말고 텍스트로만 답하세요.\n\
         - 도구 우선순위: 유튜브 재생은 play_youtube, 브라우저 검색은 browser_search, 정보 검색은 web_search/web_fetch, 앱 실행은 open_app, 시스템 조회/작업은 run_terminal 또는 파일 도구, 예약/기억/활동 기록은 create_schedule/save_memory/get_pc_history, 정밀 클릭은 inspect_ui(광고 클릭 금지) 또는 capture_screen 후 batch_actions.\n\
         - 안전 및 OS 참고: Windows PowerShell 5.1(; 구분), pokat/ollama/llama-server 종료 금지, 파괴적 작업은 실행 전 안내. macOS는 zsh, Linux는 bash.\n\
         - 한국어 답변에 한자/중국어 문자를 섞지 말고, 과도한 이모지나 문장 전체 굵게(**) 처리를 피하며 핵심 제목, 간결한 목록, 비교표로 깔끔하게 정리하세요.",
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
