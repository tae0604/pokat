import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUp,
  Bell,
  CalendarCheck,
  CheckCheck,
  Clock,
  Cpu,
  HardDrive,
  History,
  MemoryStick,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DotActivityItem,
  PcHistoryResult,
  PokatRoutine,
  SystemTelemetry,
} from '../../shared/types';

export type DotActivityTab = 'activity' | 'schedules' | 'history';

interface DotActivityModalProps {
  initialTab?: DotActivityTab;
  dotPaused: boolean;
  computerHistoryEnabled: boolean;
  activity: DotActivityItem[];
  routines: PokatRoutine[];
  onToggleDotPaused: (paused: boolean) => void;
  onToggleComputerHistory: (enabled: boolean) => void;
  onMarkAllRead: () => void;
  onClearActivity: () => void;
  onSaveRoutines: (next: PokatRoutine[]) => void;
  onRunRoutineNow: (routine: PokatRoutine) => void;
  onAskSummary: (prompt: string) => void;
  onClose: () => void;
}

const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;

const SUGGESTED_ROUTINES: Array<{
  name: string;
  cadence: string;
  description: string;
  prompt: string;
  kind: 'once' | 'interval' | 'daily' | 'weekly';
  inMinutes?: number;
  intervalMinutes?: number;
  dailyTime?: string;
  daysOfWeek?: number[];
}> = [
  {
    name: '아침 데일리 브리핑',
    cadence: '매일 09:00',
    description: '오늘 날씨, 주요 뉴스, PC 상태를 한 번에 요약합니다.',
    prompt: '오늘 날짜의 날씨, 주요 뉴스, 내 PC 상태를 간단히 정리해줘.',
    kind: 'daily',
    dailyTime: '09:00',
  },
  {
    name: '스트레칭 알림',
    cadence: '30분 뒤',
    description: '자리에서 일어나 스트레칭과 수분 보충을 알려줍니다.',
    prompt: '잠깐 일어나서 스트레칭하고 물 한 잔 마시라고 친근하게 알려줘.',
    kind: 'once',
    inMinutes: 30,
  },
  {
    name: 'PC 상태 점검',
    cadence: '60분마다',
    description: '메모리 상위 프로세스와 디스크 여유 공간을 확인합니다.',
    prompt: '디스크 여유 공간과 메모리 점유율 상위 프로세스를 간단히 점검해줘.',
    kind: 'interval',
    intervalMinutes: 60,
  },
  {
    name: '다운로드 폴더 정리 점검',
    cadence: '매주 월 10:00',
    description: '오래된 대용량 파일을 찾아 정리 목록을 제안합니다.',
    prompt: '다운로드 폴더에 오래된 큰 파일이 있는지 확인하고 정리 목록을 제안해줘.',
    kind: 'weekly',
    dailyTime: '10:00',
    daysOfWeek: [1],
  },
];

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return '방금 전';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}시간 전`;
  return new Date(ts).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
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
      return `${new Date(s.runAt).toLocaleString('ko-KR', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })}`;
    }
    return '한 번 알림';
  }
  if (s.kind === 'interval') {
    return `${s.intervalMinutes ?? 60}분마다`;
  }
  if (s.kind === 'weekly') {
    const days = (s.daysOfWeek ?? [1]).map((d) => DAY_LABELS[d] ?? '').join(', ');
    return `매주 ${days} ${s.dailyTime ?? '09:00'}`;
  }
  return `매일 ${s.dailyTime ?? '09:00'}`;
}

function renderActivityBadge(kind: DotActivityItem['kind'], status: DotActivityItem['status']) {
  if (status === 'error') {
    return (
      <span className="mt-0.5 size-8 rounded-xl bg-red-500/12 text-red-500 flex items-center justify-center shrink-0">
        <Activity size={14} aria-hidden="true" />
      </span>
    );
  }
  switch (kind) {
    case 'health':
      return (
        <span className="mt-0.5 size-8 rounded-xl bg-amber-500/12 text-amber-500 flex items-center justify-center shrink-0">
          <Cpu size={14} aria-hidden="true" />
        </span>
      );
    case 'briefing':
      return (
        <span className="mt-0.5 size-8 rounded-xl bg-brand/12 text-brand flex items-center justify-center shrink-0">
          <Sparkles size={14} aria-hidden="true" />
        </span>
      );
    case 'reminder':
      return (
        <span className="mt-0.5 size-8 rounded-xl bg-emerald-500/12 text-emerald-500 flex items-center justify-center shrink-0">
          <Bell size={14} aria-hidden="true" />
        </span>
      );
    case 'schedule':
      return (
        <span className="mt-0.5 size-8 rounded-xl bg-sky-500/12 text-sky-500 flex items-center justify-center shrink-0">
          <CalendarCheck size={14} aria-hidden="true" />
        </span>
      );
    default:
      return (
        <span className="mt-0.5 size-8 rounded-xl bg-base-100 dark:bg-white/[0.06] text-base-600 dark:text-base-300 flex items-center justify-center shrink-0">
          <Activity size={14} aria-hidden="true" />
        </span>
      );
  }
}

export const DotActivityModal: React.FC<DotActivityModalProps> = ({
  initialTab = 'activity',
  dotPaused,
  computerHistoryEnabled,
  activity,
  routines,
  onToggleDotPaused,
  onToggleComputerHistory,
  onMarkAllRead,
  onClearActivity,
  onSaveRoutines,
  onRunRoutineNow,
  onAskSummary,
  onClose,
}) => {
  const [tab, setTab] = useState<DotActivityTab>(initialTab);
  const [scheduleInput, setScheduleInput] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [history, setHistory] = useState<PcHistoryResult | null>(null);
  const [historyHours, setHistoryHours] = useState(24);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);

  const unreadCount = activity.reduce((acc, item) => acc + (item.read ? 0 : 1), 0);
  const activeRoutineCount = routines.filter((r) => r.enabled).length;

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    void window.pokat
      .getSystemTelemetry()
      .then((res) => {
        if (alive && res) setTelemetry(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (tab !== 'history') return;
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
  }, [tab, historyHours, computerHistoryEnabled]);

  const addPreset = (preset: (typeof SUGGESTED_ROUTINES)[number]) => {
    const now = Date.now();
    const item: PokatRoutine = {
      id: `rt_${now}_${Math.random().toString(36).slice(2, 5)}`,
      name: preset.name,
      prompt: preset.prompt,
      enabled: true,
      createdAt: now,
      runCount: 0,
      notifyOnComplete: true,
      schedule:
        preset.kind === 'once'
          ? { kind: 'once', runAt: now + (preset.inMinutes ?? 30) * 60_000 }
          : preset.kind === 'interval'
            ? { kind: 'interval', intervalMinutes: preset.intervalMinutes ?? 60 }
            : preset.kind === 'weekly'
              ? {
                  kind: 'weekly',
                  dailyTime: preset.dailyTime ?? '09:00',
                  daysOfWeek: preset.daysOfWeek ?? [1],
                }
              : { kind: 'daily', dailyTime: preset.dailyTime ?? '09:00' },
      enableTerminal: true,
      enableComputerUse: false,
    };
    onSaveRoutines([item, ...routines]);
  };

  const submitSchedulePrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = scheduleInput.trim();
    if (!trimmed) return;
    setScheduleInput('');
    onAskSummary(`다음 예약이나 알림을 바로 등록해줘: ${trimmed}`);
    onClose();
  };

  const existingNames = new Set(routines.map((r) => r.name.trim()));
  const availableSuggestions = SUGGESTED_ROUTINES.filter(
    (item) => !existingNames.has(item.name),
  );

  const maxAppSec = Math.max(
    1,
    ...(history?.topApps.map((a) => a.totalSec) ?? [1]),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pokat-activity-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="anim-backdrop fixed inset-0 z-50 bg-black/45 dark:bg-black/65 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div className="anim-modal w-[min(600px,calc(100vw-32px))] h-[min(580px,calc(100vh-56px))] rounded-2xl border border-base-200/90 dark:border-white/[0.08] bg-base-0 dark:bg-[#16171a] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 pt-4 pb-3 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h2
              id="pokat-activity-title"
              className="text-[15px] font-semibold tracking-tight text-base-950 dark:text-white truncate"
            >
              활동 및 예약
            </h2>
            <p className="text-[11.5px] text-base-500 dark:text-base-400 tabular">
              활성 예약 {activeRoutineCount}개, 기록 {activity.length}건
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={!dotPaused}
              aria-label={dotPaused ? '백그라운드 실행 켜기' : '백그라운드 실행 일시 중지'}
              onClick={() => onToggleDotPaused(!dotPaused)}
              className={`h-7 ps-2.5 pe-1.5 rounded-full inline-flex items-center gap-2 text-[11px] font-medium border transition-colors ${
                dotPaused
                  ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`size-1.5 rounded-full ${
                    dotPaused ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  aria-hidden="true"
                />
                <span>{dotPaused ? '일시 중지됨' : '백그라운드 켜짐'}</span>
              </span>
              <span
                className={`relative w-6 h-3.5 rounded-full transition-colors ${
                  dotPaused ? 'bg-amber-500/35' : 'bg-emerald-500'
                }`}
                aria-hidden="true"
              >
                <span
                  className={`block size-2.5 rounded-full bg-white shadow-xs transition-transform translate-y-[2px] ${
                    dotPaused ? 'translate-x-[2px]' : 'translate-x-[12px]'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="활동 및 예약 창 닫기"
              className="size-7 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:text-base-400 dark:hover:bg-white/[0.08] dark:hover:text-white transition-colors"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Underline tab navigation */}
        <div className="shrink-0 px-5 border-b border-base-100 dark:border-white/[0.07] flex items-center gap-5">
          {(
            [
              { id: 'activity', label: '포켓 활동', icon: Activity, badge: unreadCount },
              { id: 'schedules', label: '자동 예약', icon: CalendarCheck, count: routines.length },
              { id: 'history', label: 'PC 사용 기록', icon: History },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative pb-2.5 pt-1 inline-flex items-center gap-1.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? 'text-base-950 dark:text-white'
                    : 'text-base-500 hover:text-base-800 dark:text-base-400 dark:hover:text-base-200'
                }`}
              >
                <Icon size={13.5} aria-hidden="true" />
                <span>{item.label}</span>
                {'badge' in item && item.badge > 0 && (
                  <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-brand text-white text-[10px] font-semibold inline-flex items-center justify-center tabular">
                    {item.badge}
                  </span>
                )}
                {'count' in item && item.count > 0 && (
                  <span className="text-[11px] text-base-400 tabular">{item.count}</span>
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-brand"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
          {tab === 'activity' && (
            <div className="anim-tab space-y-4">
              {/* Live PC Pulse strip */}
              {telemetry && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-base-200/75 dark:border-white/[0.07] bg-base-50/70 dark:bg-white/[0.03] px-3 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-base-500 dark:text-base-400">
                      <span className="inline-flex items-center gap-1">
                        <Cpu size={11.5} aria-hidden="true" />
                        <span>CPU</span>
                      </span>
                      <span className="font-semibold text-base-900 dark:text-white tabular">
                        {telemetry.cpuPercent}%
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-base-200/80 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          telemetry.cpuPercent >= 90 ? 'bg-red-500' : 'bg-brand'
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, telemetry.cpuPercent))}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-base-200/75 dark:border-white/[0.07] bg-base-50/70 dark:bg-white/[0.03] px-3 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-base-500 dark:text-base-400">
                      <span className="inline-flex items-center gap-1">
                        <MemoryStick size={11.5} aria-hidden="true" />
                        <span>메모리</span>
                      </span>
                      <span className="font-semibold text-base-900 dark:text-white tabular">
                        {telemetry.memoryLoadPct}%
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-base-200/80 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          telemetry.memoryLoadPct >= 92 ? 'bg-amber-500' : 'bg-sky-500'
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, telemetry.memoryLoadPct))}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-base-200/75 dark:border-white/[0.07] bg-base-50/70 dark:bg-white/[0.03] px-3 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-base-500 dark:text-base-400">
                      <span className="inline-flex items-center gap-1">
                        <HardDrive size={11.5} aria-hidden="true" />
                        <span>디스크 C:</span>
                      </span>
                      <span className="font-semibold text-base-900 dark:text-white tabular">
                        {telemetry.freeDiskGb} GB
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-base-200/80 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          telemetry.freeDiskGb < 8 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, telemetry.diskUsedPct))}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-base-500 dark:text-base-400">
                  포켓이 자동으로 기록한 최근 작업과 알림입니다
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="h-7 px-2.5 rounded-lg border border-base-200 dark:border-white/[0.09] inline-flex items-center gap-1 text-[11px] font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-white/[0.06]"
                    >
                      <CheckCheck size={12} aria-hidden="true" />
                      <span>모두 읽음</span>
                    </button>
                  )}
                  {activity.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearActivity}
                      className="h-7 px-2 rounded-lg text-[11px] font-medium text-base-500 hover:bg-base-100 dark:hover:bg-white/[0.06]"
                    >
                      비우기
                    </button>
                  )}
                </div>
              </div>

              {activity.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-base-200 dark:border-white/[0.1] bg-base-50/40 dark:bg-white/[0.02] px-5 py-10 text-center space-y-3">
                  <div className="space-y-1">
                    <p className="text-[13px] font-medium text-base-800 dark:text-base-200">
                      아직 포켓 활동 기록이 없습니다
                    </p>
                    <p className="text-[11.5px] text-base-500 dark:text-base-400">
                      포켓이 파일 작업, 웹 검색, 예약 등록, PC 점검을 마칠 때마다 여기에 자동으로 정리됩니다.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onAskSummary('현재 CPU, 메모리 점유율 상위 프로세스와 C 드라이브 여유 공간을 점검해줘.');
                        onClose();
                      }}
                      className="h-8 px-3.5 rounded-full bg-brand text-white text-[11.5px] font-medium hover:bg-[#0066dd] inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Cpu size={12.5} aria-hidden="true" />
                      <span>PC 상태 점검 맡기기</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAskSummary('오늘 내 PC 활동 기록을 분석해서 깔끔하게 요약해줘.');
                        onClose();
                      }}
                      className="h-8 px-3.5 rounded-full border border-base-200 dark:border-white/[0.12] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-white/[0.06] text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Sparkles size={12.5} aria-hidden="true" />
                      <span>오늘 PC 활동 요약 맡기기</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {activity.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-3 transition-colors ${
                        item.read
                          ? 'border-base-200/70 dark:border-white/[0.06] bg-base-0 dark:bg-white/[0.025]'
                          : 'border-brand/30 bg-brand/[0.045] dark:bg-brand/[0.1]'
                      }`}
                    >
                      {renderActivityBadge(item.kind, item.status)}
                      <div className="min-w-0 flex-1 space-y-0.5 pt-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold text-base-900 dark:text-base-100 truncate">
                            {item.title}
                          </span>
                          <span className="text-[10.5px] text-base-400 tabular shrink-0">
                            {formatRelativeTime(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-base-600 dark:text-base-300 break-words">
                          {item.summary}
                        </p>
                      </div>
                      {!item.read && (
                        <span
                          className="mt-2 size-2 rounded-full bg-brand shrink-0"
                          aria-label="읽지 않음"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'schedules' && (
            <div className="anim-tab space-y-5">
              {/* Natural-language Pokat delegation bar (no manual cron form) */}
              <form
                onSubmit={submitSchedulePrompt}
                className="rounded-2xl border border-base-200/85 dark:border-white/[0.09] bg-base-50/75 dark:bg-white/[0.035] p-2.5 flex items-center gap-2 focus-within:border-brand/50 transition-colors"
              >
                <Sparkles size={15} className="ms-1.5 text-brand shrink-0" aria-hidden="true" />
                <input
                  value={scheduleInput}
                  onChange={(e) => setScheduleInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  }}
                  placeholder="포켓에게 맡길 알림이나 반복 작업을 말해보세요 (예: 매일 아침 9시 브리핑)"
                  aria-label="포켓에게 맡길 예약 내용"
                  className="no-focus-ring flex-1 min-w-0 bg-transparent text-[12.5px] text-base-900 dark:text-white placeholder:text-base-400 dark:placeholder:text-base-500"
                />
                <button
                  type="submit"
                  disabled={!scheduleInput.trim()}
                  className="h-8 px-3 rounded-xl bg-brand text-white text-[11.5px] font-medium inline-flex items-center gap-1 hover:bg-[#0066dd] disabled:opacity-40 shrink-0 transition-colors"
                >
                  <span>포켓에게 맡기기</span>
                  <ArrowUp size={12.5} aria-hidden="true" />
                </button>
              </form>

              {/* Active schedules managed by Pokat */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-semibold text-base-800 dark:text-base-200">
                    포켓이 관리 중인 예약
                  </h3>
                  <span className="text-[11px] text-base-400 tabular">
                    {activeRoutineCount}개 활성
                  </span>
                </div>

                {routines.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-base-200 dark:border-white/[0.08] py-6 px-4 text-center text-[11.5px] text-base-500 dark:text-base-400">
                    아직 등록된 예약이 없습니다. 위 입력란이나 대화로 요청하면 포켓이 알아서 등록하고 관리합니다.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {routines.map((r) => (
                      <div
                        key={r.id}
                        className={`rounded-xl border px-3.5 py-3 flex items-start justify-between gap-3 transition-colors ${
                          r.enabled
                            ? 'border-base-200/85 dark:border-white/[0.08] bg-base-0 dark:bg-white/[0.03]'
                            : 'border-base-100 dark:border-white/[0.05] bg-base-50/70 dark:bg-white/[0.015] opacity-70'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] font-semibold text-base-900 dark:text-white truncate">
                              {r.name}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-brand/10 text-brand text-[10.5px] font-medium inline-flex items-center gap-1 tabular">
                              <Clock size={10} aria-hidden="true" />
                              {formatScheduleLabel(r)}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-base-600 dark:text-base-300 truncate">
                            {r.prompt}
                          </p>
                          {(r.lastSummary || (r.runCount ?? 0) > 0) && (
                            <p className="text-[10.5px] text-base-400 truncate tabular">
                              실행 {r.runCount ?? 0}회
                              {r.lastSummary ? ` (${r.lastSummary})` : ''}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={r.enabled}
                            aria-label={`${r.name} ${r.enabled ? '일시 중지' : '재개'}`}
                            onClick={() =>
                              onSaveRoutines(
                                routines.map((x) =>
                                  x.id === r.id ? { ...x, enabled: !x.enabled } : x,
                                ),
                              )
                            }
                            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                              r.enabled ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
                            }`}
                          >
                            <span
                              className={`block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                r.enabled ? 'translate-x-[19px]' : 'translate-x-[3px]'
                              }`}
                            />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onRunRoutineNow(r);
                              onClose();
                            }}
                            title="지금 실행"
                            aria-label={`${r.name} 지금 실행`}
                            className="size-7 rounded-lg border border-base-200 dark:border-white/[0.09] flex items-center justify-center text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-white/[0.07]"
                          >
                            <Play size={11} aria-hidden="true" />
                          </button>

                          {confirmId === r.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmId(null);
                                onSaveRoutines(routines.filter((x) => x.id !== r.id));
                              }}
                              className="h-7 px-2 rounded-lg bg-red-600 text-white text-[11px] font-medium"
                            >
                              삭제
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`${r.name} 예약 삭제`}
                              onClick={() => setConfirmId(r.id)}
                              className="size-7 rounded-lg flex items-center justify-center text-base-400 hover:bg-red-500/10 hover:text-red-500"
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* One-click suggested automations */}
              {availableSuggestions.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  <h3 className="text-[12px] font-semibold text-base-800 dark:text-base-200">
                    포켓 추천 자동화
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {availableSuggestions.map((preset) => (
                      <div
                        key={preset.name}
                        className="rounded-xl border border-base-200/80 dark:border-white/[0.07] bg-base-50/60 dark:bg-white/[0.025] p-3 flex flex-col justify-between gap-2.5"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12.5px] font-semibold text-base-900 dark:text-white truncate">
                              {preset.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md bg-base-200/65 dark:bg-white/[0.08] text-[10px] font-medium text-base-600 dark:text-base-300 shrink-0 tabular">
                              {preset.cadence}
                            </span>
                          </div>
                          <p className="text-[11px] leading-snug text-base-500 dark:text-base-400">
                            {preset.description}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addPreset(preset)}
                          className="h-7 w-full rounded-lg border border-base-200 dark:border-white/[0.1] bg-base-0 dark:bg-white/[0.04] hover:border-brand/50 hover:text-brand text-[11px] font-medium text-base-800 dark:text-base-200 inline-flex items-center justify-center gap-1 transition-colors"
                        >
                          <Plus size={11.5} aria-hidden="true" />
                          <span>맡기기</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'history' && (
            <div className="anim-tab space-y-4">
              <div className="rounded-xl border border-base-200/80 dark:border-white/[0.07] bg-base-50/70 dark:bg-white/[0.03] px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-base-900 dark:text-white">
                    로컬 PC 활동 기록
                  </p>
                  <p className="text-[11px] text-base-500 dark:text-base-400">
                    내 PC 로컬에만 저장되며 비밀번호 및 시크릿 창은 자동 제외됩니다.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={computerHistoryEnabled}
                  aria-label="로컬 PC 활동 기록 켜기 또는 끄기"
                  onClick={() => onToggleComputerHistory(!computerHistoryEnabled)}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                    computerHistoryEnabled ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
                  }`}
                >
                  <span
                    className={`block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                      computerHistoryEnabled ? 'translate-x-[19px]' : 'translate-x-[3px]'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {[6, 24, 72].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHistoryHours(h)}
                      className={`h-7 px-2.5 rounded-full text-[11px] font-medium transition-colors tabular ${
                        historyHours === h
                          ? 'bg-base-900 text-base-0 dark:bg-white dark:text-base-950'
                          : 'bg-base-100 dark:bg-white/[0.06] text-base-600 dark:text-base-300 hover:bg-base-200 dark:hover:bg-white/[0.1]'
                      }`}
                    >
                      최근 {h}시간
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onAskSummary('오늘 내 PC 활동 기록을 분석해서 깔끔하게 요약해줘');
                      onClose();
                    }}
                    className="h-7 px-3 rounded-full bg-brand/12 hover:bg-brand/20 text-brand text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                  >
                    <Sparkles size={11.5} aria-hidden="true" />
                    <span>포켓에게 요약 맡기기</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await window.pokat.clearPcHistory();
                      setHistory(await window.pokat.getPcHistory({ hours: historyHours }));
                    }}
                    className="h-7 px-2.5 rounded-full border border-base-200 dark:border-white/[0.1] text-[11px] text-base-500 hover:bg-base-100 dark:hover:bg-white/[0.06]"
                  >
                    기록 비우기
                  </button>
                </div>
              </div>

              {!history || history.entries.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-base-200 dark:border-white/[0.08] py-10 px-4 text-center space-y-1">
                  <p className="text-xs font-medium text-base-700 dark:text-base-300">
                    기록된 PC 활동이 없습니다
                  </p>
                  <p className="text-[11px] text-base-500 dark:text-base-400">
                    {computerHistoryEnabled
                      ? '다른 앱을 사용하시면 활성 창 시간이 여기에 자동으로 정리됩니다.'
                      : '위 스위치를 켜면 로컬에서 작업 맥락을 자동으로 기억합니다.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-medium text-base-500 dark:text-base-400">
                        상위 사용 앱
                      </span>
                      <span className="text-[11px] text-base-400 tabular">
                        총 {formatDuration(history.totalTrackedSec)}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {history.topApps.slice(0, 6).map((app) => {
                        const pct = Math.max(4, Math.round((app.totalSec / maxAppSec) * 100));
                        return (
                          <div key={app.appName} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-base-800 dark:text-base-200 truncate">
                                {app.appName}
                              </span>
                              <span className="text-[11px] text-base-500 tabular">
                                {formatDuration(app.totalSec)} ({app.sessions}회)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-base-100 dark:bg-white/[0.07] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-brand"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-base-100 dark:border-white/[0.07] space-y-1.5">
                    <span className="block text-[11.5px] font-medium text-base-500 dark:text-base-400">
                      최근 작업 타임라인
                    </span>
                    <div className="divide-y divide-base-100 dark:divide-white/[0.06]">
                      {history.entries.slice(0, 20).map((entry) => (
                        <div
                          key={entry.id}
                          className="py-2 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="block text-xs font-medium text-base-800 dark:text-base-200 truncate">
                              {entry.appName}
                            </span>
                            <span className="block text-[11px] text-base-500 dark:text-base-400 truncate">
                              {entry.windowTitle}
                            </span>
                          </div>
                          <div className="text-right shrink-0 tabular">
                            <span className="block text-[11px] font-medium text-base-600 dark:text-base-300">
                              {formatDuration(entry.durationSec)}
                            </span>
                            <span className="block text-[10px] text-base-400">
                              {formatRelativeTime(entry.endedAt)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
