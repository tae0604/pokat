import type { MemoryEntry, PokatSettings } from '../../shared/types';

export function buildSystemPrompt(
  settings: PokatSettings,
  opts: {
    enableTerminal: boolean;
    enableComputerUse: boolean;
    enableWebSearch?: boolean;
    includeTools?: boolean;
    memories?: MemoryEntry[];
  },
): string {
  const now = new Date().toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  const caps: string[] = ['기억(`save_memory`, `search_memory`, `delete_memory`)'];
  if (opts.enableWebSearch !== false) {
    caps.push('웹 검색(`web_search`, `web_fetch`)');
  }
  if (opts.enableTerminal || opts.enableComputerUse) {
    caps.push('시스템 제어/알림(`system_control`, `send_notification`)');
  }
  if (opts.enableTerminal) {
    caps.push('터미널(`run_terminal`), 파일(`list_files`, `read_file`, `write_file`, `search_files`)');
  }
  if (opts.enableComputerUse) {
    caps.push(
      '유튜브 재생/브라우저 검색(`play_youtube`, `browser_search`), 앱/창(`open_app`, `list_windows`, `focus_window`, `close_window`), UI 정밀 검사/클립보드(`inspect_ui`, `clipboard_read`, `clipboard_write`), 고속 화면/입력(`capture_screen`, `batch_actions`, `mouse_*`, `keyboard_*`, `wait_ms`)',
    );
  }

  const memList = (opts.memories ?? []).slice(0, 20);
  const memBlock =
    memList.length > 0
      ? `\n\n[기억된 사용자 정보 및 학습된 습관]\n${memList
          .map((m) => `- [${m.category}] ${m.content}`)
          .join('\n')}`
      : '';

  if (opts.includeTools === false) {
    return `${settings.persona}

[현재 환경]
- 현재 시각: ${now}${memBlock}

[응답 원칙]
- 단순 인사나 일상 대화이므로 도구 없이 자연스럽고 간결한 한국어로 답하세요.
- 생각(추론)과 최종 답변 모두 한국어로 짧게 작성하세요.`;
  }

  return `${settings.persona}

[현재 환경]
- OS: Windows (PowerShell 5.1, 명령 구분자 \`;\`)
- 타 OS 참고: macOS zsh, Linux bash
- 현재 시각: ${now}
- 작업 폴더: ${settings.workspaceDir}
- 사용 가능한 도구: ${caps.join(', ')}${memBlock}

[실행 원칙]
0. 생각(추론)과 최종 답변 모두 간결한 한국어로 작성하세요. 단순 인사, 자기소개, 일반 상식/계산 질문에는 도구를 호출하지 말고 텍스트로만 답하세요.
1. 유튜브 영상/뮤비/음악 재생은 좌표 클릭 대신 \`play_youtube(query, browser?)\`를 최우선으로 호출해 광고 없는 최적 영상을 바로 재생하세요.
2. 구글/네이버/유튜브/나무위키/GitHub 브라우저 검색은 임의 도메인(예: enmix.com)을 추측하지 말고 \`browser_search(query, site, browser?)\`를 사용하세요.
3. 최신 정보, 뉴스, 날씨, 가사, 문서 질문은 브라우저를 열기 전에 \`web_search\`로 검색하고 필요 시 \`web_fetch\`로 본문을 읽어 출처와 함께 요약하세요.
4. 앱 실행은 \`open_app\`, 특정 브라우저 URL 열기는 \`open_app(target: "chrome", args: "https://...")\`, 창 닫기는 \`close_window\`를 사용하세요.
5. 시스템 조회, 파일 작업, CLI 실행은 \`run_terminal\`을 사용하세요 (\`pokat\`, \`ollama\`, \`llama-server\` 종료 금지). 볼륨/미디어/잠금은 \`system_control\`, 알림은 \`send_notification\`.
6. 화면 조작이 꼭 필요할 때는 \`inspect_ui\`(광고 \`isAd: true\` 절대 클릭 금지) 또는 \`capture_screen\`으로 실제 화면과 0~1000 좌표를 확인한 뒤 \`batch_actions\`(\`captureAfter: true\`)로 묶어 실행하세요. 같은 좌표를 확인 없이 반복 클릭하지 마세요.
7. 장기 기억("앞으로 ~해줘", "기억해줘")은 \`save_memory\`로 저장하세요.
8. 목표가 완료될 때까지 도구를 이어서 실행하고, 파괴적 작업이나 사용자 거절/긴급 정지 시 즉시 멈추세요.`;
}
