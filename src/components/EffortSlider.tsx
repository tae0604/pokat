import React, { useRef, useState } from 'react';
import { EFFORT_LABELS, type ReasoningEffort } from '../../shared/types';

interface EffortSliderProps {
  value: ReasoningEffort;
  onChange: (next: ReasoningEffort) => void;
}

const STEPS: ReasoningEffort[] = ['instant', 'low', 'medium', 'high'];
const STOP_RATIOS = [0, 1 / 3, 2 / 3, 1] as const;

function ratioToStep(ratio: number): ReasoningEffort {
  if (ratio < 1 / 6) return 'instant';
  if (ratio < 0.5) return 'low';
  if (ratio < 5 / 6) return 'medium';
  return 'high';
}

export const EffortSlider: React.FC<EffortSliderProps> = ({ value, onChange }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  const stepIndex = Math.max(0, STEPS.indexOf(value));
  const settledRatio = stepIndex / (STEPS.length - 1);
  const ratio = dragging && dragRatio !== null ? dragRatio : settledRatio;

  const getRatioFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return settledRatio;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.width - 26);
    return Math.max(0, Math.min(1, (clientX - rect.left - 13) / usable));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const nextRatio = getRatioFromClientX(e.clientX);
    setDragging(true);
    setDragRatio(nextRatio);
    const nextStep = ratioToStep(nextRatio);
    if (nextStep !== value) onChange(nextStep);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const nextRatio = getRatioFromClientX(e.clientX);
    setDragRatio(nextRatio);
    const nextStep = ratioToStep(nextRatio);
    if (nextStep !== value) onChange(nextStep);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const finalRatio = getRatioFromClientX(e.clientX);
    const nextStep = ratioToStep(finalRatio);
    setDragging(false);
    setDragRatio(null);
    if (nextStep !== value) onChange(nextStep);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onChange(STEPS[Math.max(0, stepIndex - 1)]);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onChange(STEPS[Math.min(STEPS.length - 1, stepIndex + 1)]);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange('instant');
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange('high');
    }
  };

  const transitionTiming = dragging ? 'none' : 'cubic-bezier(0.22, 1, 0.36, 1)';
  const fillTransition = dragging
    ? 'none'
    : `width 240ms ${transitionTiming}, opacity 180ms ease-out`;
  const thumbTransition = dragging
    ? 'transform 120ms ease-out'
    : `left 240ms ${transitionTiming}, transform 150ms ease-out`;

  return (
    <div className="w-full space-y-2">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Reasoning effort"
        aria-valuemin={0}
        aria-valuemax={3}
        aria-valuenow={stepIndex}
        aria-valuetext={EFFORT_LABELS[value]}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={handleKeyDown}
        className="relative w-full h-[26px] rounded-full bg-base-200/90 dark:bg-base-700/75 cursor-pointer select-none touch-none focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 left-0 rounded-full bg-brand"
          style={{
            width: `calc(26px + ${ratio} * (100% - 26px))`,
            opacity: ratio <= 0.02 ? 0 : 1,
            transition: fillTransition,
          }}
        />

        {STOP_RATIOS.map((stopRatio) => {
          const isFilled = ratio > 0.02 && stopRatio <= ratio + 0.01;
          return (
            <span
              key={stopRatio}
              aria-hidden="true"
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-[4.5px] rounded-full z-[1] transition-colors duration-150 ${
                isFilled ? 'bg-white/50' : 'bg-base-400/70 dark:bg-base-400/45'
              }`}
              style={{
                left: `calc(13px + ${stopRatio} * (100% - 26px))`,
              }}
            />
          );
        })}

        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-[2px] size-[22px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.28)] z-[2]"
          style={{
            left: `calc(2px + ${ratio} * (100% - 26px))`,
            transform: dragging ? 'scale(1.06)' : 'scale(1)',
            transition: thumbTransition,
          }}
        />
      </div>

      <div className="w-full flex justify-between px-0.5 text-[11px]">
        {STEPS.map((step) => {
          const active = value === step;
          return (
            <button
              key={step}
              type="button"
              onClick={() => onChange(step)}
              className={`px-1 rounded transition-colors ${
                active
                  ? 'text-base-900 dark:text-base-100 font-medium'
                  : 'text-base-400 dark:text-base-500 hover:text-base-700 dark:hover:text-base-300'
              }`}
            >
              {EFFORT_LABELS[step]}
            </button>
          );
        })}
      </div>
    </div>
  );
};
