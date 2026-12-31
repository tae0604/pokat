import React, { useEffect, useId, useRef, useState } from 'react';
import type { AgentStatusState } from '../../shared/types';

export type MascotState = AgentStatusState | 'streaming' | 'done';

interface PokatMascotProps {
  size?: number;
  state?: MascotState;
  float?: boolean;
  animateIdle?: boolean;
  trackCursor?: boolean;
  glow?: boolean;
  className?: string;
}

const MASCOT_BODY_PATH =
  'M61.4573 5.96501C89.9798 3.19681 110.002 21.8188 115.811 45.3456C124.056 51.5963 130.199 60.4012 129.357 69.8842C129.097 79.3105 121.455 85.34 113.492 81.9998C109.779 98.2247 98.4597 108.725 84.9022 108.278C78.4428 108.318 75.2494 105.69 71.1749 106.085C67.1003 106.481 64.472 109.674 58.1256 110.877C44.9069 113.923 31.7789 105.796 25.0146 90.5874C17.8429 95.3965 9.18534 90.949 7.11704 81.7487C4.46682 72.6048 8.80137 62.7828 15.6905 55.0633C16.8667 30.8584 32.9346 8.73341 61.4573 5.96501Z';

const MASCOT_LEFT_EYE_PATH =
  'M53.2357 51.4191C51.4677 51.5907 50.1733 53.1627 50.3447 54.9307L51.2486 64.2443C51.4203 66.0125 52.993 67.3069 54.7612 67.1353C56.5292 66.9636 57.8238 65.3909 57.6521 63.6228L56.7482 54.3091C56.5763 52.5413 55.0037 51.2476 53.2357 51.4191Z';

const MASCOT_RIGHT_EYE_PATH =
  'M78.2656 48.9897C76.4978 49.1616 75.2041 50.7333 75.3755 52.5012L76.2795 61.8148C76.4511 63.5828 78.023 64.8773 79.791 64.7059C81.5591 64.5343 82.8536 62.9616 82.682 61.1934L81.778 51.8798C81.6062 50.1118 80.0336 48.8181 78.2656 48.9897Z';

function isActiveState(s: MascotState): boolean {
  return (
    s === 'loading_model' ||
    s === 'thinking' ||
    s === 'working' ||
    s === 'streaming' ||
    s === 'approval'
  );
}

export const PokatMascot: React.FC<PokatMascotProps> = ({
  size = 32,
  state = 'idle',
  float = false,
  animateIdle = false,
  trackCursor = false,
  glow = false,
  className = '',
}) => {
  const rawId = useId();
  const gradId = `pokat-mascot-grad-${rawId.replace(/:/g, '')}`;
  const height = Math.round((116 / 133) * size);
  const svgRef = useRef<SVGSVGElement>(null);
  const eyeTrackRef = useRef<SVGGElement>(null);

  const prevStateRef = useRef<MascotState>(state);
  const [justFinished, setJustFinished] = useState(false);

  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;
    if (isActiveState(prev) && state === 'idle') {
      setJustFinished(true);
      const timer = window.setTimeout(() => setJustFinished(false), 680);
      return () => window.clearTimeout(timer);
    }
    if (state !== 'idle' && justFinished) {
      setJustFinished(false);
    }
    return undefined;
  }, [state]);

  const effectiveState: MascotState = justFinished && state === 'idle' ? 'done' : state;

  useEffect(() => {
    if (!trackCursor || effectiveState !== 'idle') {
      if (eyeTrackRef.current) {
        eyeTrackRef.current.style.transform = 'translate(0px, 0px)';
      }
      return undefined;
    }

    let rafId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const applyLook = () => {
      rafId = null;
      const svg = svgRef.current;
      const trackEl = eyeTrackRef.current;
      if (!svg || !trackEl) return;
      const rect = svg.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = lastX - cx;
      const dy = lastY - cy;
      const dist = Math.hypot(dx, dy);
      const maxRange = 280;
      const scale = dist > 0 ? Math.min(1, dist / maxRange) : 0;
      const nx = dist > 0 ? (dx / dist) * scale : 0;
      const ny = dist > 0 ? (dy / dist) * scale : 0;
      trackEl.style.transform = `translate(${(nx * 3.8).toFixed(2)}px, ${(ny * 2.6).toFixed(2)}px)`;
    };

    const onMouseMove = (e: MouseEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(applyLook);
      }
    };

    const onMouseLeave = () => {
      if (eyeTrackRef.current) {
        eyeTrackRef.current.style.transform = 'translate(0px, 0px)';
      }
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [trackCursor, effectiveState]);

  let bodyAnimClass = 'is-idle';
  let eyesGroupClass = '';
  let eyesBlink = false;

  switch (effectiveState) {
    case 'loading_model':
      bodyAnimClass = 'pokat-m-thinking';
      eyesGroupClass = 'pokat-e-thinking';
      break;
    case 'thinking':
      bodyAnimClass = 'pokat-m-thinking';
      eyesGroupClass = 'pokat-e-thinking';
      break;
    case 'working':
      bodyAnimClass = 'pokat-m-working';
      eyesGroupClass = 'pokat-e-working';
      break;
    case 'streaming':
      bodyAnimClass = 'pokat-m-streaming';
      eyesGroupClass = 'pokat-e-streaming';
      break;
    case 'approval':
      bodyAnimClass = 'pokat-m-approval';
      eyesGroupClass = 'pokat-e-approval';
      eyesBlink = true;
      break;
    case 'done':
      bodyAnimClass = 'pokat-m-done';
      eyesGroupClass = 'pokat-e-done';
      break;
    case 'error':
      bodyAnimClass = 'pokat-m-error';
      eyesGroupClass = 'pokat-e-error';
      break;
    default:
      if (float) {
        bodyAnimClass = 'is-idle pokat-m-float';
        eyesBlink = true;
      } else if (animateIdle) {
        bodyAnimClass = 'is-idle';
        eyesBlink = true;
      }
      break;
  }

  const svgNode = (
    <svg
      ref={svgRef}
      viewBox="0 0 133 116"
      width={size}
      height={height}
      fill="none"
      aria-hidden="true"
      className={`pokat-mascot-svg relative overflow-visible shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: 'var(--pokat-mascot-top)' }} />
          <stop offset="68%" style={{ stopColor: 'var(--pokat-mascot-mid)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--pokat-mascot-bottom)' }} />
        </linearGradient>
      </defs>
      <g
        className={`pokat-mascot-body ${bodyAnimClass}`}
        style={{ transformOrigin: '66.5px 60px' }}
      >
        <path
          d={MASCOT_BODY_PATH}
          fill={`url(#${gradId})`}
          stroke="var(--pokat-mascot-stroke)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <g
          className={`pokat-mascot-eyes ${eyesGroupClass}`}
          style={{ transformOrigin: '66px 58px' }}
        >
          <g
            ref={eyeTrackRef}
            style={{ transition: 'transform 110ms ease-out', willChange: 'transform' }}
          >
            <g
              className={`pokat-mascot-eye-l ${eyesBlink ? 'pokat-e-blink' : ''}`}
              style={{ transformOrigin: '54px 59px' }}
            >
              <path d={MASCOT_LEFT_EYE_PATH} fill="var(--pokat-mascot-eye)" />
            </g>
            <g
              className={`pokat-mascot-eye-r ${eyesBlink ? 'pokat-e-blink' : ''}`}
              style={{ transformOrigin: '79px 57px' }}
            >
              <path d={MASCOT_RIGHT_EYE_PATH} fill="var(--pokat-mascot-eye)" />
            </g>
          </g>
        </g>
      </g>
    </svg>
  );

  if (!glow) return svgNode;

  return (
    <span className="relative inline-flex items-center justify-center shrink-0">
      <span
        aria-hidden="true"
        className={`pokat-mascot-glow ${isActiveState(effectiveState) ? 'is-active' : ''}`}
      />
      {svgNode}
    </span>
  );
};
