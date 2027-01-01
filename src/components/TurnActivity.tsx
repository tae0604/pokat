import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  Bell,
  Blocks,
  Brain,
  Calendar,
  ChevronRight,
  ClipboardCopy,
  FileCode2,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Mail,
  MousePointerClick,
  PlayCircle,
  ScanSearch,
  Terminal,
  Volume2,
  XCircle,
  Zap,
} from 'lucide-react';
import type { ToolResult } from '../../shared/types';

function maskTerminalDisplay(raw: string): string {
  if (!raw) return raw;
  return raw
    .replace(
      /^(\s*(?:Host Name|호스트 이름|Registered Owner|등록된 소유자|Registered Organization|등록된 조직|Product ID|제품 ID)\s*:\s*)(.+)$/gim,
      '$1[비공개]',
    )
    .replace(/\b(?:DESKTOP|LAPTOP|WIN)-[A-Z0-9]{5,}\b/gi, '[PC-HOST]')
    .replace(/\b([A-Za-z0-9._%+-]{1,2})[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, '$1***@$2');
}

export type ActivityStep =
  | { kind: 'thinking'; id: string; text: string; streaming?: boolean }
  | { kind: 'tool'; id: string; result: ToolResult };

interface TurnActivityProps {
  steps: ActivityStep[];
  isRunning: boolean;
  loadingModel?: boolean;
  isInstant?: boolean;
  activeTool?: ToolResult | null;
  totalThinkingMs?: number;
  defaultOpen?: boolean;
}

function activeToolLabel(name: string): string {
  if (name === 'batch_actions') return '연속 작업 실행 중…';
  if (name === 'inspect_ui') return 'UI 요소 분석 중…';
  if (name === 'clipboard_read') return '클립보드 확인 중…';
  if (name === 'clipboard_write') return '클립보드 복사 중…';
  if (name === 'manage_action_item') return '할 일 정리 중…';
  if (name === 'manage_note') return '노트 기록 중…';
  if (name === 'create_watcher') return '조건 감시 등록 중…';
  if (name === 'list_watchers') return '감시 목록 확인 중…';
  if (name === 'toggle_watcher' || name === 'delete_watcher') return '감시 설정 변경 중…';
  if (name === 'mail_action') return '메일 작업 중…';
  if (name === 'calendar_action') return '일정 확인 중…';
  if (name === 'plugin_action') return '플러그인 실행 중…';
  if (name === 'manage_automation_rule') return '자동화 규칙 설정 중…';
  if (name === 'save_memory') return '기억 저장 중…';
  if (name === 'search_memory') return '기억 검색 중…';
  if (name === 'delete_memory') return '기억 삭제 중…';
  if (name === 'web_search') return '웹 검색 중…';
  if (name === 'web_fetch') return '웹 페이지 읽는 중…';
  if (name === 'play_youtube') return '유튜브 영상 재생 중…';
  if (name === 'browser_search') return '브라우저에서 검색 중…';
  if (name === 'system_control') return '시스템 제어 중…';
  if (name === 'send_notification') return '알림 보내는 중…';
  if (name === 'run_terminal') return '터미널 실행 중…';
  if (name === 'capture_screen') return '화면 확인 중…';
  if (name === 'list_windows') return '창 목록 확인 중…';
  if (name === 'open_app') return '앱 실행 중…';
  if (name === 'close_window') return '창 닫는 중…';
  if (name === 'focus_window') return '창 전환 중…';
  if (name === 'list_files' || name === 'read_file' || name === 'search_files') {
    return '파일 확인 중…';
  }
  if (name === 'write_file') return '파일 저장 중…';
  if (name.startsWith('mouse_') || name.startsWith('keyboard_')) return '화면 조작 중…';
  return '작업 실행 중…';
}

function getTriggerLabel(
  steps: ActivityStep[],
  isRunning: boolean,
  activeTool?: ToolResult | null,
  totalThinkingMs?: number,
  loadingModel?: boolean,
  isInstant?: boolean,
): string {
  if (isRunning) {
    if (activeTool) return activeToolLabel(activeTool.name);
    if (loadingModel) return '모델 불러오는 중…';
    if (isInstant && steps.length === 0) return '답변 준비 중…';
    return '생각 중…';
  }

  let hasThinking = false;
  let toolCount = 0;
  let failedCount = 0;
  let allTerminal = true;
  for (const s of steps) {
    if (s.kind === 'thinking') {
      hasThinking = true;
    } else {
      toolCount += 1;
      if (!s.result.ok) failedCount += 1;
      if (s.result.name !== 'run_terminal') allTerminal = false;
    }
  }

  const secs = totalThinkingMs ? Math.max(1, Math.round(totalThinkingMs / 1000)) : 0;
  const errSuffix = failedCount > 0 ? ` (오류 ${failedCount}건)` : '';

  if (hasThinking && toolCount > 0) {
    const toolText = allTerminal ? `명령 ${toolCount}건` : `작업 ${toolCount}건`;
    return secs > 0
      ? `${secs}초 동안 생각함, ${toolText}${errSuffix}`
      : `생각 과정 및 ${toolText}${errSuffix}`;
  }
  if (toolCount > 0) {
    return allTerminal
      ? `명령 ${toolCount}건 실행함${errSuffix}`
      : failedCount > 0
        ? `작업 ${toolCount}건 (오류 ${failedCount}건)`
        : `작업 ${toolCount}건 완료`;
  }
  return secs > 0 ? `${secs}초 동안 생각함` : '생각 과정';
}

function stepIcon(result: ToolResult) {
  if (result.running) return <span className="thread-spinner" aria-hidden="true" />;
  const cls = result.ok ? 'shrink-0 text-base-400' : 'shrink-0 text-red-500';
  if (result.name === 'mail_action') return <Mail size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'calendar_action') return <Calendar size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'plugin_action') return <Blocks size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'manage_automation_rule') return <Zap size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'open_app') return <AppWindow size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'inspect_ui') return <ScanSearch size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'clipboard_read' || result.name === 'clipboard_write') {
    return <ClipboardCopy size={12.5} className={cls} aria-hidden="true" />;
  }
  if (
    result.name === 'save_memory' ||
    result.name === 'search_memory' ||
    result.name === 'delete_memory' ||
    result.name === 'manage_note' ||
    result.name === 'manage_action_item' ||
    result.name === 'create_watcher' ||
    result.name === 'list_watchers' ||
    result.name === 'toggle_watcher' ||
    result.name === 'delete_watcher'
  ) {
    return <Brain size={12.5} className={cls} aria-hidden="true" />;
  }
  if (result.name === 'web_search' || result.name === 'web_fetch' || result.name === 'browser_search') {
    return <Globe size={12.5} className={cls} aria-hidden="true" />;
  }
  if (result.name === 'play_youtube') {
    return <PlayCircle size={12.5} className={cls} aria-hidden="true" />;
  }
  if (result.name === 'system_control') return <Volume2 size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'send_notification') return <Bell size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'close_window') return <XCircle size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'run_terminal') return <Terminal size={12.5} className={cls} aria-hidden="true" />;
  if (result.name === 'capture_screen') return <ImageIcon size={12.5} className={cls} aria-hidden="true" />;
  if (
    result.name === 'batch_actions' ||
    result.name.startsWith('mouse_') ||
    result.name.startsWith('keyboard_') ||
    result.name.includes('window')
  ) {
    return <MousePointerClick size={12.5} className={cls} aria-hidden="true" />;
  }
  if (result.name === 'write_file' || result.name === 'read_file') {
    return <FileCode2 size={12.5} className={cls} aria-hidden="true" />;
  }
  return <FolderOpen size={12.5} className={cls} aria-hidden="true" />;
}

export const TurnActivity: React.FC<TurnActivityProps> = ({
  steps,
  isRunning,
  loadingModel = false,
  isInstant = false,
  activeTool,
  totalThinkingMs,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [expandedImageId, setExpandedImageId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const isDraggingRef = useRef(false);
  const isProgrammaticRef = useRef(false);
  const prevOpenRef = useRef(open);

  useEffect(() => {
    setOpen(defaultOpen);
  }, [defaultOpen]);

  useEffect(() => {
    const onPointerRelease = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      const el = scrollRef.current;
      if (el) {
        const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
        stickToBottomRef.current = dist <= 18;
      }
    };
    window.addEventListener('pointerup', onPointerRelease);
    window.addEventListener('pointercancel', onPointerRelease);
    return () => {
      window.removeEventListener('pointerup', onPointerRelease);
      window.removeEventListener('pointercancel', onPointerRelease);
    };
  }, []);

  const streamSignature = useMemo(() => {
    let sig = `${steps.length}`;
    for (const s of steps) {
      if (s.kind === 'thinking') {
        sig += `:t${s.text.length}`;
      } else {
        sig += `:r${s.result.running ? 1 : 0}_${s.result.stdout?.length ?? 0}_${s.result.stderr?.length ?? 0}`;
      }
    }
    return sig;
  }, [steps]);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open || !scrollRef.current) return;

    if (justOpened) {
      stickToBottomRef.current = true;
      if (!isRunning) return;
    }

    if (!stickToBottomRef.current || isDraggingRef.current) return;
    const el = scrollRef.current;
    isProgrammaticRef.current = true;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => {
      isProgrammaticRef.current = false;
    });
  }, [open, streamSignature, isRunning]);

  const canExpand = steps.length > 0 || (isRunning && !loadingModel && !isInstant);
  const label = getTriggerLabel(
    steps,
    isRunning,
    activeTool,
    totalThinkingMs,
    loadingModel,
    isInstant,
  );

  return (
    <div className="mb-1.5 w-full max-w-full min-w-0">
      <button
        type="button"
        onClick={() => canExpand && setOpen((v) => !v)}
        aria-expanded={open}
        disabled={!canExpand}
        className="inline-flex items-center gap-1 px-1 py-0.5 text-[12.5px] font-medium text-left select-none transition-colors hover:opacity-85 disabled:cursor-default"
      >
        <span
          aria-live={isRunning ? 'polite' : undefined}
          className={
            isRunning
              ? 'thinking-shimmer'
              : 'text-base-500 dark:text-base-400 hover:text-base-700 dark:hover:text-base-200 transition-colors'
          }
        >
          {label}
        </span>
        {canExpand && (
          <ChevronRight
            size={13}
            className={`shrink-0 text-base-400 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
            aria-hidden="true"
          />
        )}
      </button>

      {open && canExpand && (
        <div
          ref={scrollRef}
          onWheel={(e) => {
            if (e.deltaY < 0) stickToBottomRef.current = false;
          }}
          onPointerDown={() => {
            isDraggingRef.current = true;
          }}
          onScroll={() => {
            if (isProgrammaticRef.current) return;
            const el = scrollRef.current;
            if (!el) return;
            const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
            stickToBottomRef.current = dist <= 18;
          }}
          className="anim-tab mt-1.5 mb-0.5 w-full max-w-full min-w-0 max-h-60 overflow-y-auto overflow-x-hidden border-s-2 border-base-200/90 dark:border-base-700/80 ps-3 pe-1 space-y-2"
        >
          {steps.length === 0 && isRunning && (
            <div className="text-xs text-base-400">추론을 시작하는 중…</div>
          )}

          {steps.map((s) => {
            if (s.kind === 'thinking') {
              return (
                <div
                  key={s.id}
                  className="w-full min-w-0 text-xs leading-relaxed text-base-500 dark:text-base-400 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                >
                  {s.text}
                </div>
              );
            }

            const tr = s.result;
            const isTerminal = tr.name === 'run_terminal';
            const headerText = isTerminal
              ? tr.command || tr.summary
              : tr.summary || tr.name;
            const isImgExpanded = expandedImageId === s.id;

            return (
              <div key={s.id} className="space-y-1 w-full min-w-0">
                <div className="flex items-center gap-1.5 text-xs w-full min-w-0 overflow-hidden">
                  {stepIcon(tr)}
                  <span
                    title={headerText}
                    className={`min-w-0 flex-1 truncate ${
                      !tr.ok
                        ? 'text-red-600 dark:text-red-400'
                        : isTerminal
                          ? 'font-mono text-[11.5px] text-base-700 dark:text-base-200'
                          : 'text-base-600 dark:text-base-300'
                    }`}
                  >
                    {headerText}
                  </span>
                  {isTerminal && !tr.running && tr.summary && (
                    <span className="shrink-0 text-[11px] text-base-400 dark:text-base-500 tabular">
                      {tr.summary}
                    </span>
                  )}
                </div>

                {(tr.stdout || tr.stderr || (isTerminal && tr.running)) && (
                  <pre className="w-full max-w-full p-2 rounded-lg bg-base-50 dark:bg-base-850/70 font-mono text-[11px] leading-relaxed text-base-700 dark:text-base-300 whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-36 overflow-x-auto overflow-y-auto">
                    {tr.stdout ? maskTerminalDisplay(tr.stdout) : (tr.running ? '출력을 기다리는 중…' : '')}
                    {tr.stderr ? `\n${maskTerminalDisplay(tr.stderr)}` : ''}
                  </pre>
                )}

                {tr.diff && (
                  <div className="diff-well w-full max-w-full">
                    {tr.diff.split('\n').map((line, i) => {
                      const cls =
                        line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')
                          ? 'is-hdr'
                          : line.startsWith('+')
                            ? 'is-add'
                            : line.startsWith('-')
                              ? 'is-del'
                              : '';
                      return (
                        <div key={i} className={`diff-line ${cls}`}>
                          {line}
                        </div>
                      );
                    })}
                  </div>
                )}

                {tr.imageBase64 && (
                  <button
                    type="button"
                    onClick={() => setExpandedImageId((prev) => (prev === s.id ? null : s.id))}
                    aria-label="캡처된 화면 확대/축소"
                    className="relative inline-block rounded-lg overflow-hidden border border-base-200 dark:border-base-800 max-w-full"
                  >
                    <img
                      src={`data:${tr.imageMimeType ?? 'image/jpeg'};base64,${tr.imageBase64}`}
                      alt="캡처된 Windows 화면"
                      className={`block w-auto h-auto ${isImgExpanded ? 'max-h-72' : 'max-h-40'}`}
                      loading="lazy"
                    />
                    {tr.targetPoint && (
                      <span
                        className="click-reticle"
                        style={{
                          left: `${tr.targetPoint.x / 10}%`,
                          top: `${tr.targetPoint.y / 10}%`,
                        }}
                      />
                    )}
                  </button>
                )}

                {tr.error && !tr.stderr && (
                  <div className="text-[11.5px] text-red-600 dark:text-red-400 break-words">
                    {tr.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
