import type { ChatMessage, ToolSchema } from '../../shared/types';

export const POKAT_TOOLS: ToolSchema[] = [
  {
    name: 'open_app',
    description:
      'Windows 앱이나 URL을 실행합니다. 크롬, 브레이브, 엣지 등 특정 브라우저로 웹사이트를 열 때는 target에 브라우저(chrome, brave, msedge), args에 URL을 함께 전달하세요.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: '앱 이름(chrome, brave, msedge, 메모장 등), 경로 또는 URL' },
        args: {
          type: 'string',
          description: '선택 실행 인자 또는 해당 브라우저로 바로 열 URL (예: target="chrome", args="https://www.youtube.com")',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'run_terminal',
    description:
      'Windows PowerShell(systeminfo, nvidia-smi, tasklist, Stop-Process 등 일반 Windows CLI 포함) 명령을 실행하고 stdout/stderr를 반환합니다.',
    group: 'terminal',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '실행할 PowerShell/CLI 명령' },
        cwd: { type: 'string', description: '작업 폴더 (생략 시 워크스페이스)' },
        timeoutSec: { type: 'number', description: '제한 시간(초), 기본 60' },
      },
      required: ['command'],
    },
  },
  {
    name: 'list_files',
    description: '폴더의 파일 및 하위 폴더 목록을 조회합니다.',
    group: 'files',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        dirPath: { type: 'string', description: '폴더 경로 (생략 시 워크스페이스)' },
      },
    },
  },
  {
    name: 'read_file',
    description: '텍스트 파일 내용을 읽습니다.',
    group: 'files',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '파일 절대 경로' },
        startLine: { type: 'number', description: '시작 줄(1부터)' },
        endLine: { type: 'number', description: '끝 줄' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'write_file',
    description: '파일을 생성하거나 덮어씁니다 (자동 diff).',
    group: 'files',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '저장할 절대 경로' },
        content: { type: 'string', description: '전체 텍스트 내용' },
      },
      required: ['filePath', 'content'],
    },
  },
  {
    name: 'search_files',
    description: '파일명이나 내용을 검색합니다.',
    group: 'files',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '검색 키워드' },
        rootDir: { type: 'string', description: '시작 폴더 (생략 시 워크스페이스)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'capture_screen',
    description: '현재 화면을 캡처합니다. 마우스 조작 전 호출하세요 (좌표 0~1000 정규화).',
    group: 'computer',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_windows',
    description: '열려 있는 Windows 창 목록을 조회합니다.',
    group: 'computer',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'focus_window',
    description: '제목에 지정 문자열이 포함된 창을 앞으로 가져옵니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        titleContains: { type: 'string', description: '창 제목 키워드 (예: 메모장, Chrome)' },
      },
      required: ['titleContains'],
    },
  },
  {
    name: 'close_window',
    description: '제목에 특정 텍스트가 포함된 Windows 창을 정상적으로 닫습니다 (예: Brave, Chrome, 메모장).',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        titleContains: { type: 'string', description: '닫을 창 제목 키워드' },
      },
      required: ['titleContains'],
    },
  },
  {
    name: 'mouse_move',
    description: '마우스 커서를 0~1000 정규화 좌표로 이동합니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X (0~1000)' },
        y: { type: 'number', description: 'Y (0~1000)' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'mouse_click',
    description: '0~1000 정규화 좌표를 클릭합니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X (0~1000)' },
        y: { type: 'number', description: 'Y (0~1000)' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: '버튼 (기본 left)' },
        doubleClick: { type: 'boolean', description: '더블클릭 여부' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'mouse_drag',
    description: '0~1000 좌표에서 다른 좌표로 드래그합니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        fromX: { type: 'number' },
        fromY: { type: 'number' },
        toX: { type: 'number' },
        toY: { type: 'number' },
      },
      required: ['fromX', 'fromY', 'toX', 'toY'],
    },
  },
  {
    name: 'mouse_scroll',
    description: '마우스 휠 스크롤 (양수 위, 음수 아래).',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        deltaY: { type: 'number', description: '칸 수 (예: -5, 5)' },
        x: { type: 'number', description: '선택 X (0~1000)' },
        y: { type: 'number', description: '선택 Y (0~1000)' },
      },
      required: ['deltaY'],
    },
  },
  {
    name: 'keyboard_type',
    description: '포커스된 창에 유니코드 텍스트를 입력합니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '입력 텍스트' },
        pressEnter: { type: 'boolean', description: 'Enter 입력 여부' },
      },
      required: ['text'],
    },
  },
  {
    name: 'keyboard_hotkey',
    description: '단축키 입력 (예: ["ctrl", "s"], ["alt", "tab"]).',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        keys: { type: 'array', items: { type: 'string' }, description: '키 배열' },
      },
      required: ['keys'],
    },
  },
  {
    name: 'wait_ms',
    description: '앱 로딩을 기다립니다 (100~5000ms).',
    group: 'computer',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        ms: { type: 'number', description: '대기 시간(ms)' },
      },
      required: ['ms'],
    },
  },
  {
    name: 'batch_actions',
    description:
      '여러 GUI 동작(클릭, 타이핑, 단축키, 스크롤, 드래그, 대기, 앱 실행, 창 제어)을 한 번에 초고속 연속 실행하고 마지막에 화면을 캡처합니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          description: '순서대로 실행할 동작 배열',
          items: {
            type: 'object',
            properties: {
              type: {
                type: 'string',
                enum: [
                  'click',
                  'double_click',
                  'right_click',
                  'move',
                  'drag',
                  'scroll',
                  'type',
                  'hotkey',
                  'wait',
                  'open_app',
                  'focus_window',
                  'close_window',
                ],
              },
              x: { type: 'number' },
              y: { type: 'number' },
              fromX: { type: 'number' },
              fromY: { type: 'number' },
              toX: { type: 'number' },
              toY: { type: 'number' },
              deltaY: { type: 'number' },
              text: { type: 'string' },
              pressEnter: { type: 'boolean' },
              keys: { type: 'array', items: { type: 'string' } },
              ms: { type: 'number' },
              target: { type: 'string' },
              args: { type: 'string' },
              titleContains: { type: 'string' },
            },
            required: ['type'],
          },
        },
        captureAfter: {
          type: 'boolean',
          description: '종료 후 화면 자동 캡처 여부 (기본 true)',
        },
      },
      required: ['actions'],
    },
  },
  {
    name: 'inspect_ui',
    description:
      'Windows UI Automation으로 활성 창(또는 지정 창) 안의 버튼, 링크, 입력창, 탭과 정확한 0~1000 중심 좌표(x, y), 광고 여부(isAd)를 직접 읽습니다. 브라우저/앱 클릭 전 추측하지 말고 먼저 호출하세요.',
    group: 'computer',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string', description: '대상 창 제목 키워드 (생략 시 현재 활성 창)' },
        filter: { type: 'string', description: '이름, 컨트롤 타입 필터 키워드 (예: 검색, 재생, Button)' },
        maxItems: { type: 'number', description: '최대 반환 개수 (기본 50, 최대 100)' },
      },
    },
  },
  {
    name: 'clipboard_read',
    description: '현재 Windows 클립보드 텍스트를 읽습니다.',
    group: 'computer',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'clipboard_write',
    description: '텍스트를 Windows 클립보드에 복사합니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '복사할 텍스트' },
      },
      required: ['text'],
    },
  },
  {
    name: 'save_memory',
    description:
      '사용자의 선호도, PC 환경 정보, 작업 습관, 교정 요청("앞으로 ~해줘", "내 ~는 ~야")을 장기 기억에 저장해 다음 대화에서도 기억합니다.',
    group: 'memory',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['preference', 'fact', 'skill', 'correction'],
          description: 'preference(선호), fact(환경/사실), skill(작업 방식), correction(교정)',
        },
        content: { type: 'string', description: '간결하게 정리한 기억 내용' },
        tags: { type: 'array', items: { type: 'string' }, description: '검색용 키워드 태그' },
      },
      required: ['category', 'content'],
    },
  },
  {
    name: 'search_memory',
    description: '저장된 장기 기억을 검색하거나 전체 목록을 확인합니다.',
    group: 'memory',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '검색 키워드 (생략 시 전체)' },
      },
    },
  },
  {
    name: 'delete_memory',
    description: '저장된 장기 기억 중 지정 항목을 삭제합니다.',
    group: 'memory',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        idOrQuery: { type: 'string', description: '삭제할 기억의 ID 또는 포함 키워드' },
      },
      required: ['idOrQuery'],
    },
  },
  {
    name: 'web_search',
    description: '웹을 실시간 검색해 제목, URL, 요약 스니펫을 반환합니다 (최신 뉴스, 날씨, 문서, 가격 확인 시 브라우저를 열지 말고 먼저 사용하세요).',
    group: 'web',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '검색할 키워드' },
        maxResults: { type: 'number', description: '최대 결과 수 (기본 5, 최대 10)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_fetch',
    description: '지정한 HTTP/HTTPS 웹 페이지의 본문 텍스트를 깔끔하게 추출해 읽습니다.',
    group: 'web',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '읽을 웹 페이지 URL (http/https)' },
        maxChars: { type: 'number', description: '최대 글자 수 (기본 6000)' },
      },
      required: ['url'],
    },
  },
  {
    name: 'system_control',
    description: 'Windows 볼륨, 미디어 재생, 화면 잠금을 즉시 제어합니다.',
    group: 'system',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'volume_up',
            'volume_down',
            'volume_mute',
            'media_play_pause',
            'media_next',
            'media_prev',
            'lock_screen',
          ],
          description: '실행할 시스템 제어 동작',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'send_notification',
    description: 'Windows 바탕화면 알림을 띄웁니다 (타이머/완료 보고/리마인더용).',
    group: 'system',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '알림 제목' },
        message: { type: 'string', description: '알림 본문' },
      },
      required: ['title', 'message'],
    },
  },
];

export function filterTools(opts: {
  enableTerminal: boolean;
  enableComputerUse: boolean;
  enableWebSearch?: boolean;
}): ToolSchema[] {
  return POKAT_TOOLS.filter((t) => {
    if (t.group === 'memory') return true;
    if (t.group === 'web') return opts.enableWebSearch !== false;
    if (t.group === 'system') return opts.enableComputerUse || opts.enableTerminal;
    if (t.group === 'terminal' || t.group === 'files') return opts.enableTerminal;
    if (t.group === 'computer') return opts.enableComputerUse;
    return true;
  });
}

const ACTION_TRIGGER_RE =
  /켜|열어|열고|띄워|실행|닫아|꺼줘|종료|크롬|chrome|브레이브|brave|엣지|edge|파이어폭스|firefox|유튜브|youtube|네이버|구글|노션|디스코드|메모장|계산기|탐색기|카톡|카카오톡|스팀|vscode|브라우저|프로그램|앱|창|https?:\/\/|\.com|\.kr|\.net|사이트|링크|들어가|접속|틀어|재생|터미널|파워셸|powershell|명령|cmd|파일|폴더|디렉토리|경로|읽어|써줘|작성|만들어|생성|삭제|지워|수정|편집|바탕화면|다운로드|드라이브|사양|스펙|cpu|gpu|vram|ram|디스크|용량|프로세스|포트|\bip\b|네트워크|설치|winget|git|npm|cargo|python|[a-z]:\\|화면|캡처|스크린샷|클릭|눌러|드래그|스크롤|타이핑|단축키|복사|붙여넣|클립보드|마우스|키보드|버튼|썸네일|영상|볼륨|소리|음량|음소거|뮤트|잠금|잠궈|일시정지|다음 곡|이전 곡|알림|날씨|뉴스|주가|환율|실시간|최신|오늘|지금|가격|시세|검색|찾아|웹|기억해|기억하|잊어|앞으로|선호|취향|기억 목록|기억 삭제|저장해|\b(open|launch|run|click|search|find|read|write|file|folder|volume|mute|lock|remember|forget|weather|news|screenshot|capture|terminal|command|kill|close|browse|play|install|delete|check)\b/i;

export function needsToolsForTurn(messages: ChatMessage[]): boolean {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return false;
  const lastUser = messages[lastUserIdx];
  if (lastUser.imageBase64) return true;

  const start = Math.max(0, lastUserIdx - 4);
  for (let i = start; i < lastUserIdx; i++) {
    const m = messages[i];
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) return true;
    if (m.toolResults && m.toolResults.length > 0) return true;
  }

  const text = lastUser.content.trim().toLowerCase();
  if (!text) return false;
  return ACTION_TRIGGER_RE.test(text);
}

export function getToolSchema(name: string): ToolSchema | undefined {
  return POKAT_TOOLS.find((t) => t.name === name);
}
