import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Clipboard,
  Cpu,
  Folder,
  History,
  Moon,
  PanelRight,
  Pause,
  Play,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  EFFORT_LABELS,
  formatModelDisplayName,
  normalizeEffort,
  normalizeModelId,
  type ClipboardHistoryItem,
  type PokatRoutine,
  type PokatSettings,
  type ReasoningEffort,
} from '../../shared/types';

interface CommandPaletteProps {
  settings: PokatSettings;
  routines: PokatRoutine[];
  localModels: string[];
  clipboardItems: ClipboardHistoryItem[];
  dotPaused: boolean;
  inspectorOpen: boolean;
  hasMessages: boolean;
  onClose: () => void;
  onSendPrompt: (prompt: string) => void;
  onCaptureAndFocus: () => void;
  onOpenActivity: (tab?: 'activity' | 'schedules' | 'history') => void;
  onTogglePause: (paused: boolean) => void;
  onToggleInspector: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onPickWorkspace: () => void;
  onClearTimeline: () => void;
  onOpenChatSearch: () => void;
  onSelectModel: (model: string) => void;
  onSelectEffort: (effort: ReasoningEffort) => void;
  onRunRoutine: (routine: PokatRoutine) => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  icon: React.ReactNode;
  active?: boolean;
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  settings,
  routines,
  localModels,
  clipboardItems,
  dotPaused,
  inspectorOpen,
  hasMessages,
  onClose,
  onSendPrompt,
  onCaptureAndFocus,
  onOpenActivity,
  onTogglePause,
  onToggleInspector,
  onToggleTheme,
  onOpenSettings,
  onPickWorkspace,
  onClearTimeline,
  onOpenChatSearch,
  onSelectModel,
  onSelectEffort,
  onRunRoutine,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const currentModel = normalizeModelId(settings.providers[settings.provider].model);
  const currentEffort = normalizeEffort(settings.reasoningEffort);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      {
        id: 'qa_capture',
        group: '빠른 작업',
        label: '현재 화면 캡처 후 질문',
        keywords: 'capture screen screenshot 화면 캡처 첨부',
        icon: <Camera size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onCaptureAndFocus();
        },
      },
      {
        id: 'qa_clip_sum',
        group: '빠른 작업',
        label: '클립보드 내용 요약해줘',
        keywords: 'clipboard summary 클립보드 요약',
        icon: <Clipboard size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onSendPrompt('현재 클립보드에 복사된 내용을 핵심만 깔끔하게 요약해줘.');
        },
      },
      {
        id: 'qa_clip_ko',
        group: '빠른 작업',
        label: '클립보드 내용 한국어로 번역',
        keywords: 'clipboard translate 번역 클립보드',
        icon: <Clipboard size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onSendPrompt('현재 클립보드에 복사된 내용을 자연스러운 한국어로 번역해줘.');
        },
      },
      {
        id: 'qa_pc_history',
        group: '빠른 작업',
        label: '오늘 PC 활동 요약',
        keywords: 'history activity 활동 요약 기록',
        icon: <History size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onSendPrompt('오늘 PC 활동 기록을 분석해서 주요 작업과 사용 시간을 깔끔하게 요약해줘.');
        },
      },
      {
        id: 'qa_pc_health',
        group: '빠른 작업',
        label: 'PC 리소스 상태 점검',
        keywords: 'cpu ram disk pc 사양 점검 상태 메모리 디스크',
        icon: <Cpu size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onSendPrompt('현재 CPU, 메모리 점유율 상위 프로세스와 C 드라이브 여유 공간을 점검해줘.');
        },
      },
      {
        id: 'qa_break',
        group: '빠른 작업',
        label: '30분 뒤 휴식 알림 예약',
        keywords: 'reminder schedule 알림 예약 스트레칭 휴식',
        icon: <Activity size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onSendPrompt('30분 뒤에 잠깐 일어나서 스트레칭하라고 알림 예약해줘.');
        },
      },
      {
        id: 'nav_activity',
        group: '이동 및 제어',
        label: '활동 및 예약',
        shortcut: 'Ctrl+Alt+U',
        keywords: 'activity schedule 알림 예약 피드',
        icon: <Activity size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onOpenActivity('activity');
        },
      },
      {
        id: 'nav_history',
        group: '이동 및 제어',
        label: 'PC 활동 기록 보기',
        keywords: 'history timeline 활동 기록',
        icon: <History size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onOpenActivity('history');
        },
      },
      ...(hasMessages
        ? [
            {
              id: 'nav_chat_search',
              group: '이동 및 제어',
              label: '대화 내용 검색',
              shortcut: 'Ctrl+F',
              keywords: 'find search 검색 대화',
              icon: <Search size={14} aria-hidden="true" />,
              action: () => {
                onClose();
                onOpenChatSearch();
              },
            },
          ]
        : []),
      {
        id: 'nav_pause',
        group: '이동 및 제어',
        label: dotPaused ? '백그라운드 실행 재개' : '백그라운드 실행 일시 중지',
        keywords: 'pause resume 중지 재개 백그라운드',
        icon: dotPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onTogglePause(!dotPaused);
        },
      },
      {
        id: 'nav_inspector',
        group: '이동 및 제어',
        label: inspectorOpen ? 'PC 제어 패널 닫기' : 'PC 제어 패널 열기',
        keywords: 'panel inspector terminal system 패널 터미널 시스템',
        icon: <PanelRight size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onToggleInspector();
        },
      },
      {
        id: 'nav_folder',
        group: '이동 및 제어',
        label: '작업 폴더 변경',
        keywords: 'folder workspace 폴더 작업',
        icon: <Folder size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onPickWorkspace();
        },
      },
      {
        id: 'nav_theme',
        group: '이동 및 제어',
        label: settings.theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환',
        keywords: 'theme dark light 테마 다크 라이트',
        icon: settings.theme === 'light' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onToggleTheme();
        },
      },
      {
        id: 'nav_settings',
        group: '이동 및 제어',
        label: '설정 열기',
        keywords: 'settings preferences 설정 환경',
        icon: <Settings size={14} aria-hidden="true" />,
        action: () => {
          onClose();
          onOpenSettings();
        },
      },
      ...(hasMessages
        ? [
            {
              id: 'nav_clear',
              group: '이동 및 제어',
              label: '대화 비우기',
              keywords: 'clear delete reset 비우기 초기화',
              icon: <Trash2 size={14} aria-hidden="true" />,
              action: () => {
                onClose();
                onClearTimeline();
              },
            },
          ]
        : []),
    ];

    for (const r of routines) {
      items.push({
        id: `rt_${r.id}`,
        group: '예약 바로 실행',
        label: r.name,
        subtitle: r.prompt,
        keywords: `${r.name} ${r.prompt} 예약 실행`,
        icon: <Play size={13} aria-hidden="true" />,
        action: () => {
          onClose();
          onRunRoutine(r);
        },
      });
    }

    for (const clip of clipboardItems.slice(0, 3)) {
      items.push({
        id: `clip_${clip.id}`,
        group: '최근 클립보드',
        label: clip.preview,
        subtitle: `${clip.charCount}자`,
        keywords: `clipboard 클립보드 ${clip.preview}`,
        icon: <Clipboard size={13} aria-hidden="true" />,
        action: () => {
          onClose();
          onSendPrompt(`아래 내용을 정리하거나 도와줘:\n\n${clip.text}`);
        },
      });
    }

    const usableModels = localModels.filter((m) => normalizeModelId(m) !== 'pebble-ultra');
    for (const m of usableModels) {
      const label = formatModelDisplayName(m);
      const isActive = normalizeModelId(m) === currentModel && settings.provider === 'local';
      items.push({
        id: `mod_${m}`,
        group: '모델 및 추론 단계',
        label,
        subtitle: isActive ? '사용 중' : '내장 모델로 전환',
        keywords: `model 모델 ${m} ${label}`,
        icon: <Cpu size={13} aria-hidden="true" />,
        active: isActive,
        action: () => {
          onClose();
          onSelectModel(m);
        },
      });
    }

    (['instant', 'low', 'medium', 'high'] as ReasoningEffort[]).forEach((eff) => {
      const label = EFFORT_LABELS[eff];
      const isActive = currentEffort === eff;
      items.push({
        id: `eff_${eff}`,
        group: '모델 및 추론 단계',
        label: `추론 단계: ${label}`,
        subtitle: isActive ? '사용 중' : undefined,
        keywords: `effort reasoning 추론 ${label}`,
        icon: <Sparkles size={13} aria-hidden="true" />,
        active: isActive,
        action: () => {
          onClose();
          onSelectEffort(eff);
        },
      });
    });

    return items;
  }, [
    clipboardItems,
    currentEffort,
    currentModel,
    dotPaused,
    hasMessages,
    inspectorOpen,
    localModels,
    onCaptureAndFocus,
    onClearTimeline,
    onClose,
    onOpenActivity,
    onOpenChatSearch,
    onOpenSettings,
    onPickWorkspace,
    onRunRoutine,
    onSelectEffort,
    onSelectModel,
    onSendPrompt,
    onToggleInspector,
    onTogglePause,
    onToggleTheme,
    routines,
    settings.provider,
    settings.theme,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? allItems.filter((item) => {
          const hay = `${item.label} ${item.subtitle ?? ''} ${item.group} ${item.keywords ?? ''}`.toLowerCase();
          return hay.includes(q);
        })
      : allItems;
    if (q && matched.length === 0) {
      return [
        {
          id: 'fallback_ask',
          group: '바로 질문',
          label: `Pokat에게 바로 물어보기: ${query.trim()}`,
          icon: <Sparkles size={14} aria-hidden="true" />,
          action: () => {
            onClose();
            onSendPrompt(query.trim());
          },
        },
      ];
    }
    return matched;
  }, [allItems, onClose, onSendPrompt, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-palette-idx="${selectedIndex}"]`);
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: PaletteItem; flatIdx: number }>>();
    filtered.forEach((item, flatIdx) => {
      const list = map.get(item.group) ?? [];
      list.push({ item, flatIdx });
      map.set(item.group, list);
    });
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="빠른 명령"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="anim-backdrop fixed inset-0 z-50 bg-black/35 dark:bg-black/55 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
    >
      <div className="anim-modal w-[min(540px,calc(100vw-32px))] rounded-2xl border border-base-200 dark:border-base-700/90 bg-base-0 dark:bg-base-900 shadow-2xl overflow-hidden flex flex-col">
        <div className="h-12 px-4 flex items-center gap-2.5 border-b border-base-100 dark:border-base-800 shrink-0">
          <Search size={15} className="text-base-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((prev) => Math.min(filtered.length - 1, prev + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((prev) => Math.max(0, prev - 1));
              } else if (e.key === 'Enter') {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                if (e.shiftKey && query.trim()) {
                  onClose();
                  onSendPrompt(query.trim());
                } else {
                  filtered[selectedIndex]?.action();
                }
              }
            }}
            placeholder="명령 검색 또는 Pokat에게 바로 물어보기"
            aria-label="명령 검색 또는 질문 입력"
            className="no-focus-ring flex-1 min-w-0 bg-transparent text-[13.5px] text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500"
          />
          <kbd className="px-1.5 py-0.5 rounded-md border border-base-200 dark:border-base-700 text-[10px] font-mono text-base-400 shrink-0">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[380px] overflow-y-auto p-2 space-y-2.5">
          {grouped.map(([groupName, entries]) => (
            <div key={groupName} className="space-y-0.5">
              <div className="px-2.5 py-1 text-[10.5px] font-medium text-base-400 dark:text-base-500">
                {groupName}
              </div>
              {entries.map(({ item, flatIdx }) => {
                const isSelected = flatIdx === selectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-palette-idx={flatIdx}
                    onMouseEnter={() => setSelectedIndex(flatIdx)}
                    onClick={item.action}
                    className={`w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-base-100 dark:bg-base-800 text-base-950 dark:text-base-50'
                        : 'text-base-700 dark:text-base-300'
                    }`}
                  >
                    <span
                      className={`shrink-0 ${
                        item.active || isSelected ? 'text-brand' : 'text-base-400 dark:text-base-500'
                      }`}
                    >
                      {item.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] font-medium truncate">
                        {item.label}
                      </span>
                      {item.subtitle && (
                        <span className="block text-[11px] text-base-400 dark:text-base-500 truncate">
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.shortcut && (
                      <span className="text-[10.5px] font-mono text-base-400 dark:text-base-500 shrink-0">
                        {item.shortcut}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
