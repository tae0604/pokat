import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  CalendarCheck,
  CheckCheck,
  ChevronDown,
  Clock,
  Cpu,
  History,
  Pause,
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

const INPUT_CLS =
  'h-9 px-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500';

const QUICK_PRESETS: Array<{
  label: string;
  name: string;
  prompt: string;
  kind: 'once' | 'interval' | 'daily' | 'weekly';
  inMinutes?: number;
  intervalMinutes?: number;
  dailyTime?: string;
  daysOfWeek?: number[];
}> = [
  {
    label: '매일 아침 브리핑 (09:00)',
    name: '아침 데일리 브리핑',
    prompt: '오늘 날짜의 날씨, 주요 뉴스, 내 PC 상태를 간단히 정리해줘.',
    kind: 'daily',
    dailyTime: '09:00',
  },
  {
    label: '30분 뒤 스트레칭 알림',
    name: '스트레칭 알림',
    prompt: '잠깐 일어나서 스트레칭하고 물 한 잔 마시라고 친근하게 알려줘.',
    kind: 'once',
    inMinutes: 30,
  },
  {
    label: '60분마다 PC 상태 점검',
    name: 'PC 상태 점검',
    prompt: '디스크 여유 공간과 메모리 점유율 상위 프로세스를 간단히 점검해줘.',
    kind: 'interval',
    intervalMinutes: 60,
  },
  {
    label: '매주 월요일 폴더 정리',
    name: '다운로드 폴더 정리 점검',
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
      return `한 번 (${new Date(s.runAt).toLocaleString('ko-KR', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })})`;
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

function renderActivityIcon(kind: DotActivityItem['kind']) {
  switch (kind) {
    case 'health':
      return <Cpu size={14} className="text-amber-500" aria-hidden="true" />;
    case 'briefing':
      return <Sparkles size={14} className="text-brand" aria-hidden="true" />;
    case 'reminder':
      return <Bell size={14} className="text-emerald-500" aria-hidden="true" />;
    case 'turn':
      return <Activity size={14} className="text-base-500" aria-hidden="true" />;
    default:
      return <CalendarCheck size={14} className="text-brand" aria-hidden="true" />;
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
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<'once' | 'interval' | 'daily' | 'weekly'>('once');
  const [inMinutes, setInMinutes] = useState(30);
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [dailyTime, setDailyTime] = useState('09:00');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 3, 5]);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [history, setHistory] = useState<PcHistoryResult | null>(null);
  const [historyHours, setHistoryHours] = useState(24);

  const unreadCount = activity.reduce((acc, item) => acc + (item.read ? 0 : 1), 0);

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

  const toggleDay = (day: number) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const addPreset = (preset: (typeof QUICK_PRESETS)[number]) => {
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

  const addRoutine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !prompt.trim()) return;
    const now = Date.now();
    const item: PokatRoutine = {
      id: `rt_${now}`,
      name: name.trim(),
      prompt: prompt.trim(),
      enabled: true,
      createdAt: now,
      runCount: 0,
      notifyOnComplete: true,
      schedule:
        kind === 'once'
          ? { kind: 'once', runAt: now + Math.max(1, inMinutes) * 60_000 }
          : kind === 'interval'
            ? { kind: 'interval', intervalMinutes: Math.max(1, intervalMinutes) }
            : kind === 'weekly'
              ? { kind: 'weekly', dailyTime, daysOfWeek }
              : { kind: 'daily', dailyTime },
      enableTerminal: true,
      enableComputerUse: false,
    };
    onSaveRoutines([item, ...routines]);
    setName('');
    setPrompt('');
  };

  const maxAppSec = Math.max(
    1,
    ...(history?.topApps.map((a) => a.totalSec) ?? [1]),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pokat-dot-activity-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="anim-backdrop fixed inset-0 z-50 bg-black/40 dark:bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="anim-modal w-[min(640px,calc(100vw-32px))] h-[min(640px,calc(100vh-48px))] rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-13 shrink-0 px-5 flex items-center justify-between gap-3 border-b border-base-100 dark:border-base-850/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2
              id="pokat-dot-activity-title"
              className="text-sm font-semibold text-base-900 dark:text-base-100 truncate"
            >
              Dot 활동 및 예약
            </h2>
            <button
              type="button"
              onClick={() => onToggleDotPaused(!dotPaused)}
              className={`h-6 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors shrink-0 ${
                dotPaused
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                  : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
              }`}
              aria-label={dotPaused ? 'Dot 백그라운드 활동 재개' : 'Dot 백그라운드 활동 일시 중지'}
            >
              <span
                className={`size-1.5 rounded-full ${
                  dotPaused ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                aria-hidden="true"
              />
              <span>{dotPaused ? '일시 중지됨' : '활성'}</span>
              {dotPaused ? <Play size={10} aria-hidden="true" /> : <Pause size={10} aria-hidden="true" />}
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Dot 활동 및 예약 창 닫기"
            className="size-7 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:hover:bg-base-850 dark:hover:text-base-100"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Segmented tabs */}
        <div className="shrink-0 px-5 pt-3 pb-2 border-b border-base-100 dark:border-base-850/60">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-base-100/80 dark:bg-base-850">
            <button
              type="button"
              onClick={() => setTab('activity')}
              className={`h-8 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                tab === 'activity'
                  ? 'bg-base-0 dark:bg-base-900 text-base-900 dark:text-base-50 shadow-xs'
                  : 'text-base-500 hover:text-base-800 dark:text-base-400 dark:hover:text-base-200'
              }`}
            >
              <Activity size={13} aria-hidden="true" />
              <span>활동 피드</span>
              {unreadCount > 0 && (
                <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-brand text-white text-[10px] font-semibold inline-flex items-center justify-center tabular">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('schedules')}
              className={`h-8 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                tab === 'schedules'
                  ? 'bg-base-0 dark:bg-base-900 text-base-900 dark:text-base-50 shadow-xs'
                  : 'text-base-500 hover:text-base-800 dark:text-base-400 dark:hover:text-base-200'
              }`}
            >
              <CalendarCheck size={13} aria-hidden="true" />
              <span>예약 및 리마인더</span>
              {routines.length > 0 && (
                <span className="text-[10.5px] text-base-400 tabular">{routines.length}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('history')}
              className={`h-8 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                tab === 'history'
                  ? 'bg-base-0 dark:bg-base-900 text-base-900 dark:text-base-50 shadow-xs'
                  : 'text-base-500 hover:text-base-800 dark:text-base-400 dark:hover:text-base-200'
              }`}
            >
              <History size={13} aria-hidden="true" />
              <span>PC 활동 기록</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
          {tab === 'activity' && (
            <div className="anim-tab space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-base-500 dark:text-base-400">
                  최근 백그라운드 실행, 리마인더, 선제 감지 내역입니다.
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="h-7 px-2.5 rounded-lg border border-base-200 dark:border-base-700 inline-flex items-center gap-1 text-[11px] font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
                    >
                      <CheckCheck size={12} aria-hidden="true" />
                      <span>모두 읽음</span>
                    </button>
                  )}
                  {activity.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearActivity}
                      className="h-7 px-2.5 rounded-lg text-[11px] font-medium text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                    >
                      비우기
                    </button>
                  )}
                </div>
              </div>

              {activity.length === 0 ? (
                <div className="py-14 text-center space-y-1.5">
                  <p className="text-xs font-medium text-base-600 dark:text-base-300">
                    아직 기록된 활동이 없습니다
                  </p>
                  <p className="text-[11px] text-base-400">
                    예약 작업이 실행되거나 PC 리소스 이상이 감지되면 이곳에 모입니다.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {activity.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-3 transition-colors ${
                        item.read
                          ? 'border-base-100 dark:border-base-850 bg-base-0 dark:bg-base-900'
                          : 'border-brand/25 bg-brand/[0.04] dark:bg-brand/10'
                      }`}
                    >
                      <span className="mt-0.5 size-7 rounded-lg bg-base-100/90 dark:bg-base-850 flex items-center justify-center shrink-0">
                        {renderActivityIcon(item.kind)}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate">
                            {item.title}
                          </span>
                          <span className="text-[10.5px] text-base-400 tabular shrink-0">
                            {formatRelativeTime(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11.5px] leading-snug text-base-600 dark:text-base-300 break-words">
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
              {/* Quick presets */}
              <div className="space-y-2">
                <span className="block text-[11px] font-medium text-base-500 dark:text-base-400">
                  빠른 추가
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => addPreset(preset)}
                      className="h-7 px-2.5 rounded-full border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850/80 hover:border-brand/50 hover:text-brand text-[11px] font-medium text-base-700 dark:text-base-200 inline-flex items-center gap-1 transition-colors"
                    >
                      <Plus size={11} aria-hidden="true" />
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Create form */}
              <form
                onSubmit={addRoutine}
                className="rounded-2xl border border-base-200/80 dark:border-base-800 bg-base-50/50 dark:bg-base-850/40 p-3.5 space-y-2.5"
              >
                <input
                  id="routine-name"
                  name="routineName"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="예약 또는 리마인더 이름 (예: 물 마시기)"
                  className={`${INPUT_CLS} w-full`}
                />
                <textarea
                  id="routine-prompt"
                  name="routinePrompt"
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="실행할 지시 (예: 디스크 여유 공간과 메모리 상위 앱을 정리해줘)"
                  className="w-full p-2.5 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 resize-none"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <span className="relative inline-flex items-center">
                    <select
                      aria-label="반복 주기 종류"
                      value={kind}
                      onChange={(e) =>
                        setKind(e.target.value as 'once' | 'interval' | 'daily' | 'weekly')
                      }
                      className="appearance-none h-9 ps-3 pe-8 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 cursor-pointer"
                    >
                      <option value="once">한 번 알림 (몇 분 뒤)</option>
                      <option value="interval">분 단위 반복</option>
                      <option value="daily">매일 지정 시각</option>
                      <option value="weekly">매주 요일 선택</option>
                    </select>
                    <ChevronDown
                      size={13}
                      className="pointer-events-none absolute right-2.5 text-base-400"
                      aria-hidden="true"
                    />
                  </span>

                  {kind === 'once' && (
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label="몇 분 뒤 알림"
                        min={1}
                        max={10080}
                        value={inMinutes}
                        onChange={(e) => setInMinutes(Number(e.target.value) || 30)}
                        className={`${INPUT_CLS} w-20 tabular`}
                      />
                      <span className="text-xs text-base-500">분 뒤</span>
                    </div>
                  )}

                  {kind === 'interval' && (
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label="반복 간격(분)"
                        min={1}
                        value={intervalMinutes}
                        onChange={(e) => setIntervalMinutes(Number(e.target.value) || 60)}
                        className={`${INPUT_CLS} w-20 tabular`}
                      />
                      <span className="text-xs text-base-500">분마다</span>
                    </div>
                  )}

                  {(kind === 'daily' || kind === 'weekly') && (
                    <input
                      type="time"
                      aria-label="실행 시각"
                      value={dailyTime}
                      onChange={(e) => setDailyTime(e.target.value)}
                      className={`${INPUT_CLS} tabular`}
                    />
                  )}

                  <span className="flex-1" />
                  <button
                    type="submit"
                    disabled={!name.trim() || !prompt.trim()}
                    className="h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90 disabled:opacity-40"
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>등록</span>
                  </button>
                </div>

                {kind === 'weekly' && (
                  <div className="flex items-center gap-1 pt-0.5">
                    {DAY_LABELS.map((label, idx) => {
                      const active = daysOfWeek.includes(idx);
                      return (
                        <button
                          key={label}
                          type="button"
                          onClick={() => toggleDay(idx)}
                          aria-pressed={active}
                          className={`size-7 rounded-full text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-brand text-white'
                              : 'bg-base-100 dark:bg-base-800 text-base-600 dark:text-base-300 hover:bg-base-200 dark:hover:bg-base-700'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </form>

              {/* Schedule list */}
              <div className="space-y-2">
                {routines.length === 0 ? (
                  <div className="py-6 text-center text-xs text-base-400">
                    등록된 예약 작업이 없습니다. 대화로 &ldquo;30분 뒤 알려줘&rdquo;라고 말해도 바로 등록됩니다.
                  </div>
                ) : (
                  routines.map((r) => (
                    <div
                      key={r.id}
                      className={`rounded-xl border px-3.5 py-3 flex items-start justify-between gap-3 ${
                        r.enabled
                          ? 'border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-900'
                          : 'border-base-100 dark:border-base-850 bg-base-50/70 dark:bg-base-850/35 opacity-75'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13px] font-medium text-base-900 dark:text-base-100 truncate">
                            {r.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium ${
                              r.enabled
                                ? 'bg-brand/10 text-brand'
                                : 'bg-base-200/80 dark:bg-base-800 text-base-500 dark:text-base-400'
                            }`}
                          >
                            {r.enabled ? '활성' : '일시 중지'}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-base-500 tabular">
                            <Clock size={10.5} aria-hidden="true" />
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

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onSaveRoutines(
                              routines.map((x) =>
                                x.id === r.id ? { ...x, enabled: !x.enabled } : x,
                              ),
                            )
                          }
                          title={r.enabled ? '일시 중지' : '재개'}
                          aria-label={`${r.name} ${r.enabled ? '일시 중지' : '재개'}`}
                          className="h-7 px-2 rounded-lg border border-base-200 dark:border-base-700 inline-flex items-center gap-1 text-[11px] font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
                        >
                          {r.enabled ? (
                            <Pause size={11} aria-hidden="true" />
                          ) : (
                            <Play size={11} aria-hidden="true" />
                          )}
                          <span>{r.enabled ? '중지' : '재개'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onRunRoutineNow(r);
                            onClose();
                          }}
                          title="지금 실행"
                          aria-label={`${r.name} 지금 실행`}
                          className="size-7 rounded-lg border border-base-200 dark:border-base-700 flex items-center justify-center text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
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
                            확인
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`${r.name} 예약 삭제`}
                            onClick={() => setConfirmId(r.id)}
                            className="size-7 rounded-lg flex items-center justify-center text-base-400 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="anim-tab space-y-4">
              <div className="rounded-xl border border-base-200/80 dark:border-base-800 bg-base-50/70 dark:bg-base-850/50 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-base-900 dark:text-base-100">
                    로컬 PC 활동 기록
                  </p>
                  <p className="text-[11px] text-base-500 dark:text-base-400">
                    이 기록은 내 PC 로컬에만 저장되며 비밀번호 및 시크릿 창은 자동 제외됩니다.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={computerHistoryEnabled}
                  aria-label="로컬 PC 활동 기록 켜기 또는 끄기"
                  onClick={() => onToggleComputerHistory(!computerHistoryEnabled)}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                    computerHistoryEnabled ? 'bg-brand' : 'bg-base-300 dark:bg-base-700'
                  }`}
                >
                  <span
                    className={`block size-3.5 rounded-full bg-white transition-transform ${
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
                          ? 'bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950'
                          : 'bg-base-100 dark:bg-base-850 text-base-600 dark:text-base-300 hover:bg-base-200 dark:hover:bg-base-800'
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
                    className="h-7 px-3 rounded-full bg-brand/10 hover:bg-brand/18 text-brand text-[11px] font-medium inline-flex items-center gap-1"
                  >
                    <Sparkles size={11.5} aria-hidden="true" />
                    <span>오늘 활동 AI 요약</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await window.pokat.clearPcHistory();
                      setHistory(await window.pokat.getPcHistory({ hours: historyHours }));
                    }}
                    className="h-7 px-2.5 rounded-full border border-base-200 dark:border-base-700 text-[11px] text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                  >
                    기록 비우기
                  </button>
                </div>
              </div>

              {!history || history.entries.length === 0 ? (
                <div className="py-12 text-center space-y-1">
                  <p className="text-xs font-medium text-base-600 dark:text-base-300">
                    기록된 PC 활동이 없습니다
                  </p>
                  <p className="text-[11px] text-base-400">
                    {computerHistoryEnabled
                      ? '다른 앱을 사용하시면 활성 창 시간이 여기에 정리됩니다.'
                      : '위 스위치를 켜면 로컬에서 작업 맥락을 자동으로 기억합니다.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-base-500 dark:text-base-400">
                        상위 사용 앱
                      </span>
                      <span className="text-[11px] text-base-400 tabular">
                        총 {formatDuration(history.totalTrackedSec)}
                      </span>
                    </div>
                    <div className="space-y-1.5">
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
                            <div className="h-1.5 rounded-full bg-base-100 dark:bg-base-850 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-brand/85"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-base-100 dark:border-base-850 space-y-2">
                    <span className="block text-[11px] font-medium text-base-500 dark:text-base-400">
                      최근 작업 타임라인
                    </span>
                    <div className="divide-y divide-base-100 dark:divide-base-850">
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
