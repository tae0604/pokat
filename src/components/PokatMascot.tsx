import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AgentStatusState } from '../../shared/types';

export type MascotState = AgentStatusState | 'streaming' | 'done';

type MoodExpression =
  | 'normal'
  | 'happy'
  | 'excited'
  | 'thinking'
  | 'working'
  | 'approval'
  | 'error'
  | 'sleepy';

type IdleBehavior = 'none' | 'peek_left' | 'peek_right' | 'tilt' | 'hop';

interface MascotParticle {
  id: number;
  kind: 'sparkle' | 'heart';
  x: number;
  y: number;
  rot: number;
  size: number;
  color: string;
  duration: number;
}

interface PokatMascotProps {
  size?: number;
  state?: MascotState;
  float?: boolean;
  animateIdle?: boolean;
  trackCursor?: boolean;
  glow?: boolean;
  interactive?: boolean;
  enableSmokeHook?: boolean;
  className?: string;
}

declare global {
  interface Window {
    __pokatSmokeSpinMascot?: (rotY: number, rotX: number, mood?: string) => void;
  }
}

const MASCOT_BODY_PATH =
  'M61.4573 5.96501C89.9798 3.19681 110.002 21.8188 115.811 45.3456C124.056 51.5963 130.199 60.4012 129.357 69.8842C129.097 79.3105 121.455 85.34 113.492 81.9998C109.779 98.2247 98.4597 108.725 84.9022 108.278C78.4428 108.318 75.2494 105.69 71.1749 106.085C67.1003 106.481 64.472 109.674 58.1256 110.877C44.9069 113.923 31.7789 105.796 25.0146 90.5874C17.8429 95.3965 9.18534 90.949 7.11704 81.7487C4.46682 72.6048 8.80137 62.7828 15.6905 55.0633C16.8667 30.8584 32.9346 8.73341 61.4573 5.96501Z';

const MASCOT_LEFT_EYE_PATH =
  'M53.2357 51.4191C51.4677 51.5907 50.1733 53.1627 50.3447 54.9307L51.2486 64.2443C51.4203 66.0125 52.993 67.3069 54.7612 67.1353C56.5292 66.9636 57.8238 65.3909 57.6521 63.6228L56.7482 54.3091C56.5763 52.5413 55.0037 51.2476 53.2357 51.4191Z';

const MASCOT_RIGHT_EYE_PATH =
  'M78.2656 48.9897C76.4978 49.1616 75.2041 50.7333 75.3755 52.5012L76.2795 61.8148C76.4511 63.5828 78.023 64.8773 79.791 64.7059C81.5591 64.5343 82.8536 62.9616 82.682 61.1934L81.778 51.8798C81.6062 50.1118 80.0336 48.8181 78.2656 48.9897Z';

const SLICE_COUNT = 15;
const MAX_PARTICLES = 14;
const SPARKLE_PATH = 'M12 1.5C12.8 7.5 16.5 11.2 22.5 12C16.5 12.8 12.8 16.5 12 22.5C11.2 16.5 7.5 12.8 1.5 12C7.5 11.2 11.2 7.5 12 1.5Z';
const HEART_PATH = 'M12 20.5C12 20.5 4 15.2 4 9.2C4 6.4 6.2 4.2 8.9 4.2C10.5 4.2 11.5 5 12 6.1C12.5 5 13.5 4.2 15.1 4.2C17.8 4.2 20 6.4 20 9.2C20 15.2 12 20.5 12 20.5Z';

function isActiveState(s: MascotState): boolean {
  return (
    s === 'loading_model' ||
    s === 'thinking' ||
    s === 'working' ||
    s === 'streaming' ||
    s === 'approval'
  );
}

function isNewYearWeek(): boolean {
  const now = new Date();
  return now.getMonth() === 0 && now.getDate() <= 7;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseMood(raw?: string): MoodExpression | null {
  switch (raw) {
    case 'normal':
    case 'happy':
    case 'excited':
    case 'thinking':
    case 'working':
    case 'approval':
    case 'error':
    case 'sleepy':
      return raw;
    default:
      return null;
  }
}

function stateToMood(state: MascotState): MoodExpression {
  switch (state) {
    case 'loading_model':
      return 'sleepy';
    case 'thinking':
      return 'thinking';
    case 'working':
    case 'streaming':
      return 'working';
    case 'approval':
      return 'approval';
    case 'done':
      return 'happy';
    case 'error':
      return 'error';
    default:
      return 'normal';
  }
}

function sliceColorMix(t: number): string {
  // t = -1 (back) .. 0 (equator) .. +1 (front)
  const frontPct = Math.round(clamp((t + 0.15) * 78, 0, 100));
  if (t >= 0.45) {
    return `color-mix(in srgb, var(--pokat-3d-front) ${frontPct}%, var(--pokat-3d-mid))`;
  }
  const rimAmt = Math.round(clamp((1 - Math.abs(t)) * 100, 18, 100));
  if (t >= -0.35) {
    return `color-mix(in srgb, var(--pokat-3d-rim) ${rimAmt}%, var(--pokat-3d-mid))`;
  }
  return `color-mix(in srgb, var(--pokat-3d-back) 72%, var(--pokat-3d-rim))`;
}

const FaceExpressions: React.FC<{
  mood: MoodExpression;
  blinking: boolean;
}> = ({ mood, blinking }) => {
  const showBlush = mood === 'happy' || mood === 'excited';

  return (
    <>
      {showBlush && (
        <g opacity={0.44}>
          <ellipse cx="42" cy="70" rx="7.5" ry="4.4" fill="#ff7aa2" />
          <ellipse cx="92" cy="67" rx="7.5" ry="4.4" fill="#ff7aa2" />
        </g>
      )}

      {mood === 'happy' && (
        <g
          fill="none"
          stroke="var(--pokat-mascot-eye)"
          strokeWidth={5.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M47 61C49.5 52.5 57.5 52 60.5 59.8" />
          <path d="M72.5 58.6C75.2 50.2 83 49.7 86 57.4" />
        </g>
      )}

      {mood === 'excited' && (
        <g>
          <circle cx="54.2" cy="58.6" r="6.8" fill="var(--pokat-mascot-eye)" />
          <circle cx="79.2" cy="56.2" r="6.8" fill="var(--pokat-mascot-eye)" />
          <path
            d="M54.2 54.4L55.2 57.4L58.2 58.4L55.2 59.4L54.2 62.4L53.2 59.4L50.2 58.4L53.2 57.4Z"
            fill="#ffffff"
          />
          <path
            d="M79.2 52L80.2 55L83.2 56L80.2 57L79.2 60L78.2 57L75.2 56L78.2 55Z"
            fill="#fde68a"
          />
        </g>
      )}

      {mood === 'error' && (
        <g
          fill="none"
          stroke="var(--pokat-mascot-eye)"
          strokeWidth={4.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M47.5 53.5L57.5 58.5L48 64.5" />
          <path d="M84.5 50.5L75.5 56.5L85 61.5" />
        </g>
      )}

      {mood === 'sleepy' && (
        <g
          fill="none"
          stroke="var(--pokat-mascot-eye)"
          strokeWidth={5}
          strokeLinecap="round"
        >
          <path d="M47.5 59.5C50.5 62 56 61.5 59.2 58.5" />
          <path d="M73.5 57.2C76.5 59.7 82 59.2 85.2 56.2" />
        </g>
      )}

      {(mood === 'normal' ||
        mood === 'thinking' ||
        mood === 'working' ||
        mood === 'approval') && (
        <g
          style={{
            transform:
              mood === 'approval'
                ? 'scale(1.11)'
                : blinking && mood === 'normal'
                  ? 'scaleY(0.14)'
                  : 'scale(1)',
            transformOrigin: '66.5px 58px',
            transition: 'transform 95ms ease-out',
          }}
        >
          <path d={MASCOT_LEFT_EYE_PATH} fill="var(--pokat-mascot-eye)" />
          <path d={MASCOT_RIGHT_EYE_PATH} fill="var(--pokat-mascot-eye)" />
          {mood === 'working' && (
            <>
              <circle cx="54.2" cy="55.3" r="1.8" fill="#60a5fa" />
              <circle cx="79.2" cy="52.8" r="1.8" fill="#60a5fa" />
            </>
          )}
          {mood === 'approval' && (
            <>
              <circle cx="54.6" cy="55.1" r="2.1" fill="#ffffff" />
              <circle cx="79.6" cy="52.7" r="2.1" fill="#ffffff" />
            </>
          )}
        </g>
      )}
    </>
  );
};

export const PokatMascot: React.FC<PokatMascotProps> = ({
  size = 32,
  state = 'idle',
  float = false,
  animateIdle = false,
  trackCursor = false,
  glow = false,
  interactive = false,
  enableSmokeHook = false,
  className = '',
}) => {
  const rawId = useId().replace(/:/g, '');
  const gradId = `pokat-mascot-grad-${rawId}`;
  const backGradId = `pokat-mascot-back-${rawId}`;
  const specGradId = `pokat-mascot-spec-${rawId}`;
  const specClipId = `pokat-mascot-clip-${rawId}`;
  const height = Math.round((116 / 133) * size);
  const depth = Math.max(5.5, size * 0.135);
  const perspectivePx = Math.max(260, Math.round(size * 5.2));

  const stageRef = useRef<HTMLDivElement>(null);
  const pivotRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const specRef = useRef<SVGRadialGradientElement>(null);
  const faceLayerRef = useRef<HTMLDivElement>(null);
  const eyeTrackRef = useRef<SVGGElement>(null);
  const flatSvgRef = useRef<SVGSVGElement>(null);

  const prevStateRef = useRef<MascotState>(state);
  const stateRef = useRef<MascotState>(state);
  stateRef.current = state;

  const [justFinished, setJustFinished] = useState(false);
  const [overrideMood, setOverrideMood] = useState<MoodExpression | null>(null);
  const [blinking, setBlinking] = useState(false);
  const [isDraggingUI, setIsDraggingUI] = useState(false);
  const [particles, setParticles] = useState<MascotParticle[]>([]);

  const particleIdRef = useRef(1);
  const particleTimersRef = useRef<number[]>([]);
  const moodTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);

  const reducedMotionRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = mq.matches;
    const onChange = (ev: MediaQueryListEvent) => {
      reducedMotionRef.current = ev.matches;
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const physicsRef = useRef({
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    posX: 0,
    posY: 0,
    velPosX: 0,
    velPosY: 0,
    scaleX: 1,
    scaleY: 1,
    velScaleX: 0,
    velScaleY: 0,
    cursorLookX: 0,
    cursorLookY: 0,
    hoverTiltX: 0,
    hoverTiltY: 0,
    hovering: false,
    dragging: false,
    didDrag: false,
    dragStartX: 0,
    dragStartY: 0,
    lastPointerX: 0,
    lastPointerY: 0,
    lastMoveAt: 0,
    spinAccum: 0,
    lastTrailAt: 0,
    petScore: 0,
    lastPetDir: 0,
    lastPetX: 0,
    lastPetBurstAt: 0,
    time: 0,
    idleBehavior: 'none' as IdleBehavior,
    idleBehaviorEnd: 0,
    frozen: false,
    errorStart: 0,
    rafId: null as number | null,
    lastFrameAt: 0,
    glowCelebrateUntil: 0,
  });

  const effectiveState: MascotState = justFinished && state === 'idle' ? 'done' : state;
  const effectiveStateRef = useRef<MascotState>(effectiveState);
  effectiveStateRef.current = effectiveState;

  const activeMood: MoodExpression = overrideMood ?? stateToMood(effectiveState);
  const activeMoodRef = useRef<MoodExpression>(activeMood);
  activeMoodRef.current = activeMood;

  const spawnParticles = useCallback(
    (kind: 'sparkle' | 'heart', count: number, festive = false) => {
      if (reducedMotionRef.current) return;
      const spread = Math.max(46, size * 1.05);
      const useGold = festive || isNewYearWeek();
      const sparkleColors = useGold
        ? ['#fbbf24', '#fde68a', '#0077ff', '#60a5fa', '#ffffff']
        : ['#0077ff', '#60a5fa', '#93c5fd', '#ffffff'];
      const heartColors = ['#fb7185', '#ff7aa2', '#f472b6', '#60a5fa'];
      const created: MascotParticle[] = [];

      for (let i = 0; i < count; i++) {
        const id = particleIdRef.current++;
        const angle =
          kind === 'heart'
            ? -Math.PI / 2 + (Math.random() - 0.5) * 1.3
            : (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const radius =
          kind === 'heart'
            ? spread * (0.72 + Math.random() * 0.4)
            : spread * (0.78 + Math.random() * 0.55);
        created.push({
          id,
          kind,
          x: Math.round(Math.cos(angle) * radius),
          y: Math.round(Math.sin(angle) * radius - (kind === 'heart' ? 16 : 2)),
          rot: Math.round((Math.random() > 0.5 ? 1 : -1) * (60 + Math.random() * 140)),
          size: kind === 'heart' ? Math.round(11 + Math.random() * 5) : Math.round(11 + Math.random() * 7),
          color:
            kind === 'heart'
              ? heartColors[Math.floor(Math.random() * heartColors.length)]
              : sparkleColors[Math.floor(Math.random() * sparkleColors.length)],
          duration: kind === 'heart' ? 920 + Math.round(Math.random() * 240) : 700 + Math.round(Math.random() * 280),
        });
      }

      setParticles((prev) => [...prev, ...created].slice(-MAX_PARTICLES));
      const ids = new Set(created.map((c) => c.id));
      const timer = window.setTimeout(() => {
        setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
      }, 1220);
      particleTimersRef.current.push(timer);
    },
    [size],
  );

  const flashMood = useCallback((mood: MoodExpression, durationMs: number, celebrate = false) => {
    setOverrideMood(mood);
    if (celebrate) {
      physicsRef.current.glowCelebrateUntil = performance.now() + durationMs;
    }
    if (moodTimerRef.current !== null) {
      window.clearTimeout(moodTimerRef.current);
    }
    moodTimerRef.current = window.setTimeout(() => {
      moodTimerRef.current = null;
      setOverrideMood(null);
    }, durationMs);
  }, []);

  const applyDomTransforms = useCallback(() => {
    const p = physicsRef.current;
    if (pivotRef.current) {
      pivotRef.current.style.transform = `translate3d(${p.posX.toFixed(2)}px, ${p.posY.toFixed(2)}px, 0) rotateX(${p.rotX.toFixed(2)}deg) rotateY(${p.rotY.toFixed(2)}deg) rotateZ(${p.rotZ.toFixed(2)}deg) scale3d(${p.scaleX.toFixed(3)}, ${p.scaleY.toFixed(3)}, 1)`;
    }
    if (shadowRef.current) {
      const lift = clamp(-p.posY, -8, 30);
      const sx = clamp(1 - lift / 95 + Math.abs(Math.sin((p.rotY * Math.PI) / 180)) * 0.08, 0.58, 1.15);
      const op = clamp(0.95 - lift / 50, 0.25, 1);
      shadowRef.current.style.transform = `translateX(calc(-50% + ${(p.posX * 0.65).toFixed(1)}px)) scaleX(${sx.toFixed(2)})`;
      shadowRef.current.style.opacity = op.toFixed(2);
    }
    if (specRef.current) {
      const sx = 50 + clamp(-Math.sin((p.rotY * Math.PI) / 180) * 38, -34, 34);
      const sy = 28 + clamp(Math.sin((p.rotX * Math.PI) / 180) * 28, -22, 22);
      specRef.current.setAttribute('cx', `${sx.toFixed(1)}%`);
      specRef.current.setAttribute('cy', `${sy.toFixed(1)}%`);
    }
    if (faceLayerRef.current) {
      const ryRad = (p.rotY * Math.PI) / 180;
      const rxRad = (p.rotX * Math.PI) / 180;
      const frontDot = Math.cos(ryRad) * Math.cos(rxRad);
      faceLayerRef.current.style.opacity = frontDot > 0.04 ? '1' : '0';
    }
    if (eyeTrackRef.current) {
      let lx = p.cursorLookX;
      let ly = p.cursorLookY;
      const st = effectiveStateRef.current;
      if (st === 'thinking') {
        lx = Math.sin(p.time * 1.9) * 3.8;
        ly = -3.4 + Math.cos(p.time * 1.1) * 0.8;
      } else if (st === 'working') {
        lx = Math.sin(p.time * 4.2) * 2.6;
        ly = Math.cos(p.time * 4.2) * 0.7;
      } else if (st === 'streaming') {
        lx = 0;
        ly = Math.sin(p.time * 5.0) * 1.1;
      } else if (st === 'idle' && p.idleBehavior === 'peek_left') {
        lx = -4.2;
        ly = 0.5;
      } else if (st === 'idle' && p.idleBehavior === 'peek_right') {
        lx = 4.2;
        ly = 0.5;
      }
      eyeTrackRef.current.style.transform = `translate(${lx.toFixed(2)}px, ${ly.toFixed(2)}px)`;
    }
  }, []);

  const startLoop = useCallback(() => {
    if (!interactive) return;
    const p = physicsRef.current;
    if (p.rafId !== null || p.frozen) return;
    p.lastFrameAt = performance.now();

    const tick = (now: number) => {
      p.rafId = null;
      if (p.frozen) {
        applyDomTransforms();
        return;
      }

      const rawDt = (now - p.lastFrameAt) / 1000;
      p.lastFrameAt = now;
      const dt = Math.min(0.032, Math.max(0.001, rawDt));
      p.time += dt;

      const st = effectiveStateRef.current;
      const reduced = reducedMotionRef.current;

      // Clear finished idle micro-behavior
      if (p.idleBehavior !== 'none' && now > p.idleBehaviorEnd) {
        p.idleBehavior = 'none';
      }

      let targetRotX = 0;
      let targetRotY = Math.round(p.rotY / 360) * 360;
      let targetRotZ = 0;
      let targetPosX = 0;
      let targetPosY = 0;
      let targetScaleX = 1;
      let targetScaleY = 1;

      if (!reduced) {
        if (st === 'loading_model') {
          targetRotY += Math.sin(p.time * 1.2) * 12;
          targetRotZ = Math.sin(p.time * 0.9) * 3.5;
          targetPosY = Math.sin(p.time * 1.4) * 2.5;
        } else if (st === 'thinking') {
          targetRotY += Math.sin(p.time * 1.55) * 16;
          targetRotX = -5 + Math.cos(p.time * 1.1) * 4;
          targetRotZ = Math.sin(p.time * 1.25) * 6.5;
          targetPosY = Math.sin(p.time * 1.9) * 3.2;
        } else if (st === 'working') {
          targetRotX = 10 + Math.sin(p.time * 5.2) * 4;
          targetRotY += Math.sin(p.time * 3.1) * 10;
          targetPosY = -Math.abs(Math.sin(p.time * 5.2)) * 4.5;
          const sq = Math.sin(p.time * 5.2) * 0.04;
          targetScaleX = 1 + sq;
          targetScaleY = 1 - sq;
        } else if (st === 'streaming') {
          targetRotX = Math.sin(p.time * 5.4) * 6.5;
          targetRotZ = Math.sin(p.time * 2.8) * 3.2;
          targetPosY = Math.sin(p.time * 5.4) * 1.8;
        } else if (st === 'approval') {
          targetRotY += -14 + Math.sin(p.time * 1.8) * 4;
          targetRotZ = 7;
          targetPosY = Math.sin(p.time * 2.2) * 2.4;
        } else if (st === 'error') {
          const elap = (now - p.errorStart) / 1000;
          const env = Math.max(0, Math.exp(-elap * 3.6));
          targetRotY += Math.sin(elap * 24) * 22 * env;
          targetRotZ = Math.sin(elap * 20) * 6 * env;
          targetRotX = 6 * env;
        } else if (float) {
          targetPosY = Math.sin(p.time * 1.75) * 3.2;
          targetRotZ = Math.sin(p.time * 1.15) * 1.8;
        }

        if (st === 'idle' && p.idleBehavior !== 'none') {
          if (p.idleBehavior === 'peek_left') targetRotY += -22;
          else if (p.idleBehavior === 'peek_right') targetRotY += 22;
          else if (p.idleBehavior === 'tilt') targetRotZ += 11;
        }
      }

      if (p.hovering && !p.dragging) {
        targetRotY += p.hoverTiltY;
        targetRotX += p.hoverTiltX;
      }

      if (!p.dragging) {
        const angSpeed = Math.hypot(p.velX, p.velY);
        const coasting = Math.abs(p.velY) > 140 || Math.abs(p.velX) > 140;

        if (coasting) {
          // Smooth inertial momentum spin
          const damp = Math.exp(-2.35 * dt);
          p.velY *= damp;
          p.velX *= damp;
          p.rotY += p.velY * dt;
          p.rotX = clamp(p.rotX + p.velX * dt, -72, 72);
        } else {
          // Snap back gently to nearest front-facing 360° multiple
          const nearestFront = Math.round(p.rotY / 360) * 360;
          const goalY =
            nearestFront + (targetRotY - Math.round(targetRotY / 360) * 360);
          const kRot = 52;
          const dRot = 9.5;
          p.velY += ((goalY - p.rotY) * kRot - p.velY * dRot) * dt;
          p.velX += ((targetRotX - p.rotX) * kRot - p.velX * dRot) * dt;
          p.rotY += p.velY * dt;
          p.rotX += p.velX * dt;
        }

        const kZ = 48;
        const dZ = 9;
        p.velZ += ((targetRotZ - p.rotZ) * kZ - p.velZ * dZ) * dt;
        p.rotZ += p.velZ * dt;

        // Elastic position spring (bounce back from rubber-band pull or hop)
        const kPos = 155;
        const dPos = 12.5;
        p.velPosX += ((targetPosX - p.posX) * kPos - p.velPosX * dPos) * dt;
        p.velPosY += ((targetPosY - p.posY) * kPos - p.velPosY * dPos) * dt;
        p.posX += p.velPosX * dt;
        p.posY += p.velPosY * dt;

        // Squash-and-stretch spring
        const kSc = 220;
        const dSc = 15;
        p.velScaleX += ((targetScaleX - p.scaleX) * kSc - p.velScaleX * dSc) * dt;
        p.velScaleY += ((targetScaleY - p.scaleY) * kSc - p.velScaleY * dSc) * dt;
        p.scaleX += p.velScaleX * dt;
        p.scaleY += p.velScaleY * dt;

        if (angSpeed > 260 && now - p.lastTrailAt > 95) {
          p.lastTrailAt = now;
          spawnParticles('sparkle', 1, Math.abs(p.velY) > 520);
        }
      } else {
        // Gentle squash while grabbed
        p.scaleX += (1.07 - p.scaleX) * Math.min(1, dt * 16);
        p.scaleY += (0.93 - p.scaleY) * Math.min(1, dt * 16);
      }

      applyDomTransforms();

      // Auto-sleep check: pause rAF when idle and completely settled
      const settled =
        !p.dragging &&
        !p.hovering &&
        st === 'idle' &&
        !float &&
        p.idleBehavior === 'none' &&
        Math.abs(p.velY) < 0.8 &&
        Math.abs(p.velX) < 0.8 &&
        Math.abs(p.velZ) < 0.8 &&
        Math.abs(p.velPosX) < 0.25 &&
        Math.abs(p.velPosY) < 0.25 &&
        Math.abs(p.posX) < 0.25 &&
        Math.abs(p.posY) < 0.25 &&
        Math.abs(p.rotX) < 0.35 &&
        Math.abs(p.rotZ) < 0.35 &&
        Math.abs(p.rotY - Math.round(p.rotY / 360) * 360) < 0.35 &&
        Math.abs(p.scaleX - 1) < 0.004 &&
        Math.abs(p.scaleY - 1) < 0.004;

      if (settled) {
        p.rotY = Math.round(p.rotY / 360) * 360;
        p.rotX = 0;
        p.rotZ = 0;
        p.posX = 0;
        p.posY = 0;
        p.scaleX = 1;
        p.scaleY = 1;
        applyDomTransforms();
        return;
      }

      p.rafId = window.requestAnimationFrame(tick);
    };

    p.rafId = window.requestAnimationFrame(tick);
  }, [applyDomTransforms, float, interactive, spawnParticles]);

  // State transition reactions (`done` celebratory twirl, `error` wobble)
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;
    if (isActiveState(prev) && state === 'idle') {
      setJustFinished(true);
      if (interactive && !reducedMotionRef.current) {
        const p = physicsRef.current;
        p.velY += 720;
        p.velPosY -= 165;
        p.scaleX = 1.14;
        p.scaleY = 0.86;
        p.glowCelebrateUntil = performance.now() + 1200;
        spawnParticles('sparkle', 8, true);
        startLoop();
      }
      const timer = window.setTimeout(() => setJustFinished(false), 1150);
      return () => window.clearTimeout(timer);
    }
    if (state === 'error' && interactive) {
      physicsRef.current.errorStart = performance.now();
      startLoop();
    } else if (state !== 'idle' && justFinished) {
      setJustFinished(false);
    }
    if (interactive) startLoop();
    return undefined;
  }, [interactive, justFinished, spawnParticles, startLoop, state]);

  // Kick off float loop on mount when interactive
  useEffect(() => {
    if (!interactive) return undefined;
    applyDomTransforms();
    startLoop();
    return () => {
      const p = physicsRef.current;
      if (p.rafId !== null) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = null;
      }
    };
  }, [applyDomTransforms, interactive, startLoop]);

  // Random playful idle micro-behaviors (every 9–16s without spinning rAF when idle)
  useEffect(() => {
    if (!interactive || !animateIdle) return undefined;
    let timer: number | null = null;
    const schedule = () => {
      const delay = 9000 + Math.round(Math.random() * 7000);
      timer = window.setTimeout(() => {
        const p = physicsRef.current;
        if (
          effectiveStateRef.current === 'idle' &&
          !p.dragging &&
          !p.hovering &&
          !p.frozen &&
          !reducedMotionRef.current
        ) {
          const choices: IdleBehavior[] = ['peek_left', 'peek_right', 'tilt', 'hop'];
          const pick = choices[Math.floor(Math.random() * choices.length)];
          p.idleBehavior = pick;
          p.idleBehaviorEnd = performance.now() + (pick === 'hop' ? 700 : 1850);
          if (pick === 'hop') {
            p.velPosY -= 120;
            p.scaleX = 1.1;
            p.scaleY = 0.9;
          }
          startLoop();
        }
        schedule();
      }, delay);
    };
    schedule();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [animateIdle, interactive, startLoop]);

  // Occasional blink for 3D face
  useEffect(() => {
    if (!interactive || (!animateIdle && !float)) return undefined;
    let timer: number | null = null;
    let endTimer: number | null = null;
    const scheduleBlink = () => {
      timer = window.setTimeout(() => {
        if (activeMoodRef.current === 'normal') {
          setBlinking(true);
          endTimer = window.setTimeout(() => setBlinking(false), 130);
        }
        scheduleBlink();
      }, 3600 + Math.round(Math.random() * 2600));
    };
    scheduleBlink();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      if (endTimer !== null) window.clearTimeout(endTimer);
    };
  }, [animateIdle, float, interactive]);

  // Clean up particle and mood timers on unmount
  useEffect(() => {
    return () => {
      for (const id of particleTimersRef.current) window.clearTimeout(id);
      particleTimersRef.current = [];
      if (moodTimerRef.current !== null) window.clearTimeout(moodTimerRef.current);
    };
  }, []);

  // Cursor eye-tracking (works for both flat 2D & 3D interactive modes)
  useEffect(() => {
    if (!trackCursor) {
      physicsRef.current.cursorLookX = 0;
      physicsRef.current.cursorLookY = 0;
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
      const anchor = interactive ? stageRef.current : flatSvgRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = lastX - cx;
      const dy = lastY - cy;
      const dist = Math.hypot(dx, dy);
      const maxRange = 280;
      const scale = dist > 0 ? Math.min(1, dist / maxRange) : 0;
      const nx = dist > 0 ? (dx / dist) * scale : 0;
      const ny = dist > 0 ? (dy / dist) * scale : 0;
      physicsRef.current.cursorLookX = nx * 3.9;
      physicsRef.current.cursorLookY = ny * 2.7;

      if (interactive) {
        if (physicsRef.current.rafId === null && !physicsRef.current.frozen && eyeTrackRef.current) {
          eyeTrackRef.current.style.transform = `translate(${(nx * 3.9).toFixed(2)}px, ${(ny * 2.7).toFixed(2)}px)`;
        }
      } else if (eyeTrackRef.current && effectiveStateRef.current === 'idle') {
        eyeTrackRef.current.style.transform = `translate(${(nx * 3.8).toFixed(2)}px, ${(ny * 2.6).toFixed(2)}px)`;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(applyLook);
      }
    };

    const onMouseLeave = () => {
      physicsRef.current.cursorLookX = 0;
      physicsRef.current.cursorLookY = 0;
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
  }, [interactive, trackCursor]);

  // Smoke screenshot hook for verifying rotated 3D poses & particle effects
  useEffect(() => {
    if (!enableSmokeHook || !interactive) return undefined;
    window.__pokatSmokeSpinMascot = (rotY: number, rotX: number, mood?: string) => {
      const p = physicsRef.current;
      p.frozen = true;
      if (p.rafId !== null) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = null;
      }
      p.rotY = rotY;
      p.rotX = rotX;
      p.rotZ = 0;
      p.posX = 0;
      p.posY = 0;
      p.scaleX = 1;
      p.scaleY = 1;
      const parsed = parseMood(mood);
      if (parsed) {
        setOverrideMood(parsed);
        if (parsed === 'excited' || parsed === 'happy') {
          p.glowCelebrateUntil = performance.now() + 5000;
          spawnParticles('sparkle', 8, true);
        }
      }
      applyDomTransforms();
    };
    return () => {
      delete window.__pokatSmokeSpinMascot;
    };
  }, [applyDomTransforms, enableSmokeHook, interactive, spawnParticles]);

  // Interactive pointer handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = physicsRef.current;
    p.frozen = false;
    p.dragging = true;
    p.didDrag = false;
    p.dragStartX = e.clientX;
    p.dragStartY = e.clientY;
    p.lastPointerX = e.clientX;
    p.lastPointerY = e.clientY;
    p.lastMoveAt = performance.now();
    p.velX = 0;
    p.velY = 0;
    p.spinAccum = 0;
    p.scaleX = 1.09;
    p.scaleY = 0.91;
    setIsDraggingUI(true);
    startLoop();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const p = physicsRef.current;
    const rect = e.currentTarget.getBoundingClientRect();

    if (p.dragging) {
      e.stopPropagation();
      const now = performance.now();
      const dt = Math.max(0.004, Math.min(0.05, (now - p.lastMoveAt) / 1000));
      const dx = e.clientX - p.lastPointerX;
      const dy = e.clientY - p.lastPointerY;
      const totalDx = e.clientX - p.dragStartX;
      const totalDy = e.clientY - p.dragStartY;

      if (Math.hypot(totalDx, totalDy) >= 5) {
        p.didDrag = true;
      }

      const dRotY = dx * 1.15;
      const dRotX = -dy * 0.85;
      p.rotY += dRotY;
      p.rotX = clamp(p.rotX + dRotX, -70, 70);
      p.posX = 24 * Math.tanh(totalDx / 90);
      p.posY = 16 * Math.tanh(totalDy / 70);

      const instVelY = clamp(dRotY / dt, -1600, 1600);
      const instVelX = clamp(dRotX / dt, -1600, 1600);
      p.velY = p.velY * 0.55 + instVelY * 0.45;
      p.velX = p.velX * 0.55 + instVelX * 0.45;
      p.spinAccum += Math.abs(dRotY);

      if (p.spinAccum > 85 && now - p.lastTrailAt > 85) {
        p.lastTrailAt = now;
        spawnParticles('sparkle', 2, p.spinAccum > 200);
      }

      p.lastPointerX = e.clientX;
      p.lastPointerY = e.clientY;
      p.lastMoveAt = now;
      applyDomTransforms();
      return;
    }

    // Hover 3D tilt + petting detection
    if (rect.width > 0 && rect.height > 0) {
      const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      const ny = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
      p.hovering = true;
      p.hoverTiltY = nx * 18;
      p.hoverTiltX = -ny * 14;

      const stepDx = e.clientX - p.lastPetX;
      p.lastPetX = e.clientX;
      if (Math.abs(stepDx) > 2) {
        const dir = stepDx > 0 ? 1 : -1;
        if (dir !== p.lastPetDir) {
          p.lastPetDir = dir;
          p.petScore += Math.min(28, Math.abs(stepDx) * 1.4);
        } else {
          p.petScore += Math.min(10, Math.abs(stepDx) * 0.45);
        }
        const now = performance.now();
        if (p.petScore >= 115 && now - p.lastPetBurstAt > 950) {
          p.petScore = 0;
          p.lastPetBurstAt = now;
          flashMood('happy', 1100, true);
          spawnParticles('heart', 3, false);
          spawnParticles('sparkle', 3, true);
          p.velZ += 110 * dir;
        }
      }
      startLoop();
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const p = physicsRef.current;
    if (!p.dragging) return;
    e.stopPropagation();
    p.dragging = false;
    setIsDraggingUI(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }

    if (p.didDrag) {
      if (Math.abs(p.velY) > 420 || p.spinAccum > 240) {
        flashMood('excited', 1400, true);
        spawnParticles('sparkle', 8, true);
      }
      startLoop();
      return;
    }

    // Tap / Double-tap reaction
    const now = performance.now();
    const isDouble = now - lastTapRef.current < 320;
    lastTapRef.current = now;
    const rect = e.currentTarget.getBoundingClientRect();
    const tapSide = e.clientX >= rect.left + rect.width / 2 ? 1 : -1;

    if (isDouble) {
      p.velY += 980 * tapSide;
      p.velPosY -= 260;
      p.scaleX = 1.18;
      p.scaleY = 0.82;
      flashMood('happy', 1300, true);
      spawnParticles('sparkle', 10, true);
    } else {
      p.velPosY -= 170;
      p.velZ += 140 * tapSide;
      p.velY += 220 * tapSide;
      p.scaleX = 1.18;
      p.scaleY = 0.82;
      flashMood('happy', 750, false);
      spawnParticles('sparkle', 4, false);
    }
    startLoop();
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    physicsRef.current.hovering = true;
    physicsRef.current.lastPetX = e.clientX;
    startLoop();
  };

  const handlePointerLeave = () => {
    if (!interactive) return;
    const p = physicsRef.current;
    p.hovering = false;
    p.hoverTiltX = 0;
    p.hoverTiltY = 0;
    p.petScore = Math.max(0, p.petScore - 40);
    startLoop();
  };

  const slices = useMemo(
    () =>
      Array.from({ length: SLICE_COUNT }, (_, i) => {
        const t = (i / (SLICE_COUNT - 1)) * 2 - 1;
        const z = t * depth;
        const scale = 0.92 + 0.08 * Math.sqrt(Math.max(0, 1 - t * t));
        const fill = sliceColorMix(t);
        const isEdge = i === 0 || i === SLICE_COUNT - 1;
        return { i, z, scale, fill, isEdge };
      }),
    [depth],
  );

  // Glow modifier class
  const glowCelebrating =
    activeMood === 'happy' ||
    activeMood === 'excited' ||
    effectiveState === 'done' ||
    physicsRef.current.glowCelebrateUntil > performance.now();
  const glowClass = glowCelebrating
    ? 'is-celebrate'
    : effectiveState === 'thinking'
      ? 'is-thinking is-active'
      : effectiveState === 'working' || effectiveState === 'streaming'
        ? 'is-working is-active'
        : effectiveState === 'approval'
          ? 'is-approval is-active'
          : effectiveState === 'error'
            ? 'is-error'
            : isActiveState(effectiveState)
              ? 'is-active'
              : '';

  // Non-interactive lightweight flat SVG (used in ErrorBoundary, step progress, etc.)
  if (!interactive) {
    let bodyAnimClass = 'is-idle';
    let eyesGroupClass = '';
    let eyesBlink = false;

    switch (effectiveState) {
      case 'loading_model':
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
        ref={flatSvgRef}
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
        <span aria-hidden="true" className={`pokat-mascot-glow ${glowClass}`} />
        {svgNode}
      </span>
    );
  }

  return (
    <div
      ref={stageRef}
      role="img"
      aria-label="Pokat 3D 마스코트 (드래그해 회전하거나 클릭해 놀아줄 수 있습니다)"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      className={`pokat-3d-stage shrink-0 ${isDraggingUI ? 'is-dragging' : ''} ${className}`}
      style={{
        width: size,
        height,
        perspective: `${perspectivePx}px`,
      }}
    >
      {/* State-reactive ambient glow */}
      {glow && (
        <span aria-hidden="true" className={`pokat-mascot-glow ${glowClass}`} />
      )}

      {/* Orbiting thought dots during thinking */}
      {effectiveState === 'thinking' && (
        <span aria-hidden="true" className="pokat-think-orbit-ring">
          <span
            className="pokat-think-orbit-dot"
            style={{ width: 5, height: 5, top: 2, left: '50%', transform: 'translateX(-50%)' }}
          />
          <span
            className="pokat-think-orbit-dot"
            style={{ width: 3.5, height: 3.5, bottom: 6, right: 6, opacity: 0.72 }}
          />
        </span>
      )}

      {/* Soft ground contact shadow (separate sibling so preserve-3d stays intact) */}
      <div ref={shadowRef} aria-hidden="true" className="pokat-3d-shadow" />

      {/* Volumetric 3D plush pivot */}
      <div
        ref={pivotRef}
        style={{
          position: 'relative',
          width: size,
          height,
          transformStyle: 'preserve-3d',
          willChange: 'transform',
        }}
      >
        {/* 15 sculpted depth slices */}
        {slices.map((s) => (
          <svg
            key={s.i}
            viewBox="0 0 133 116"
            width={size}
            height={height}
            fill="none"
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              overflow: 'visible',
              pointerEvents: 'none',
              transform: `translateZ(${s.z.toFixed(2)}px) scale(${s.scale.toFixed(4)})`,
            }}
          >
            <path
              d={MASCOT_BODY_PATH}
              fill={s.fill}
              stroke={s.isEdge ? 'var(--pokat-3d-stroke)' : 'none'}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </svg>
        ))}

        {/* Crafted front plush face + moving specular reflection */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: `translateZ(${(depth + 0.3).toFixed(2)}px) scale(0.92)`,
          }}
        >
          <svg
            viewBox="0 0 133 116"
            width={size}
            height={height}
            fill="none"
            style={{ overflow: 'visible', display: 'block' }}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: 'var(--pokat-mascot-top)' }} />
                <stop offset="72%" style={{ stopColor: 'var(--pokat-mascot-mid)' }} />
                <stop offset="100%" style={{ stopColor: 'var(--pokat-3d-mid)' }} />
              </linearGradient>
              <radialGradient ref={specRef} id={specGradId} cx="46%" cy="28%" r="54%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity={0.95} />
                <stop offset="42%" stopColor="#ffffff" stopOpacity={0.28} />
                <stop offset="100%" stopColor="#ffffff" stopOpacity={0} />
              </radialGradient>
              <clipPath id={specClipId}>
                <path d={MASCOT_BODY_PATH} />
              </clipPath>
            </defs>
            <path
              d={MASCOT_BODY_PATH}
              fill={`url(#${gradId})`}
              stroke="var(--pokat-mascot-stroke)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            <rect
              x="0"
              y="0"
              width="133"
              height="116"
              fill={`url(#${specGradId})`}
              clipPath={`url(#${specClipId})`}
              style={{ pointerEvents: 'none' }}
            />
          </svg>
        </div>

        {/* Sculpted plush back face */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: `translateZ(${(-depth - 0.3).toFixed(2)}px) rotateY(180deg) scale(0.92)`,
          }}
        >
          <svg
            viewBox="0 0 133 116"
            width={size}
            height={height}
            fill="none"
            style={{ overflow: 'visible', display: 'block' }}
          >
            <defs>
              <radialGradient id={backGradId} cx="50%" cy="42%" r="58%">
                <stop offset="0%" style={{ stopColor: 'var(--pokat-3d-front)' }} />
                <stop offset="68%" style={{ stopColor: 'var(--pokat-3d-back)' }} />
                <stop offset="100%" style={{ stopColor: 'var(--pokat-3d-rim)' }} />
              </radialGradient>
            </defs>
            <path
              d={MASCOT_BODY_PATH}
              fill={`url(#${backGradId})`}
              stroke="var(--pokat-3d-stroke)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            <ellipse cx="66.5" cy="58" rx="18" ry="12" fill="rgba(59, 130, 246, 0.1)" />
            <ellipse cx="66.5" cy="56" rx="9" ry="5" fill="rgba(255, 255, 255, 0.6)" />
          </svg>
        </div>

        {/* Floating parallax 3D eyes & expressions layer */}
        <div
          ref={faceLayerRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: `translateZ(${(depth + 2.4).toFixed(2)}px) scale(0.93)`,
          }}
        >
          <svg
            viewBox="0 0 133 116"
            width={size}
            height={height}
            fill="none"
            style={{ overflow: 'visible', display: 'block' }}
          >
            <g
              ref={eyeTrackRef}
              style={{ transition: 'transform 100ms ease-out', willChange: 'transform' }}
            >
              <FaceExpressions mood={activeMood} blinking={blinking} />
            </g>
          </svg>
        </div>
      </div>

      {/* Ephemeral sparkles & hearts particle burst (elevated above 3D pivot Z plane) */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          transform: `translateZ(${Math.round(depth + 26)}px)`,
          zIndex: 40,
        }}
      >
        {particles.map((pt) => (
          <span
            key={pt.id}
            aria-hidden="true"
            className={`pokat-particle ${
              pt.kind === 'heart' ? 'pokat-particle-heart' : 'pokat-particle-sparkle'
            }`}
            style={
              {
                width: pt.size,
                height: pt.size,
                '--px': `${pt.x}px`,
                '--py': `${pt.y}px`,
                '--pr': `${pt.rot}deg`,
                '--pd': `${pt.duration}ms`,
              } as React.CSSProperties
            }
          >
            <svg viewBox="0 0 24 24" width={pt.size} height={pt.size} fill="none">
              <path d={pt.kind === 'heart' ? HEART_PATH : SPARKLE_PATH} fill={pt.color} />
            </svg>
          </span>
        ))}
      </div>
    </div>
  );
};
