import React, { useEffect, useState } from 'react';
import {
  ArrowUp,
  Check,
  Folder,
  Moon,
  Play,
  RefreshCw,
  Search,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DotActivityItem,
  MemoryEntry,
  PcHistoryResult,
  PluginInfo,
  PokatActionItem,
  PokatAutomationRule,
  PokatNote,
  PokatRoutine,
  PokatWatcher,
  ThemeMode,
} from '../../shared/types';

export type PokatHubTab = 'tasks' | 'notes' | 'watch' | 'history';

interface PokatHubDrawerProps {
  open: boolean;
  initialTab?: PokatHubTab;
  dotPaused: boolean;
  computerHistoryEnabled: boolean;
  theme: ThemeMode;
  hasMessages: boolean;
  actionItems: PokatActionItem[];
  notes: PokatNote[];
  memories: MemoryEntry[];
  watchers: PokatWatcher[];
  routines: PokatRoutine[];
  plugins?: PluginInfo[];
  automationRules?: PokatAutomationRule[];
  activity: DotActivityItem[];
  onToggleDotPaused: (paused: boolean) => void;
  onToggleComputerHistory: (enabled: boolean) => void;
  onAddActionItem: (title: string) => void;
  onToggleActionItem: (id: string, nextStatus: 'open' | 'done') => void;
  onDeleteActionItem: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onDeleteMemory: (id: string) => void;
  onToggleWatcher: (id: string, enabled: boolean) => void;
  onDeleteWatcher: (id: string) => void;
  onToggleAutomationRule?: (id: string, enabled: boolean) => void;
  onDeleteAutomationRule?: (id: string) => void;
  onSyncPluginsNow?: () => void;
  onOpenPluginSettings?: () => void;
  onSaveRoutines: (next: PokatRoutine[]) => void;
  onRunRoutineNow: (routine: PokatRoutine) => void;
  onMarkAllRead: () => void;
  onClearActivity: () => void;
  onDelegate: (prompt: string) => void;
  onAskPrompt: (prompt: string) => void;
  onPickWorkspace: () => void;
  onToggleTheme: () => void;
  onOpenChatSearch: () => void;
  onClearTimeline: () => void;
  onClose: () => void;
}

const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return '방금 전';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  return new Date(ts).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
}

function formatDueLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.max(1, sec)}초`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}분`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}시간 ${rem}분` : `${hrs}시간`;
}

function formatScheduleLabel(r: PokatRoutine): string {
  const s = r.schedule;
  if (s.kind === 'once') {
    if (s.runAt) {
      return new Date(s.runAt).toLocaleString('ko-KR', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return '한 번 알림';
  }
  if (s.kind === 'interval') return `${s.intervalMinutes ?? 60}분마다`;
  if (s.kind === 'weekly') {
    const days = (s.daysOfWeek ?? [1]).map((d) => DAY_LABELS[d] ?? '').join(', ');
    return `매주 ${days} ${s.dailyTime ?? '09:00'}`;
  }
  return `매일 ${s.dailyTime ?? '09:00'}`;
}

function watcherKindLabel(kind: PokatWatcher['kind']): string {
  if (kind === 'process_exit') return '프로세스 종료';
  if (kind === 'folder_change') return '폴더 변경';
  return '웹 변화';
}

export const PokatHubDrawer: React.FC<PokatHubDrawerProps> = ({
  open,
  initialTab = 'tasks',
  dotPaused,
  computerHistoryEnabled,
  theme,
  hasMessages,
  actionItems,
  notes,
  memories,
  watchers,
  routines,
  plugins = [],
  automationRules = [],
  activity,
  onToggleDotPaused,
  onToggleComputerHistory,
  onAddActionItem,
  onToggleActionItem,
  onDeleteActionItem,
  onDeleteNote,
  onDeleteMemory,
  onToggleWatcher,
  onDeleteWatcher,
  onToggleAutomationRule,
  onDeleteAutomationRule,
  onSyncPluginsNow,
  onOpenPluginSettings,
  onSaveRoutines,
  onRunRoutineNow,
  onMarkAllRead,
  onClearActivity,
  onDelegate,
  onAskPrompt,
  onPickWorkspace,
  onToggleTheme,
  onOpenChatSearch,
  onClearTimeline,
  onClose,
}) => {
  const [tab, setTab] = useState<PokatHubTab>(initialTab);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [showDoneTasks, setShowDoneTasks] = useState(false);
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const [watchPrompt, setWatchPrompt] = useState('');
  const [history, setHistory] = useState<PcHistoryResult | null>(null);
  const [historyHours, setHistoryHours] = useState(24);
  const [checkingNow, setCheckingNow] = useState(false);
  const [checkResult, setCheckResult] = useState<string | null>(null);
  const [confirmClearChat, setConfirmClearChat] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!open || tab !== 'history') return;
    let alive = true;
    void window.pokat
      .getPcHistory({ hours: historyHours })
      .then((res) => {
        if (alive) setHistory(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, tab, historyHours, computerHistoryEnabled]);

  useEffect(() => {
    if (!confirmClearChat) return undefined;
    const t = window.setTimeout(() => setConfirmClearChat(false), 3500);
    return () => window.clearTimeout(t);
  }, [confirmClearChat]);

  const openTasks = actionItems.filter((t) => t.status === 'open');
  const doneTasks = actionItems.filter((t) => t.status === 'done');
  const userNotes = notes.filter((n) => n.scope === 'user_note');
  const agentNotes = notes.filter((n) => n.scope === 'agent_note');
  const activeWatcherCount = watchers.filter((w) => w.enabled).length;
  const activeRoutineCount = routines.filter((r) => r.enabled).length;
  const unreadCount = activity.reduce((acc, a) => acc + (a.read ? 0 : 1), 0);

  const handleRunHeartbeat = async () => {
    if (checkingNow) return;
    setCheckingNow(true);
    setCheckResult(null);
    try {
      const res = await window.pokat.runHeartbeatNow();
      setCheckResult(res?.summary || '점검 완료');
    } catch {
      setCheckResult('점검 중 오류가 발생했습니다');
    } finally {
      setCheckingNow(false);
    }
  };

  const maxAppSec = Math.max(1, ...(history?.topApps.map((a) => a.totalSec) ?? [1]));

  return (
    <aside
      aria-label="Pokat 허브"
      className="w-[356px] shrink-0 h-full pt-12 flex flex-col border-s border-base-200/80 dark:border-white/[0.07] bg-base-0 dark:bg-[#151619]"
    >
      {/* Header */}
      <div className="shrink-0 px-4 pt-3 pb-2.5 flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-[14px] font-semibold  text-base-950 dark:text-white">
            Pokat
          </h2>
          <p className="text-[11px] text-base-500 dark:text-base-400 tabular truncate">
            {dotPaused
              ? '일시 중지됨'
              : `열린 할 일 ${openTasks.length}개, 감시 ${activeWatcherCount + activeRoutineCount}개`}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={checkingNow}
            onClick={() => void handleRunHeartbeat()}
            className="h-7 px-2 rounded-md text-[11px] font-medium text-base-600 hover:bg-base-100 hover:text-base-950 dark:text-base-300 dark:hover:bg-white/[0.07] dark:hover:text-white inline-flex items-center gap-1 disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={11.5} className={checkingNow ? 'animate-spin' : ''} aria-hidden="true" />
            <span>지금 점검</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Pokat 허브 닫기"
            className="size-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-950 dark:text-base-400 dark:hover:bg-white/[0.07] dark:hover:text-white transition-colors"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {checkResult && (
        <div className="shrink-0 mx-4 mb-2 px-2.5 py-1.5 rounded-lg bg-base-100/80 dark:bg-white/[0.05] text-[11px] text-base-700 dark:text-base-300 flex items-center justify-between gap-2">
          <span className="truncate">{checkResult}</span>
          <button
            type="button"
            onClick={() => setCheckResult(null)}
            aria-label="점검 결과 닫기"
            className="text-base-400 hover:text-base-700 dark:hover:text-white shrink-0"
          >
            <X size={11} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Single quiet background switch */}
      <div className="shrink-0 px-4 py-2 border-t border-b border-base-100 dark:border-white/[0.06] flex items-center justify-between gap-3">
        <span className="text-[12px] text-base-700 dark:text-base-200">
          백그라운드 자동 실행
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={!dotPaused}
          aria-label="백그라운드 자동 실행 켜기 또는 끄기"
          onClick={() => onToggleDotPaused(!dotPaused)}
          className={`relative inline-flex items-center h-[18px] w-8 shrink-0 rounded-full transition-colors ${
            dotPaused ? 'bg-base-300 dark:bg-white/[0.18]' : 'bg-brand'
          }`}
        >
          <span
            className={`block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
              dotPaused ? 'translate-x-[2px]' : 'translate-x-[16px]'
            }`}
          />
        </button>
      </div>

      {/* 4 quiet underline tabs */}
      <div className="shrink-0 px-4 flex items-center gap-4 border-b border-base-100 dark:border-white/[0.06]">
        {(
          [
            { id: 'tasks', label: '할 일', count: openTasks.length },
            { id: 'notes', label: '노트', count: notes.length },
            { id: 'watch', label: '감시', count: activeWatcherCount + activeRoutineCount },
            { id: 'history', label: '기록', dot: unreadCount > 0 },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative py-2.5 inline-flex items-center gap-1 text-[12px] font-medium transition-colors ${
                active
                  ? 'text-base-950 dark:text-white'
                  : 'text-base-500 hover:text-base-800 dark:text-base-400 dark:hover:text-base-200'
              }`}
            >
              <span>{item.label}</span>
              {'count' in item && item.count > 0 && (
                <span className="text-[10.5px] text-base-400 tabular">{item.count}</span>
              )}
              {'dot' in item && item.dot && (
                <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[1.5px] bg-base-950 dark:bg-white"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5">
        {tab === 'tasks' && (
          <div className="anim-tab space-y-3">
            {openTasks.length === 0 ? (
              <p className="py-8 text-center text-[12px] leading-relaxed text-base-400 dark:text-base-500">
                추적 중인 할 일이 없습니다.
                <br />
                대화 중 해야 할 일을 말하면 자동으로 정리해 둡니다.
              </p>
            ) : (
              <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                {openTasks.map((item) => (
                  <li key={item.id} className="group py-2.5 flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => onToggleActionItem(item.id, 'done')}
                      aria-label={`${item.title} 완료 처리`}
                      className="mt-0.5 size-4 rounded-lg border border-base-300 dark:border-white/[0.28] hover:border-base-900 dark:hover:border-white shrink-0 transition-colors"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <span className="block text-[12.5px] leading-snug text-base-900 dark:text-base-100 break-words">
                        {item.title}
                      </span>
                      {(item.dueAt || item.detail) && (
                        <span className="block text-[11px] text-base-500 dark:text-base-400 tabular truncate">
                          {item.dueAt ? formatDueLabel(item.dueAt) : ''}
                          {item.dueAt && item.detail ? ', ' : ''}
                          {item.detail ?? ''}
                        </span>
                      )}
                    </div>
                    <button type="button" className="text-xs shrink-0 text-base-600 dark:text-base-400 hover:underline py-1"
                      onClick={()=>onDelegate([item.title,item.detail].filter(Boolean).join('\n'))}>맡기기</button>
                    <button
                      type="button"
                      onClick={() => onDeleteActionItem(item.id)}
                      aria-label={`${item.title} 삭제`}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 size-6 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white transition-opacity shrink-0"
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = newTaskTitle.trim();
                if (!trimmed) return;
                onAddActionItem(trimmed);
                setNewTaskTitle('');
              }}
              className="pt-1 border-t border-base-100 dark:border-white/[0.06] flex items-center gap-2"
            >
              <input
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                }}
                placeholder="직접 할 일 메모 추가..."
                aria-label="할 일 직접 추가"
                className="no-focus-ring flex-1 min-w-0 h-8 bg-transparent text-[12px] text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500"
              />
              {newTaskTitle.trim() && (
                <button
                  type="submit"
                  aria-label="할 일 저장"
                  className="size-6 rounded-md bg-base-900 text-white dark:bg-white dark:text-base-950 flex items-center justify-center shrink-0"
                >
                  <ArrowUp size={12} aria-hidden="true" />
                </button>
              )}
            </form>

            {doneTasks.length > 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowDoneTasks((v) => !v)}
                  className="text-[11px] text-base-400 hover:text-base-700 dark:hover:text-base-200 tabular"
                >
                  {showDoneTasks ? '완료됨 숨기기' : `완료됨 ${doneTasks.length}개`}
                </button>
                {showDoneTasks && (
                  <ul className="mt-1.5 divide-y divide-base-100 dark:divide-white/[0.05]">
                    {doneTasks.map((item) => (
                      <li key={item.id} className="group py-2 flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() => onToggleActionItem(item.id, 'open')}
                          aria-label={`${item.title} 다시 열기`}
                          className="mt-0.5 size-4 rounded-lg bg-base-900 dark:bg-white text-white dark:text-base-950 flex items-center justify-center shrink-0"
                        >
                          <Check size={10} strokeWidth={2.5} aria-hidden="true" />
                        </button>
                        <span className="flex-1 min-w-0 text-[12px] line-through text-base-400 dark:text-base-500 break-words">
                          {item.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => onDeleteActionItem(item.id)}
                          aria-label={`${item.title} 삭제`}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 size-6 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white shrink-0"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'notes' && (
          <div className="anim-tab space-y-5">
            <section className="space-y-1.5">
              <h3 className="text-[11px] font-medium text-base-400 dark:text-base-500">
                포켓 작업 노트
              </h3>
              {agentNotes.length === 0 ? (
                <p className="py-3 text-[12px] text-base-400 dark:text-base-500">
                  점검하거나 조사한 내용이 여기에 자동 정리됩니다.
                </p>
              ) : (
                <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                  {agentNotes.map((n) => {
                    const expanded = expandedNoteId === n.id;
                    return (
                      <li key={n.id} className="group py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedNoteId(expanded ? null : n.id)}
                            className="text-left min-w-0 flex-1 text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate hover:underline"
                          >
                            {n.title}
                          </button>
                          <span className="text-[10.5px] text-base-400 tabular shrink-0">
                            {formatRelativeTime(n.updatedAt)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onDeleteNote(n.id)}
                            aria-label={`${n.title} 삭제`}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 size-5 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white shrink-0"
                          >
                            <X size={11.5} aria-hidden="true" />
                          </button>
                        </div>
                        <p
                          onClick={() => setExpandedNoteId(expanded ? null : n.id)}
                          className={`text-[11.5px] leading-relaxed text-base-500 dark:text-base-400 whitespace-pre-line cursor-pointer ${
                            expanded ? '' : 'line-clamp-2'
                          }`}
                        >
                          {n.content}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="space-y-1.5 pt-1 border-t border-base-100 dark:border-white/[0.06]">
              <h3 className="text-[11px] font-medium text-base-400 dark:text-base-500 pt-2">
                나에 대한 메모
              </h3>
              {userNotes.length === 0 && memories.length === 0 ? (
                <p className="py-3 text-[12px] text-base-400 dark:text-base-500">
                  대화에서 알려준 선호와 환경 정보가 여기에 모입니다.
                </p>
              ) : (
                <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                  {userNotes.map((n) => {
                    const expanded = expandedNoteId === n.id;
                    return (
                      <li key={n.id} className="group py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedNoteId(expanded ? null : n.id)}
                            className="text-left min-w-0 flex-1 text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate hover:underline"
                          >
                            {n.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteNote(n.id)}
                            aria-label={`${n.title} 삭제`}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 size-5 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white shrink-0"
                          >
                            <X size={11.5} aria-hidden="true" />
                          </button>
                        </div>
                        <p
                          onClick={() => setExpandedNoteId(expanded ? null : n.id)}
                          className={`text-[11.5px] leading-relaxed text-base-500 dark:text-base-400 whitespace-pre-line cursor-pointer ${
                            expanded ? '' : 'line-clamp-2'
                          }`}
                        >
                          {n.content}
                        </p>
                      </li>
                    );
                  })}
                  {memories.slice(0, 12).map((m) => (
                    <li key={m.id} className="group py-2 flex items-start justify-between gap-2">
                      <span className="text-[12px] leading-snug text-base-700 dark:text-base-300 break-words flex-1 min-w-0">
                        {m.content}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteMemory(m.id)}
                        aria-label="기억 삭제"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 size-5 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white shrink-0"
                      >
                        <X size={11.5} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {tab === 'watch' && (
          <div className="anim-tab space-y-4">
            <div className="flex items-center justify-between gap-2 px-0.5 pb-2 border-b border-base-100 dark:border-white/[0.06]">
              <span className="text-[11.5px] text-base-600 dark:text-base-300 tabular">
                연동 플러그인 {plugins.filter((p) => p.enabled && p.configured).length}개 활성
              </span>
              <div className="flex items-center gap-1">
                {onSyncPluginsNow && (
                  <button
                    type="button"
                    onClick={onSyncPluginsNow}
                    className="h-6 px-2 rounded-md text-[11px] text-base-600 dark:text-base-300 hover:bg-base-100 dark:hover:bg-white/[0.07] transition-colors"
                  >
                    동기화
                  </button>
                )}
                {onOpenPluginSettings && (
                  <button
                    type="button"
                    onClick={onOpenPluginSettings}
                    className="h-6 px-2 rounded-md text-[11px] font-medium text-base-900 dark:text-white hover:bg-base-100 dark:hover:bg-white/[0.07] transition-colors"
                  >
                    설정
                  </button>
                )}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const q = watchPrompt.trim();
                if (!q) return;
                setWatchPrompt('');
                onAskPrompt(`다음 자동화 규칙, 조건 감시 또는 예약을 바로 등록해줘: ${q}`);
              }}
              className="flex items-center gap-2 pb-2.5 border-b border-base-100 dark:border-white/[0.06]"
            >
              <input
                value={watchPrompt}
                onChange={(e) => setWatchPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                }}
                placeholder="예: 영수증 메일 오면 노트에 정리 / 빌드 끝나면 알려줘"
                aria-label="감시 또는 예약 자연어 요청"
                className="no-focus-ring flex-1 min-w-0 h-8 bg-transparent text-[12px] text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500"
              />
              <button
                type="submit"
                disabled={!watchPrompt.trim()}
                aria-label="포켓에게 감시 또는 예약 요청"
                className="size-7 rounded-lg bg-base-900 text-white dark:bg-white dark:text-base-950 flex items-center justify-center disabled:opacity-25 shrink-0"
              >
                <ArrowUp size={13} aria-hidden="true" />
              </button>
            </form>

            {automationRules.length > 0 && (
              <section className="space-y-1">
                <h3 className="text-[11px] font-medium text-base-400 dark:text-base-500">
                  자동 실행 규칙
                </h3>
                <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                  {automationRules.map((ar) => (
                    <li key={ar.id} className="py-2.5 flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate">
                            {ar.name}
                          </span>
                          <span className="text-[10.5px] text-base-400 shrink-0">
                            {ar.triggerSource}
                          </span>
                        </div>
                        <span className="block text-[11px] text-base-500 dark:text-base-400 truncate">
                          {ar.actionPrompt}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 pt-0.5">
                        {onToggleAutomationRule && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={ar.enabled}
                            aria-label={`${ar.name} ${ar.enabled ? '중지' : '재개'}`}
                            onClick={() => onToggleAutomationRule(ar.id, !ar.enabled)}
                            className={`relative inline-flex items-center h-4 w-7 rounded-full transition-colors ${
                              ar.enabled ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
                            }`}
                          >
                            <span
                              className={`block size-3 rounded-full bg-white shadow-xs transition-transform ${
                                ar.enabled ? 'translate-x-[14px]' : 'translate-x-[2px]'
                              }`}
                            />
                          </button>
                        )}
                        {onDeleteAutomationRule && (
                          <button
                            type="button"
                            onClick={() => onDeleteAutomationRule(ar.id)}
                            aria-label={`${ar.name} 삭제`}
                            className="size-6 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="space-y-1">
              <h3 className="text-[11px] font-medium text-base-400 dark:text-base-500">
                조건 감시
              </h3>
              {watchers.length === 0 ? (
                <p className="py-3 text-[12px] text-base-400 dark:text-base-500">
                  등록된 조건 감시가 없습니다. 프로세스 종료, 폴더 새 파일, 웹 변화 감시를 대화로 맡길 수 있습니다.
                </p>
              ) : (
                <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                  {watchers.map((w) => (
                    <li key={w.id} className="py-2.5 flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate">
                            {w.name}
                          </span>
                          <span className="text-[10.5px] text-base-400 shrink-0">
                            {watcherKindLabel(w.kind)}
                          </span>
                        </div>
                        <span className="block text-[11px] text-base-500 dark:text-base-400 truncate">
                          {w.target}
                        </span>
                        {w.statusText && (
                          <span className="block text-[11px] text-base-400 dark:text-base-500">
                            {w.statusText}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0 pt-0.5">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={w.enabled}
                          aria-label={`${w.name} ${w.enabled ? '중지' : '재개'}`}
                          onClick={() => onToggleWatcher(w.id, !w.enabled)}
                          className={`relative inline-flex items-center h-4 w-7 rounded-full transition-colors ${
                            w.enabled ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
                          }`}
                        >
                          <span
                            className={`block size-3 rounded-full bg-white shadow-xs transition-transform ${
                              w.enabled ? 'translate-x-[14px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteWatcher(w.id)}
                          aria-label={`${w.name} 삭제`}
                          className="size-6 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-1 pt-2 border-t border-base-100 dark:border-white/[0.06]">
              <h3 className="text-[11px] font-medium text-base-400 dark:text-base-500">
                시간 예약
              </h3>
              {routines.length === 0 ? (
                <p className="py-3 text-[12px] text-base-400 dark:text-base-500">
                  등록된 시간 예약이 없습니다.
                </p>
              ) : (
                <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                  {routines.map((r) => (
                    <li key={r.id} className="py-2.5 flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate">
                            {r.name}
                          </span>
                          <span className="text-[10.5px] text-base-400 tabular shrink-0">
                            {formatScheduleLabel(r)}
                          </span>
                        </div>
                        <span className="block text-[11px] text-base-500 dark:text-base-400 truncate">
                          {r.prompt}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 pt-0.5">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={r.enabled}
                          aria-label={`${r.name} ${r.enabled ? '중지' : '재개'}`}
                          onClick={() =>
                            onSaveRoutines(
                              routines.map((x) =>
                                x.id === r.id ? { ...x, enabled: !x.enabled } : x,
                              ),
                            )
                          }
                          className={`relative inline-flex items-center h-4 w-7 rounded-full transition-colors ${
                            r.enabled ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
                          }`}
                        >
                          <span
                            className={`block size-3 rounded-full bg-white shadow-xs transition-transform ${
                              r.enabled ? 'translate-x-[14px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRunRoutineNow(r)}
                          title="지금 실행"
                          aria-label={`${r.name} 지금 실행`}
                          className="size-6 rounded flex items-center justify-center text-base-500 hover:text-base-950 dark:hover:text-white"
                        >
                          <Play size={11} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSaveRoutines(routines.filter((x) => x.id !== r.id))}
                          aria-label={`${r.name} 삭제`}
                          className="size-6 rounded flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {tab === 'history' && (
          <div className="anim-tab space-y-5">
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-base-400 dark:text-base-500">
                  최근 활동
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-base-600 hover:text-base-950 dark:text-base-300 dark:hover:text-white"
                    >
                      모두 읽음
                    </button>
                  )}
                  {activity.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearActivity}
                      className="text-base-400 hover:text-base-700 dark:hover:text-base-200"
                    >
                      비우기
                    </button>
                  )}
                </div>
              </div>

              {activity.length === 0 ? (
                <p className="py-3 text-[12px] text-base-400 dark:text-base-500">
                  아직 기록된 활동이 없습니다.
                </p>
              ) : (
                <ul className="divide-y divide-base-100 dark:divide-white/[0.06]">
                  {activity.slice(0, 15).map((item) => (
                    <li key={item.id} className="py-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-base-900 dark:text-base-100 truncate">
                          {item.title}
                        </span>
                        <span className="text-[10.5px] text-base-400 tabular shrink-0">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="text-[11.5px] leading-snug text-base-500 dark:text-base-400 line-clamp-2">
                        {item.summary}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2.5 pt-3 border-t border-base-100 dark:border-white/[0.06]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-base-700 dark:text-base-200">
                  로컬 PC 사용 기록
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={computerHistoryEnabled}
                  aria-label="로컬 PC 사용 기록 켜기 또는 끄기"
                  onClick={() => onToggleComputerHistory(!computerHistoryEnabled)}
                  className={`relative inline-flex items-center h-4 w-7 rounded-full transition-colors ${
                    computerHistoryEnabled ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
                  }`}
                >
                  <span
                    className={`block size-3 rounded-full bg-white shadow-xs transition-transform ${
                      computerHistoryEnabled ? 'translate-x-[14px]' : 'translate-x-[2px]'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[11px]">
                  {[6, 24, 72].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHistoryHours(h)}
                      className={`tabular transition-colors ${
                        historyHours === h
                          ? 'text-base-950 dark:text-white font-semibold'
                          : 'text-base-400 hover:text-base-700 dark:hover:text-base-200'
                      }`}
                    >
                      {h}시간
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => onAskPrompt('오늘 내 PC 활동 기록을 분석해서 간단히 요약해줘.')}
                  className="text-[11px] font-medium text-base-700 hover:text-base-950 dark:text-base-300 dark:hover:text-white"
                >
                  요약 요청
                </button>
              </div>

              {!history || history.topApps.length === 0 ? (
                <p className="py-3 text-[11.5px] text-base-400 dark:text-base-500">
                  기록된 사용 내역이 없습니다.
                </p>
              ) : (
                <div className="space-y-2">
                  {history.topApps.slice(0, 6).map((app) => {
                    const pct = Math.max(4, Math.round((app.totalSec / maxAppSec) * 100));
                    return (
                      <div key={app.appName} className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="text-base-800 dark:text-base-200 truncate">
                            {app.appName}
                          </span>
                          <span className="text-base-400 tabular">
                            {formatDuration(app.totalSec)}
                          </span>
                        </div>
                        <div className="h-[2px] w-full bg-base-100 dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full bg-base-700 dark:bg-base-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Quiet utility footer */}
      <div className="shrink-0 px-3 py-2 border-t border-base-100 dark:border-white/[0.06] flex items-center justify-between gap-1 text-[11px] text-base-500 dark:text-base-400">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onPickWorkspace}
            title="작업 폴더 변경"
            aria-label="작업 폴더 변경"
            className="h-7 px-2 rounded-md hover:bg-base-100 dark:hover:bg-white/[0.07] hover:text-base-950 dark:hover:text-white inline-flex items-center gap-1 transition-colors"
          >
            <Folder size={12.5} aria-hidden="true" />
            <span>폴더</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            title="테마 전환"
            aria-label="테마 전환"
            className="h-7 px-2 rounded-md hover:bg-base-100 dark:hover:bg-white/[0.07] hover:text-base-950 dark:hover:text-white inline-flex items-center gap-1 transition-colors"
          >
            {theme === 'light' ? (
              <Moon size={12.5} aria-hidden="true" />
            ) : (
              <Sun size={12.5} aria-hidden="true" />
            )}
            <span>{theme === 'light' ? '다크' : '라이트'}</span>
          </button>
          {hasMessages && (
            <button
              type="button"
              onClick={onOpenChatSearch}
              title="대화 검색 (Ctrl+F)"
              aria-label="대화 검색"
              className="h-7 px-2 rounded-md hover:bg-base-100 dark:hover:bg-white/[0.07] hover:text-base-950 dark:hover:text-white inline-flex items-center gap-1 transition-colors"
            >
              <Search size={12.5} aria-hidden="true" />
              <span>검색</span>
            </button>
          )}
        </div>

        {hasMessages &&
          (confirmClearChat ? (
            <button
              type="button"
              onClick={() => {
                setConfirmClearChat(false);
                onClearTimeline();
              }}
              className="h-7 px-2 rounded-md text-red-500 hover:bg-red-500/10 font-medium"
            >
              정말 비우기
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClearChat(true)}
              className="h-7 px-2 rounded-md hover:bg-base-100 dark:hover:bg-white/[0.07] hover:text-red-500 inline-flex items-center gap-1 transition-colors"
            >
              <Trash2 size={12} aria-hidden="true" />
              <span>비우기</span>
            </button>
          ))}
      </div>
    </aside>
  );
};
