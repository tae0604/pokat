import React, { useEffect, useState } from 'react';
import { ChevronDown, Play, Plus, Trash2, X } from 'lucide-react';
import type { PokatRoutine } from '../../shared/types';

interface RoutinesModalProps {
  routines: PokatRoutine[];
  onSave: (next: PokatRoutine[]) => void;
  onRunNow: (routine: PokatRoutine) => void;
  onClose: () => void;
}

const INPUT_CLS =
  'h-9 px-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500';

export const RoutinesModal: React.FC<RoutinesModalProps> = ({
  routines,
  onSave,
  onRunNow,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<'interval' | 'daily'>('interval');
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [dailyTime, setDailyTime] = useState('09:00');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !prompt.trim()) return;
    const item: PokatRoutine = {
      id: `rt_${Date.now()}`,
      name: name.trim(),
      prompt: prompt.trim(),
      enabled: true,
      createdAt: Date.now(),
      schedule:
        kind === 'interval'
          ? { kind: 'interval', intervalMinutes: Math.max(1, intervalMinutes) }
          : { kind: 'daily', dailyTime },
      enableTerminal: true,
      enableComputerUse: false,
    };
    onSave([...routines, item]);
    setName('');
    setPrompt('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pokat-routines-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="anim-backdrop fixed inset-0 z-50 bg-black/40 dark:bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="anim-modal w-[min(560px,calc(100vw-40px))] max-h-[calc(100vh-56px)] rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-900 shadow-2xl flex flex-col overflow-hidden">
        <div className="h-12 shrink-0 px-5 flex items-center justify-between border-b border-base-100 dark:border-base-850/60">
          <h2 id="pokat-routines-title" className="text-sm font-semibold text-base-900 dark:text-base-100">
            예약 작업
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="예약 창 닫기"
            className="size-7 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:hover:bg-base-850 dark:hover:text-base-100"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <form onSubmit={add} className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="routine-name" className="block text-xs text-base-700 dark:text-base-300">
                예약 이름
              </label>
              <input
                id="routine-name"
                name="routineName"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="예: 오전 시스템 상태 요약"
                className={`${INPUT_CLS} w-full`}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="routine-prompt" className="block text-xs text-base-700 dark:text-base-300">
                실행할 작업 지시
              </label>
              <textarea
                id="routine-prompt"
                name="routinePrompt"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="예: 디스크 여유 공간과 메모리 점유율 상위 프로세스를 정리해줘"
                className="w-full p-2.5 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 resize-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="relative inline-flex items-center">
                <select
                  aria-label="반복 주기 종류"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as 'interval' | 'daily')}
                  className="appearance-none h-9 ps-3 pe-8 rounded-xl border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850 hover:border-base-300 dark:hover:border-base-600 text-xs text-base-900 dark:text-base-100 transition-colors cursor-pointer"
                >
                  <option value="interval">분 단위 반복</option>
                  <option value="daily">매일 지정 시각</option>
                </select>
                <ChevronDown
                  size={13}
                  className="pointer-events-none absolute right-2.5 text-base-400"
                  aria-hidden="true"
                />
              </span>

              {kind === 'interval' ? (
                <input
                  type="number"
                  name="intervalMinutes"
                  inputMode="numeric"
                  aria-label="반복 간격(분)"
                  min={1}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value) || 60)}
                  className={`${INPUT_CLS} w-24 tabular`}
                />
              ) : (
                <input
                  type="time"
                  name="dailyTime"
                  aria-label="매일 실행 시각"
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
                <span>예약 추가</span>
              </button>
            </div>
          </form>

          <div className="border-t border-base-100 dark:border-base-850 pt-3">
            {routines.length === 0 ? (
              <div className="py-6 text-center text-xs text-base-400">
                등록된 예약 작업이 없습니다. 트레이 상주 중 자동으로 실행됩니다.
              </div>
            ) : (
              <div className="divide-y divide-base-100 dark:divide-base-850">
                {routines.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 py-3">
                    <label className="flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={(e) =>
                          onSave(
                            routines.map((x) =>
                              x.id === r.id ? { ...x, enabled: e.target.checked } : x,
                            ),
                          )
                        }
                        className="mt-1 accent-brand"
                      />
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium text-base-900 dark:text-base-100 truncate">
                          {r.name}
                        </span>
                        <span className="block text-[11px] text-base-500 truncate tabular">
                          {r.schedule.kind === 'interval'
                            ? `${r.schedule.intervalMinutes}분마다`
                            : `매일 ${r.schedule.dailyTime}`}
                          {' - '}
                          {r.prompt}
                        </span>
                      </span>
                    </label>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onRunNow(r);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-full border border-base-200 dark:border-base-700 inline-flex items-center gap-1 text-[11px] font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
                      >
                        <Play size={11} aria-hidden="true" />
                        <span>실행</span>
                      </button>

                      {confirmId === r.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmId(null);
                              onSave(routines.filter((x) => x.id !== r.id));
                            }}
                            className="px-2 py-1 rounded-md bg-red-600 text-white text-[11px] font-medium"
                          >
                            삭제 확인
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="px-2 py-1 rounded-md text-[11px] text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                          >
                            취소
                          </button>
                        </>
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
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
