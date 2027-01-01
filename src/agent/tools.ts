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
    name: 'play_youtube',
    description:
      '유튜브에서 영상, 뮤비, 노래를 광고 없이 직접 찾아 최적 영상을 바로 브라우저에서 재생합니다. 유튜브 영상/뮤비/음악 재생 요청 시 마우스 클릭 대신 최우선으로 사용하세요.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '검색할 영상/노래/뮤비 제목 (예: 엔믹스 Heavy Serenade 뮤비)' },
        browser: { type: 'string', description: '선택 브라우저 (chrome, brave, msedge, firefox)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'browser_search',
    description:
      '임의 도메인을 추측하지 말고 구글, 네이버, 유튜브, 유튜브 뮤직, 나무위키, GitHub 검색 결과 페이지를 브라우저에서 바로 엽니다.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '검색어' },
        site: {
          type: 'string',
          enum: ['google', 'naver', 'youtube', 'youtube_music', 'namuwiki', 'github'],
          description: '검색할 사이트 (기본 google)',
        },
        browser: { type: 'string', description: '선택 브라우저 (chrome, brave, msedge, firefox)' },
      },
      required: ['query'],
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
    name: 'act_on_control',
    description: 'inspect_ui에서 확인한 정확한 창 제목, 이름, 종류로 버튼을 누르거나 탭/목록 선택, 체크 상태를 변경합니다. 좌표 불필요. invoked면 결과를 별도로 확인하세요.',
    group: 'computer',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string' }, label: { type: 'string' },
        kind: { type: 'string', enum: ['Button','Hyperlink','MenuItem','TabItem','RadioButton','ListItem','CheckBox'] },
        checked: { type: 'boolean', description: 'CheckBox에만 필수' },
      },
      required: ['windowTitle','label','kind'],
    },
  },
  {
    name: 'wait_for_window',
    description: '앱 실행 후 제목에 검색어가 포함된 창이 하나 나타날 때까지 최대 10초 기다리고 정확한 제목을 확인합니다.',
    group: 'computer', mutating: false,
    parameters: {type:'object',properties:{titleContains:{type:'string'}},required:['titleContains']},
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
      '사용자의 선호도, 변하지 않는 PC 환경 정보(예: GPU 모델명, 작업 폴더), 작업 습관, 교정 요청("앞으로 ~해줘")을 장기 기억에 저장합니다. 디스크 여유 공간, RAM/CPU 사용률, 배터리, 날씨 같은 실시간 변동 수치는 절대 저장하지 마세요.',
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
  {
    name: 'create_schedule',
    description:
      '대화에서 요청한 일회성 리마인더(once), 분 단위 반복(interval), 매일 예약(daily), 매주 요일별 예약(weekly)을 Pokat 백그라운드 예약 작업으로 등록합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '예약 또는 리마인더 이름 (예: 스트레칭 알림)' },
        prompt: { type: 'string', description: '도달 시 실행하거나 안내할 작업 내용' },
        kind: {
          type: 'string',
          enum: ['once', 'interval', 'daily', 'weekly'],
          description: 'once(한 번 알림), interval(반복), daily(매일), weekly(매주)',
        },
        inMinutes: { type: 'number', description: 'kind=once일 때 몇 분 뒤에 알릴지 (예: 30)' },
        intervalMinutes: { type: 'number', description: 'kind=interval일 때 반복 간격(분)' },
        dailyTime: { type: 'string', description: 'HH:MM 24시간 형식 (once/daily/weekly)' },
        daysOfWeek: {
          type: 'array',
          items: { type: 'number' },
          description: 'kind=weekly일 때 요일 배열 (0=일, 1=월, 2=화, 3=수, 4=목, 5=금, 6=토)',
        },
        enableTerminal: { type: 'boolean', description: '터미널 도구 허용 여부 (기본 true)' },
        enableComputerUse: { type: 'boolean', description: '화면 제어 허용 여부 (기본 false)' },
      },
      required: ['name', 'prompt', 'kind'],
    },
  },
  {
    name: 'list_schedules',
    description: '등록된 모든 예약 작업 및 리마인더(활성/일시 중지 포함) 목록을 조회합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'toggle_schedule',
    description: '등록된 예약/리마인더를 ID 또는 이름으로 일시 중지(enabled=false)하거나 재개(enabled=true)합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: '예약 ID 또는 이름 키워드' },
        enabled: { type: 'boolean', description: 'true면 재개, false면 일시 중지' },
      },
      required: ['idOrName', 'enabled'],
    },
  },
  {
    name: 'delete_schedule',
    description: '등록된 예약/리마인더를 ID 또는 이름으로 삭제합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: '삭제할 예약 ID 또는 이름 키워드' },
      },
      required: ['idOrName'],
    },
  },
  {
    name: 'get_system_specs',
    description:
      '내 PC의 정확한 CPU 모델명, GPU 모델명과 VRAM, 실시간 RAM 사용률/여유 용량, 모든 드라이브(C:, D: 등)의 실시간 여유 공간과 SSD/HDD 종류를 한 번에 정확히 조회합니다. 사양이나 용량 질문에는 systeminfo 대신 반드시 이 도구를 먼저 사용하세요.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_pc_history',
    description:
      '옵트인으로 저장된 로컬 PC 활동 기록(사용 앱 순위, 최근 창 제목 타임라인)을 조회합니다. "아까 뭐 하고 있었지?", "오늘 어떤 앱 많이 썼어?" 질문에 사용하세요.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        hours: { type: 'number', description: '조회할 최근 시간 범위 (기본 24, 최대 168)' },
        query: { type: 'string', description: '앱 이름 또는 창 제목 필터 키워드' },
      },
    },
  },
  {
    name: 'manage_action_item',
    description:
      '포켓이 지속적으로 추적할 사용자의 할 일(오픈 루프)을 추가(add), 완료(complete), 재오픈(reopen), 삭제(delete), 목록 조회(list)합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['add', 'complete', 'reopen', 'delete', 'list'],
          description: '수행할 동작',
        },
        title: { type: 'string', description: '할 일 제목 (add 시 필수)' },
        detail: { type: 'string', description: '선택 메모' },
        priority: { type: 'string', enum: ['normal', 'high'] },
        dueInMinutes: { type: 'number', description: '지금부터 몇 분 뒤가 기한인지 (선택)' },
        idOrTitle: { type: 'string', description: 'complete/reopen/delete 대상 ID 또는 제목 키워드' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_note',
    description:
      '포켓의 장기 노트(user_note: 사용자 취향/환경, agent_note: 포켓의 작업 조사 메모)를 저장(save), 삭제(delete), 조회(list)합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['save', 'delete', 'list'],
          description: '수행할 동작',
        },
        scope: {
          type: 'string',
          enum: ['user_note', 'agent_note'],
          description: 'user_note(사용자 메모) 또는 agent_note(포켓 작업 노트)',
        },
        title: { type: 'string', description: '노트 제목' },
        content: { type: 'string', description: '노트 본문' },
        idOrTitle: { type: 'string', description: 'delete 대상 ID 또는 키워드' },
      },
      required: ['action'],
    },
  },
  {
    name: 'create_watcher',
    description:
      '백그라운드 조건 감시를 등록합니다. 프로세스 종료 감시(process_exit), 폴더 새 파일 감시(folder_change), 웹 신규 소식 감시(web_change)를 실제 Windows 데몬으로 추적합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['process_exit', 'folder_change', 'web_change'],
          description: 'process_exit(앱/빌드 종료), folder_change(폴더 새 파일), web_change(웹 새 소식)',
        },
        name: { type: 'string', description: '감시 이름 (예: 인코딩 완료 감시)' },
        target: {
          type: 'string',
          description: '프로세스명(ffmpeg.exe), 폴더 절대경로, 또는 웹 검색 키워드',
        },
        prompt: { type: 'string', description: '감지 시 포켓이 실행하거나 알려줄 내용' },
        checkIntervalMinutes: { type: 'number', description: '웹 감시 주기(분, 최소 10)' },
      },
      required: ['kind', 'name', 'target', 'prompt'],
    },
  },
  {
    name: 'list_watchers',
    description: '등록된 모든 조건 감시(프로세스/폴더/웹) 목록과 현재 상태를 조회합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'toggle_watcher',
    description: '조건 감시를 ID 또는 이름으로 일시 중지(enabled=false)하거나 재개(enabled=true)합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: '감시 ID 또는 이름 키워드' },
        enabled: { type: 'boolean' },
      },
      required: ['idOrName', 'enabled'],
    },
  },
  {
    name: 'delete_watcher',
    description: '조건 감시를 ID 또는 이름으로 삭제합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: '감시 ID 또는 이름 키워드' },
      },
      required: ['idOrName'],
    },
  },
  {
    name: 'mail_action',
    description: '연결된 이메일(Gmail/Outlook/네이버/카카오)을 조회, 검색, 읽기, 초안 작성, 발송합니다. send는 사용자 승인 후 실행됩니다.',
    group: 'dot',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'search', 'read', 'draft', 'send'] },
        query: { type: 'string', description: '검색 키워드 (search 시)' },
        unseenOnly: { type: 'boolean', description: '안 읽은 메일만 조회 여부' },
        limit: { type: 'number', description: '조회 개수 (기본 8)' },
        uid: { type: 'string', description: '읽을 메일 UID (read 시)' },
        to: { type: 'string', description: '받는 사람 이메일 (send 시)' },
        subject: { type: 'string', description: '제목 (send 시)' },
        body: { type: 'string', description: '본문 (send 시)' },
        inReplyTo: { type: 'string', description: '답장할 메일 Message-ID (선택)' },
      },
      required: ['action'],
    },
  },
  {
    name: 'calendar_action',
    description: '로컬/ICS/Google 캘린더 일정을 조회(list), 추가(add), 삭제(delete)합니다.',
    group: 'dot',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'delete'] },
        days: { type: 'number', description: '조회 기간(일, 기본 7)' },
        title: { type: 'string', description: '일정 제목 (add 시)' },
        startIso: { type: 'string', description: '시작 시각 ISO (예: 2027-01-02T14:00:00+09:00)' },
        endIso: { type: 'string', description: '종료 시각 ISO (선택)' },
        location: { type: 'string', description: '장소 (선택)' },
        description: { type: 'string', description: '메모 (선택)' },
        idOrTitle: { type: 'string', description: '삭제할 일정 ID 또는 제목 (delete 시)' },
      },
      required: ['action'],
    },
  },
  {
    name: 'plugin_action',
    description: '연결된 플러그인(gdrive, outlook, imap_mail, weather, obsidian, rss, discord, slack, telegram, notion, github, todoist, webhook)을 실행합니다.',
    group: 'dot',
    mutating: true,
    parameters: {
      type: 'object',
      properties: {
        pluginId: {
          type: 'string',
          enum: ['gdrive', 'outlook', 'imap_mail', 'weather', 'obsidian', 'rss', 'discord', 'slack', 'telegram', 'notion', 'github', 'todoist', 'webhook'],
        },
        action: { type: 'string', description: '플러그인별 동작 이름 (예: list, read, search, send, add, create_page)' },
        params: { type: 'object', description: '동작 인자 객체' },
      },
      required: ['pluginId', 'action'],
    },
  },
  {
    name: 'manage_automation_rule',
    description: '이벤트 발생 시 자동 실행할 규칙(예: 영수증 메일 오면 노트에 정리)을 추가, 조회, 토글, 삭제합니다.',
    group: 'dot',
    mutating: false,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'list', 'toggle', 'delete'] },
        name: { type: 'string', description: '규칙 이름' },
        triggerSource: {
          type: 'string',
          enum: ['email', 'calendar', 'rss', 'github', 'telegram', 'folder', 'any'],
        },
        matchKeyword: { type: 'string', description: '제목/내용 키워드 필터 (선택)' },
        matchSender: { type: 'string', description: '보낸 사람/출처 필터 (선택)' },
        actionPrompt: { type: 'string', description: '조건 일치 시 포켓이 수행할 작업' },
        idOrName: { type: 'string', description: 'toggle/delete 대상' },
        enabled: { type: 'boolean', description: 'toggle 상태' },
      },
      required: ['action'],
    },
  },
];

export function filterTools(opts: {
  enableTerminal: boolean;
  enableComputerUse: boolean;
  enableWebSearch?: boolean;
}): ToolSchema[] {
  return POKAT_TOOLS.filter((t) => {
    if (t.group === 'memory' || t.group === 'dot') return true;
    if (t.group === 'web') return opts.enableWebSearch !== false;
    if (t.group === 'system') return opts.enableComputerUse || opts.enableTerminal;
    if (t.group === 'terminal' || t.group === 'files') return opts.enableTerminal;
    if (t.group === 'computer') return opts.enableComputerUse;
    return true;
  });
}

const PURE_CASUAL_RE =
  /^(?:(?:ㅎㅇ+|하이+|안녕(?:하세요|하세용|하십니까|하셔요)?|헬로|hello|hi+|hey+)\s+)?(?:ㅎㅇ+|하이+|안녕(?:하세요|하세용|하십니까|하셔요)?|헬로|hello|hi+|hey+|반가워(?:요)?|고마워(?:요)?|감사(?:합니다|해요)?|땡큐|thanks|thank you|ㅋㅋ+|ㅎㅎ+|ㅇㅇ|응+|네+|알겠어(?:요)?|좋아(?:요)?|굿|오케이|ok|okay|심심해(?:요)?|넌 누구야|너 누구야|누구야|누구세요|이름이 뭐야|자기소개(?:해줘)?|잘자(?:요)?|굿밤|바이+|잘가(?:요)?)$/i;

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

  const start = Math.max(0, lastUserIdx - 6);
  for (let i = start; i < lastUserIdx; i++) {
    const m = messages[i];
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) return true;
    if (m.toolResults && m.toolResults.length > 0) return true;
  }

  const cleaned = lastUser.content
    .trim()
    .replace(/[!?.~,…。！？]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return false;
  if (cleaned.length <= 20 && PURE_CASUAL_RE.test(cleaned)) {
    return false;
  }
  return true;
}

const PC_OR_ACTION_RE =
  /(?:열어|열기|실행|켜\s*줘|꺼\s*줘|닫아|종료|틀.{0,2}어|재생|클릭|드래그|스크롤|캡처|스크린샷|화면\s*보|화면\s*확인|볼륨|소리|음량|음소거|밝기|잠금|복사|붙여넣|삭제|지워|저장|설치|업데이트|창\s*목록|열린\s*창|터미널|powershell|\bcmd\b|systeminfo|nvidia-smi|tasklist|내\s*pc|내\s*컴퓨터|사양|그래픽카드|\bgpu\b|\bcpu\b|\bram\b|메모장|크롬|브레이브|엣지|파이어폭스|브라우저|유튜브|카톡|카카오톡|디스코드|discord|스포티파이|멜론|스팀|엑셀|워드|파워포인트|기억해|앞으로\s*.{0,16}(?:해\s*줘|해라)|예약|루틴|리마인더|알림\s*(?:보내|설정|해\s*줘|맞춰)|알려\s*줘.*(?:분|시간|시|내일|매일|매주)|뭐\s*하고\s*있었|pc\s*활동|어떤\s*앱|사용\s*기록|일시\s*중지|재개|할\s*일|체크리스트|노트|메모해|감시|지켜봐|추적해|끝나면\s*알려|완료되면\s*알려|새\s*파일\s*(?:들어오|생기)면|소식\s*뜨면|바뀌면\s*알려|메일|이메일|받은편지함|캘린더|일정|약속|노션|notion|깃허브|github|이슈|슬랙|slack|텔레그램|telegram|투두이스트|todoist|옵시디언|obsidian|볼트|rss|피드|웹훅|webhook|자동화|규칙|만들어\s*줘|작성해\s*줘|수정해\s*줘|고쳐\s*줘|번역해\s*줘|요약해\s*줘|파이썬|자바스크립트|코드\s*(?:짜|작성|수정)|디버그|파일|폴더)/i;

const SELF_QUESTION_RE =
  /(?:^|\s)(?:너|넌|네가|니가|당신|포켓|pokat|pebble|페블)(?:은|는|이|가)?\s*.{0,16}(?:누구|뭐야|무슨\s*모델|어떤\s*모델|누가\s*만들|이름|정체|할\s*수\s*있)/i;

const PURE_MATH_RE = /^[0-9+\-*/%^().\s=]+(?:이|가|은|는)?\s*(?:얼마|뭐야|몇)?$/;

const FACTUAL_LOOKUP_RE =
  /(?:누구|누가|뭐야|뭔데|무엇|무슨|어떤|어느|어디(?:야|야\?|에|서|인지)|언제(?:야|였|인지|나와|출시|데뷔)|몇\s*(?:명|살|년|월|일|시|분|원|달러|도|개|회|년도)|얼마(?:야|나|인지)|알려\s*줘|알려\s*주세요|설명해\s*줘|설명해\s*주세요|검색해\s*줘|찾아\s*줘|조회해\s*줘|날씨|뉴스|최신|최근|근황|가격|주가|환율|일정|순위|멤버|데뷔|소속사|발매일|출시일|뜻이|의미가|정체가|정보|추천해|띠(?:야|인가|인지)?|동물의\s*해|설날|추석|공휴일|who\s+is|what\s+is|when\s+(?:is|was|did)|where\s+is|weather|news|price|latest)/i;

export function extractAutoWebSearchQuery(
  messages: ChatMessage[],
  enableWebSearch = true,
): string | null {
  if (!enableWebSearch) return null;
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return null;
  const lastUser = messages[lastUserIdx];
  if (lastUser.imageBase64) return null;
  if (!needsToolsForTurn(messages)) return null;

  const raw = lastUser.content
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(^|\s)[ㄱ-ㅎ](?=[가-힣])/g, '$1');
  if (!raw || raw.length > 140) return null;
  if (PURE_MATH_RE.test(raw.replace(/[?!.]+$/g, ''))) return null;
  if (SELF_QUESTION_RE.test(raw)) return null;
  if (PC_OR_ACTION_RE.test(raw)) return null;
  if (!FACTUAL_LOOKUP_RE.test(raw)) return null;

  const curYear = new Date().getFullYear();

  let cleaned = raw
    .replace(/[?!.,~…。！？]+$/g, '')
    .replace(/\s*(?:좀\s*)?(?:알려\s*줘요?|알려\s*주세요|설명해\s*줘요?|설명해\s*주세요|검색해\s*줘요?|검색해\s*주세요|찾아\s*줘요?|찾아\s*주세요|조회해\s*줘요?|해\s*줘요?|해\s*주세요)$/i, '')
    .replace(/(?:이|가|은|는)\s*(?:누구|누군|뭐|뭔데|무엇|어디|언제|얼마)(?:야|예요|이에요|인가요|인지|지|죠|냐)?$/i, '')
    .replace(/\s*(?:누구|뭐|무엇)(?:야|예요|이에요|인가요|인지)?$/i, '')
    .replace(/(?:에\s*대해|에\s*관해)\s*$/i, '')
    .replace(/이번\s*년도|이번\s*해|올해|올\s*해|금년/g, `${curYear}년`)
    .replace(/내년|다음\s*해/g, `${curYear + 1}년`)
    .replace(/작년|지난\s*해/g, `${curYear - 1}년`)
    .replace(/\s*해야$/i, ' 해')
    .replace(/\s*띠야$/i, ' 띠')
    .replace(/(\d{4}년)(?:은|는|이|가)\s+/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    /(?:동물의\s*해|무슨\s*띠|무슨\s*해|설날|추석)/.test(cleaned) &&
    !/\b20\d{2}\b/.test(cleaned)
  ) {
    cleaned = `${curYear}년 ${cleaned.replace(/^(?:이제|지금)\s+/i, '')}`.trim();
  }

  if (cleaned.length < 2) {
    cleaned = raw.replace(/[?!.,~…。！？]+$/g, '').trim();
  }
  return cleaned.length >= 2 ? cleaned : null;
}

export function getToolSchema(name: string): ToolSchema | undefined {
  return POKAT_TOOLS.find((t) => t.name === name);
}
