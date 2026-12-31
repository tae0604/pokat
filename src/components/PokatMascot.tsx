import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { AgentStatusState } from '../../shared/types';

export type MascotState = AgentStatusState | 'streaming' | 'done';

type MoodExpression =
  | 'normal'
  | 'happy'
  | 'error'
  | 'sleepy'
  | 'pulling'
  | 'working'
  | 'approval';

type PopPhase = 'none' | 'launching' | 'away' | 'returning';
type IdleBehavior = 'none' | 'peek_left' | 'peek_right' | 'tilt' | 'hop' | 'cozy_stretch' | 'wiggle';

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

interface MascotSmokeInfo {
  webgl: boolean;
  sdfMode: number;
  popPhase: PopPhase;
  posX: number;
  posY: number;
  opacity: number;
  stretchMag: number;
  armFlap: [number, number];
  bendMag: number;
  exprHappy: number;
  lookX: number;
  lookY: number;
}

interface MascotSmokePoseOpts {
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  mood?: string;
  pullX?: number;
  pullY?: number;
  armL?: number;
  armR?: number;
  bendX?: number;
  bendY?: number;
  breath?: number;
  blink?: number;
  scaleX?: number;
  scaleY?: number;
  lookX?: number;
  lookY?: number;
  pulsePhase?: number;
}

declare global {
  interface Window {
    __pokatSmokeSpinMascot?: (
      rotY: number,
      rotX: number,
      mood?: string,
      pullX?: number,
      pullY?: number,
    ) => void;
    __pokatSmokePose?: (opts: MascotSmokePoseOpts) => void;
    __pokatSmokeStepSim?: (ms: number) => void;
    __pokatSmokeMascotInfo?: () => MascotSmokeInfo;
  }
}

const MASCOT_BODY_PATH =
  'M61.4573 5.96501C89.9798 3.19681 110.002 21.8188 115.811 45.3456C124.056 51.5963 130.199 60.4012 129.357 69.8842C129.097 79.3105 121.455 85.34 113.492 81.9998C109.779 98.2247 98.4597 108.725 84.9022 108.278C78.4428 108.318 75.2494 105.69 71.1749 106.085C67.1003 106.481 64.472 109.674 58.1256 110.877C44.9069 113.923 31.7789 105.796 25.0146 90.5874C17.8429 95.3965 9.18534 90.949 7.11704 81.7487C4.46682 72.6048 8.80137 62.7828 15.6905 55.0633C16.8667 30.8584 32.9346 8.73341 61.4573 5.96501Z';

const MASCOT_LEFT_EYE_PATH =
  'M53.2357 51.4191C51.4677 51.5907 50.1733 53.1627 50.3447 54.9307L51.2486 64.2443C51.4203 66.0125 52.993 67.3069 54.7612 67.1353C56.5292 66.9636 57.8238 65.3909 57.6521 63.6228L56.7482 54.3091C56.5763 52.5413 55.0037 51.2476 53.2357 51.4191Z';

const MASCOT_RIGHT_EYE_PATH =
  'M78.2656 48.9897C76.4978 49.1616 75.2041 50.7333 75.3755 52.5012L76.2795 61.8148C76.4511 63.5828 78.023 64.8773 79.791 64.7059C81.5591 64.5343 82.8536 62.9616 82.682 61.1934L81.778 51.8798C81.6062 50.1118 80.0336 48.8181 78.2656 48.9897Z';

const SDF_SIZE = 512;
const SVG_W = 133;
const SVG_H = 116;
const SVG_CX = SVG_W / 2;
const SVG_CY = SVG_H / 2;
const SVG_TO_WORLD = 1.54 / SVG_W;
const CANVAS_PAD_SCALE = 1.48;

type Quat = [number, number, number, number]; // [x, y, z, w]

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isActiveState(s: MascotState): boolean {
  return (
    s === 'loading_model' ||
    s === 'thinking' ||
    s === 'working' ||
    s === 'streaming' ||
    s === 'approval'
  );
}

function stateToMood(state: MascotState): MoodExpression {
  switch (state) {
    case 'loading_model':
      return 'sleepy';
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

function parseMood(raw?: string): MoodExpression | null {
  switch (raw) {
    case 'normal':
    case 'happy':
    case 'error':
    case 'sleepy':
    case 'pulling':
    case 'working':
    case 'approval':
      return raw;
    case 'excited':
      return 'happy';
    default:
      return null;
  }
}

function applyMoodTargets(
  mood: MoodExpression,
  p: {
    exprHappy: number;
    exprSleepy: number;
    exprError: number;
    exprSurprised: number;
    exprWorking: number;
    exprApproval: number;
  },
  blendRate = 1,
): void {
  const tHappy = mood === 'happy' ? 1 : 0;
  const tSleepy = mood === 'sleepy' ? 1 : 0;
  const tError = mood === 'error' ? 1 : 0;
  const tSurp = mood === 'pulling' ? 1 : 0;
  const tWork = mood === 'working' ? 1 : 0;
  const tApp = mood === 'approval' ? 1 : 0;
  if (blendRate >= 1) {
    p.exprHappy = tHappy;
    p.exprSleepy = tSleepy;
    p.exprError = tError;
    p.exprSurprised = tSurp;
    p.exprWorking = tWork;
    p.exprApproval = tApp;
  } else {
    p.exprHappy += (tHappy - p.exprHappy) * blendRate;
    p.exprSleepy += (tSleepy - p.exprSleepy) * blendRate;
    p.exprError += (tError - p.exprError) * blendRate;
    p.exprSurprised += (tSurp - p.exprSurprised) * blendRate;
    p.exprWorking += (tWork - p.exprWorking) * blendRate;
    p.exprApproval += (tApp - p.exprApproval) * blendRate;
  }
}

function readIsDarkMode(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  return root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark';
}

// ---------- Quaternion math ----------
function quatIdentity(): Quat {
  return [0, 0, 0, 1];
}

function quatConj(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len < 1e-8) return [0, 0, 0, 1];
  const inv = 1 / len;
  return [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv];
}

function quatMul(a: Quat, b: Quat): Quat {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): Quat {
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-8 || Math.abs(angle) < 1e-8) return [0, 0, 0, 1];
  const half = angle * 0.5;
  const s = Math.sin(half) / len;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

function quatFromEulerYXZ(rotY: number, rotX: number, rotZ = 0): Quat {
  const qy = quatFromAxisAngle(0, 1, 0, rotY);
  const qx = quatFromAxisAngle(1, 0, 0, rotX);
  const qz = quatFromAxisAngle(0, 0, 1, rotZ);
  return quatNormalize(quatMul(quatMul(qz, qy), qx));
}

function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    return quatNormalize([
      a[0] + (bx - a[0]) * t,
      a[1] + (by - a[1]) * t,
      a[2] + (bz - a[2]) * t,
      a[3] + (bw - a[3]) * t,
    ]);
  }
  const theta0 = Math.acos(clamp(dot, -1, 1));
  const sin0 = Math.sin(theta0);
  const theta = theta0 * t;
  const s0 = Math.sin(theta0 - theta) / sin0;
  const s1 = Math.sin(theta) / sin0;
  return [
    a[0] * s0 + bx * s1,
    a[1] * s0 + by * s1,
    a[2] * s0 + bz * s1,
    a[3] * s0 + bw * s1,
  ];
}

function quatAngle(a: Quat, b: Quat): number {
  const dot = Math.abs(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], -1, 1));
  return 2 * Math.acos(dot);
}

/**
 * Column-major inverse (transpose) of the rotation matrix for unit quaternion `q`.
 * Used in GLSL as `uInvRotMat * qView` to transform from view space into mascot local space.
 */
function quatToInvMat3(q: Quat, out: Float32Array): void {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;

  // Row 0 of R becomes Column 0 of R^T
  out[0] = 1 - 2 * (yy + zz);
  out[1] = 2 * (xy - wz);
  out[2] = 2 * (xz + wy);
  // Row 1 of R becomes Column 1 of R^T
  out[3] = 2 * (xy + wz);
  out[4] = 1 - 2 * (xx + zz);
  out[5] = 2 * (yz - wx);
  // Row 2 of R becomes Column 2 of R^T
  out[6] = 2 * (xz - wy);
  out[7] = 2 * (yz + wx);
  out[8] = 1 - 2 * (xx + yy);
}

// ---------- Cached 2D Euclidean SDF + Gaussian-smoothed plush dome ----------
interface MascotSdfData {
  size: number;
  sdf: Float32Array;
  dome: Float32Array;
  eyeSdf: Float32Array;
}

let cachedSdfData: MascotSdfData | null = null;

function edt1d(
  f: Float32Array,
  n: number,
  v: Int32Array,
  z: Float32Array,
  d: Float32Array,
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function edt2d(grid: Float32Array, n: number): Float32Array {
  const f = new Float32Array(n);
  const d = new Float32Array(n);
  const v = new Int32Array(n);
  const z = new Float32Array(n + 1);
  const tmp = new Float32Array(n * n);

  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) f[y] = grid[y * n + x];
    edt1d(f, n, v, z, d);
    for (let y = 0; y < n; y++) tmp[y * n + x] = d[y];
  }

  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    for (let x = 0; x < n; x++) f[x] = tmp[row + x];
    edt1d(f, n, v, z, d);
    for (let x = 0; x < n; x++) out[row + x] = d[x];
  }
  return out;
}

function boxBlurSeparable(src: Float32Array, n: number, radius: number): Float32Array {
  const inv = 1 / (radius * 2 + 1);
  const tmp = new Float32Array(n * n);
  const dst = new Float32Array(n * n);

  for (let y = 0; y < n; y++) {
    const row = y * n;
    let sum = src[row] * (radius + 1);
    for (let x = 1; x <= radius; x++) sum += src[row + Math.min(n - 1, x)];
    for (let x = 0; x < n; x++) {
      tmp[row + x] = sum * inv;
      const addIdx = Math.min(n - 1, x + radius + 1);
      const subIdx = Math.max(0, x - radius);
      sum += src[row + addIdx] - src[row + subIdx];
    }
  }

  for (let x = 0; x < n; x++) {
    let sum = tmp[x] * (radius + 1);
    for (let y = 1; y <= radius; y++) sum += tmp[Math.min(n - 1, y) * n + x];
    for (let y = 0; y < n; y++) {
      dst[y * n + x] = sum * inv;
      const addIdx = Math.min(n - 1, y + radius + 1);
      const subIdx = Math.max(0, y - radius);
      sum += tmp[addIdx * n + x] - tmp[subIdx * n + x];
    }
  }

  return dst;
}

function getMascotSdfData(): MascotSdfData | null {
  if (cachedSdfData) return cachedSdfData;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = SDF_SIZE;
  canvas.height = SDF_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, SDF_SIZE, SDF_SIZE);
  ctx.save();
  ctx.translate(SDF_SIZE / 2, SDF_SIZE / 2);
  ctx.scale((SDF_SIZE / 2) * SVG_TO_WORLD, (SDF_SIZE / 2) * SVG_TO_WORLD);
  ctx.translate(-SVG_CX, -SVG_CY);
  ctx.fillStyle = '#ffffff';
  ctx.fill(new Path2D(MASCOT_BODY_PATH));
  ctx.restore();

  const img = ctx.getImageData(0, 0, SDF_SIZE, SDF_SIZE).data;
  const count = SDF_SIZE * SDF_SIZE;
  const INF = 1e12;
  const fOut = new Float32Array(count);
  const fIn = new Float32Array(count);
  const maskF = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const a = img[i * 4 + 3] / 255;
    maskF[i] = a;
    if (a >= 0.5) {
      fOut[i] = 0;
      fIn[i] = INF;
    } else {
      fOut[i] = INF;
      fIn[i] = 0;
    }
  }

  const distOut = edt2d(fOut, SDF_SIZE);
  const distIn = edt2d(fIn, SDF_SIZE);
  const pxToWorld = 2 / SDF_SIZE;
  const sdf = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    sdf[i] = (Math.sqrt(distOut[i]) - Math.sqrt(distIn[i])) * pxToWorld;
  }

  // Single light radius-1 pass removes 1px staircase jitter while keeping exact SVG arms & bottom dimple
  const smoothSdf = boxBlurSeparable(sdf, SDF_SIZE, 1);

  // 3-pass separable box blur (radius 24 at 512px) yields a C∞ smooth plush dome
  let dome = boxBlurSeparable(maskF, SDF_SIZE, 24);
  dome = boxBlurSeparable(dome, SDF_SIZE, 24);
  dome = boxBlurSeparable(dome, SDF_SIZE, 24);
  let maxDome = 1e-6;
  for (let i = 0; i < count; i++) {
    if (dome[i] > maxDome) maxDome = dome[i];
  }
  const invMax = 1 / maxDome;
  for (let i = 0; i < count; i++) {
    dome[i] *= invMax;
  }

  // Exact SVG eyes SDF rasterized with the exact same transform
  ctx.clearRect(0, 0, SDF_SIZE, SDF_SIZE);
  ctx.save();
  ctx.translate(SDF_SIZE / 2, SDF_SIZE / 2);
  ctx.scale((SDF_SIZE / 2) * SVG_TO_WORLD, (SDF_SIZE / 2) * SVG_TO_WORLD);
  ctx.translate(-SVG_CX, -SVG_CY);
  ctx.fillStyle = '#ffffff';
  ctx.fill(new Path2D(MASCOT_LEFT_EYE_PATH));
  ctx.fill(new Path2D(MASCOT_RIGHT_EYE_PATH));
  ctx.restore();

  const eyeImg = ctx.getImageData(0, 0, SDF_SIZE, SDF_SIZE).data;
  for (let i = 0; i < count; i++) {
    const a = eyeImg[i * 4 + 3] / 255;
    if (a >= 0.5) {
      fOut[i] = 0;
      fIn[i] = INF;
    } else {
      fOut[i] = INF;
      fIn[i] = 0;
    }
  }
  const eyeDistOut = edt2d(fOut, SDF_SIZE);
  const eyeDistIn = edt2d(fIn, SDF_SIZE);
  const rawEyeSdf = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    rawEyeSdf[i] = (Math.sqrt(eyeDistOut[i]) - Math.sqrt(eyeDistIn[i])) * pxToWorld;
  }
  const eyeSdf = boxBlurSeparable(rawEyeSdf, SDF_SIZE, 1);

  cachedSdfData = { size: SDF_SIZE, sdf: smoothSdf, dome, eyeSdf };
  return cachedSdfData;
}

const f32Buf = new Float32Array(1);
const u32Buf = new Uint32Array(f32Buf.buffer);

function floatToHalf(value: number): number {
  f32Buf[0] = value;
  const x = u32Buf[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x1000) >>> 13);
  }
  if (exp >= 31) {
    return sign | 0x7c00;
  }
  return sign | (exp << 10) | ((mant + 0x1000) >>> 13);
}

// ---------- WebGL2 Shaders ----------
const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D uSdfTex;
uniform int uSdfMode;
uniform vec2 uResolution;
uniform float uFovScale;
uniform mat3 uInvRotMat;
uniform vec2 uPullStretch;
uniform vec2 uSquash;
uniform vec2 uBend;
uniform vec2 uArmFlap;
uniform float uBreath;
uniform vec2 uLook;
uniform vec4 uExprA;
uniform vec4 uExprB;
uniform float uIsDark;
uniform float uOpacity;

out vec4 fragColor;

vec3 sampleTexBicubic(vec2 uv) {
  vec2 texSize = vec2(512.0);
  vec2 p = uv * texSize - 0.5;
  vec2 f = fract(p);
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 / 6.0) * (-f3 + 3.0 * f2 - 3.0 * f + 1.0);
  vec2 w1 = (1.0 / 6.0) * (3.0 * f3 - 6.0 * f2 + 4.0);
  vec2 w2 = (1.0 / 6.0) * (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0);
  vec2 w3 = (1.0 / 6.0) * f3;
  vec2 s0 = w0 + w1;
  vec2 s1 = w2 + w3;
  vec2 t0 = (p - f + 0.5 + w1 / s0 - 1.0) / texSize;
  vec2 t1 = (p - f + 0.5 + w3 / s1 + 1.0) / texSize;
  vec3 c00 = texture(uSdfTex, clamp(vec2(t0.x, t0.y), vec2(0.002), vec2(0.998))).rgb;
  vec3 c10 = texture(uSdfTex, clamp(vec2(t1.x, t0.y), vec2(0.002), vec2(0.998))).rgb;
  vec3 c01 = texture(uSdfTex, clamp(vec2(t0.x, t1.y), vec2(0.002), vec2(0.998))).rgb;
  vec3 c11 = texture(uSdfTex, clamp(vec2(t1.x, t1.y), vec2(0.002), vec2(0.998))).rgb;
  return mix(mix(c00, c10, s1.x), mix(c01, c11, s1.x), s1.y);
}

vec2 sampleField(vec2 pxy) {
  vec2 uv = vec2(pxy.x * 0.5 + 0.5, -pxy.y * 0.5 + 0.5);
  vec2 clampedUv = clamp(uv, vec2(0.002), vec2(0.998));
  vec3 raw = sampleTexBicubic(clampedUv);
  float d2 = (uSdfMode == 0) ? raw.r : (raw.r * 2.0 - 1.0);
  vec2 over = max(abs(pxy) - vec2(0.992), vec2(0.0));
  d2 += length(over);
  return vec2(d2, raw.g);
}

float sampleEyeSdf(vec2 pxy) {
  vec2 uv = vec2(pxy.x * 0.5 + 0.5, -pxy.y * 0.5 + 0.5);
  vec2 clampedUv = clamp(uv, vec2(0.002), vec2(0.998));
  float rawB = sampleTexBicubic(clampedUv).b;
  float dEye = (uSdfMode == 0) ? rawB : (rawB * 2.0 - 1.0);
  vec2 over = max(abs(pxy) - vec2(0.992), vec2(0.0));
  dEye += length(over);
  return dEye;
}

float sdBody(vec3 p) {
  float armMask = smoothstep(0.36, 0.68, abs(p.x));
  float armShift = (p.x < 0.0) ? uArmFlap.x : uArmFlap.y;
  vec2 pSample = vec2(p.x, p.y - armShift * armMask);
  vec2 f = sampleField(pSample);
  float d2 = f.x;
  float dome = f.y;
  float r = 0.16;
  float k = 0.045;
  float rEff = 0.5 * (r + sqrt(r * r + k * k));
  float zScale = 1.00 + (0.48 + uBreath * 0.06) * dome;
  float u = d2 + r;
  float qx = 0.5 * (u + sqrt(u * u + k * k));
  float qz = p.z / zScale;
  return (length(vec2(qx, qz)) - rEff) * 0.58;
}

vec3 deformPoint(vec3 pView) {
  vec3 q = pView;
  // Gentle velocity/turn shear bend so the plush silhouette drags organically
  q.x -= uBend.x * (q.y * 0.55 + q.y * q.y * 0.30);
  // Bottom-heavy marshmallow squash flare on landing/compression
  float belly = clamp(0.30 - q.y, 0.0, 1.0);
  q.x /= (1.0 + uBend.y * belly * 0.24);

  float volZ = sqrt(max(0.25, uSquash.x * uSquash.y));
  q = vec3(q.x / uSquash.x, q.y / uSquash.y, q.z * volZ);
  float s = length(uPullStretch);
  if (s > 0.0005) {
    vec2 dir = uPullStretch / s;
    vec2 perp = vec2(-dir.y, dir.x);
    float along = dot(q.xy, dir);
    float across = dot(q.xy, perp);
    float stretch = 1.0 + s;
    float invSqrt = inversesqrt(stretch);
    q.xy = dir * (along / stretch) + perp * (across / invSqrt);
    q.z = q.z / invSqrt;
  }
  return uInvRotMat * q;
}

float mapScene(vec3 pView) {
  bool deforming =
    length(uPullStretch) > 0.0005 ||
    length(uBend) > 0.01 ||
    length(uArmFlap) > 0.005;
  float scaleSafety = deforming ? 0.84 : 1.0;
  return sdBody(deformPoint(pView)) * scaleSafety;
}

vec3 calcNormal(vec3 pView) {
  float eps = 0.0065;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapScene(pView + k.xyy * eps) +
    k.yyx * mapScene(pView + k.yyx * eps) +
    k.yxy * mapScene(pView + k.yxy * eps) +
    k.xxx * mapScene(pView + k.xxx * eps)
  );
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

float sdCapsule(vec2 p, float halfH, float rad) {
  vec2 q = p;
  q.y -= clamp(q.y, -halfH, halfH);
  return length(q) - rad;
}

float sdSmileArc(vec2 p, float span, float height, float stroke) {
  vec2 p0 = vec2(-span, 0.0);
  vec2 p1 = vec2(-span * 0.62, height * 0.62);
  vec2 p2 = vec2(-span * 0.24, height * 0.94);
  vec2 p3 = vec2(span * 0.24, height * 0.94);
  vec2 p4 = vec2(span * 0.62, height * 0.62);
  vec2 p5 = vec2(span, 0.0);
  float d = min(sdSegment(p, p0, p1), sdSegment(p, p1, p2));
  d = min(d, sdSegment(p, p2, p3));
  d = min(d, sdSegment(p, p3, p4));
  d = min(d, sdSegment(p, p4, p5));
  return d - stroke;
}

float sdEyeChevron(vec2 p, float flipX, float halfW, float halfH, float stroke) {
  vec2 q = vec2(p.x * flipX, p.y);
  float d1 = sdSegment(q, vec2(-halfW, halfH), vec2(halfW, 0.0));
  float d2 = sdSegment(q, vec2(halfW, 0.0), vec2(-halfW, -halfH));
  return min(d1, d2) - stroke;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;
  vec3 ro = vec3(0.0, 0.0, 3.25);
  vec3 rd = normalize(vec3(ndc * uFovScale, -1.0));

  // Analytical bounding sphere intersection
  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.12 * 1.12;
  float disc = b * b - c;
  if (disc < 0.0) {
    fragColor = vec4(0.0);
    return;
  }
  float sq = sqrt(disc);
  float tMin = max(0.0, -b - sq);
  float tMax = -b + sq;

  float t = tMin;
  float pixelRadius = (2.0 * uFovScale) / max(uResolution.y, 1.0);
  float bestRatio = 10.0;
  float bestT = tMin;
  bool hit = false;

  for (int i = 0; i < 72; i++) {
    vec3 pos = ro + rd * t;
    float d = mapScene(pos);
    float ratio = d / max(pixelRadius * t, 1e-5);
    if (ratio < bestRatio) {
      bestRatio = ratio;
      bestT = t;
    }
    if (d < 0.0005) {
      hit = true;
      break;
    }
    t += max(d, 0.0005);
    if (t > tMax) break;
  }

  float cov = 0.0;
  float hitT = t;
  if (hit) {
    cov = 1.0;
  } else if (bestRatio < 1.0) {
    cov = clamp(1.0 - bestRatio, 0.0, 1.0);
    hitT = bestT;
  } else {
    fragColor = vec4(0.0);
    return;
  }

  vec3 pView = ro + rd * hitT;
  vec3 N = calcNormal(pView);
  vec3 V = -rd;
  vec3 pLocal = deformPoint(pView);
  vec3 localN = normalize(uInvRotMat * N);

  // Bright crisp pure-white studio lighting matching the iconic Pokat SVG
  vec3 L1 = normalize(vec3(-0.22, 0.45, 0.92));
  vec3 L2 = normalize(vec3(0.60, -0.35, -0.45));
  float diff1 = clamp((dot(N, L1) + 0.68) / 1.68, 0.0, 1.0);
  float diff2 = clamp((dot(N, L2) + 0.50) / 1.50, 0.0, 1.0);
  float ao = 0.94 + 0.06 * smoothstep(-0.85, 0.45, N.y);

  vec3 shadowCol = mix(vec3(0.84, 0.90, 0.97), vec3(0.79, 0.86, 0.95), uIsDark);
  vec3 col = mix(shadowCol, vec3(1.0), smoothstep(0.04, 0.92, diff1));
  col *= ao;
  col += vec3(0.03, 0.055, 0.095) * diff2;

  vec3 H1 = normalize(L1 + V);
  float ndh = max(dot(N, H1), 0.0);
  col += vec3(pow(ndh, 16.0) * 0.06 + pow(ndh, 52.0) * 0.08);

  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.5);
  if (uIsDark < 0.5) {
    col = mix(col, vec3(0.80, 0.88, 0.97), fres * 0.42);
  } else {
    col += vec3(0.08, 0.14, 0.24) * fres;
  }

  // Subtle back dimple hint when spun 180° (clean soft tone, zero eye bleed)
  if (pLocal.z < -0.05 && localN.z < -0.15) {
    float dBack = length((pLocal.xy - vec2(0.0, -0.02)) * vec2(1.0, 1.45));
    float dimple = smoothstep(0.24, 0.0, dBack) * clamp(-localN.z, 0.0, 1.0);
    col = mix(col, mix(vec3(0.89, 0.94, 0.99), vec3(0.85, 0.91, 0.98), uIsDark), dimple * 0.30);
  }

  // Surface-conforming exact SVG eyes on front hemisphere only
  if (pLocal.z > 0.015 && localN.z > 0.12) {
    float frontFade = smoothstep(0.12, 0.30, localN.z) * smoothstep(0.015, 0.075, pLocal.z);
    float cs = cos(0.097);
    float sn = sin(0.097);
    // Column-major: qx = cs*x + sn*y, qy = -sn*x + cs*y (aligns BOTH SVG eyes onto qy = 0)
    mat2 toAligned = mat2(cs, -sn, sn, cs);
    mat2 fromAligned = mat2(cs, sn, -sn, cs);

    vec2 pEye = pLocal.xy - uLook;
    vec2 qAligned = toAligned * pEye;
    vec2 pl = qAligned - vec2(-0.1453, 0.0);
    vec2 pr = qAligned - vec2(0.1453, 0.0);
    float aa = max(pixelRadius * hitT * 1.10, 0.0042);
    vec3 eyeCol = vec3(0.067, 0.094, 0.153);

    float wHappy = clamp(uExprA.x, 0.0, 1.0);
    float wSleepy = clamp(uExprA.y, 0.0, 1.0);
    float wError = clamp(uExprA.z, 0.0, 1.0);
    float wSurp = clamp(uExprA.w, 0.0, 1.0);
    float blink = clamp(uExprB.x, 0.0, 1.0);
    float wWorking = clamp(uExprB.y, 0.0, 1.0);
    float wApproval = clamp(uExprB.z, 0.0, 1.0);

    // Soft rosy blush on happy, gentle fluster blush on error
    vec2 blL = (pl - vec2(-0.135, -0.115)) / vec2(0.088, 0.048);
    vec2 blR = (pr - vec2(0.135, -0.115)) / vec2(0.088, 0.048);
    float blush = max(smoothstep(1.0, 0.15, length(blL)), smoothstep(1.0, 0.15, length(blR)));
    float blushAmt = clamp(wHappy * 0.25 + wError * 0.14, 0.0, 0.30) * blush * frontFade;
    vec3 blushCol = mix(vec3(1.0, 0.56, 0.69), vec3(1.0, 0.44, 0.48), clamp(wError, 0.0, 1.0));
    col = mix(col, blushCol, blushAmt);

    // Base exact SVG eye with smooth asymmetric upper-lid blink & dilation
    float eyeScaleX = (1.0 + 0.08 * wSurp + 0.05 * wApproval) * (1.0 + 0.09 * blink);
    float eyeScaleY = (1.0 + 0.14 * wSurp + 0.07 * wApproval) * max(0.11, mix(1.0, 0.13, blink));
    float blinkShiftY = blink * -0.018;
    vec2 qSample = (qAligned.x < 0.0)
      ? vec2(-0.1453, 0.0) + vec2(pl.x / eyeScaleX, (pl.y - blinkShiftY) / eyeScaleY)
      : vec2(0.1453, 0.0) + vec2(pr.x / eyeScaleX, (pr.y - blinkShiftY) / eyeScaleY);
    vec2 pSample = fromAligned * qSample;
    float dEye = sampleEyeSdf(pSample) * min(eyeScaleX, eyeScaleY);
    float mNormal = smoothstep(aa, -aa, dEye);

    // Continuous special-expression eye masks
    float dHappy = min(
      sdSmileArc(pl - vec2(0.0, -0.026 + (1.0 - wHappy) * -0.016), 0.072, 0.056 * mix(0.30, 1.0, wHappy), 0.026),
      sdSmileArc(pr - vec2(0.0, -0.026 + (1.0 - wHappy) * -0.016), 0.072, 0.056 * mix(0.30, 1.0, wHappy), 0.026)
    );
    float mHappy = smoothstep(aa, -aa, dHappy);

    float dSleepy = min(
      sdSmileArc(pl - vec2(0.0, 0.022), 0.068, -0.036 * mix(0.25, 1.0, wSleepy), 0.024),
      sdSmileArc(pr - vec2(0.0, 0.022), 0.068, -0.036 * mix(0.25, 1.0, wSleepy), 0.024)
    );
    float mSleepy = smoothstep(aa, -aa, dSleepy);

    float dError = min(
      sdEyeChevron(pl, 1.0, 0.056, 0.054, 0.024),
      sdEyeChevron(pr, -1.0, 0.056, 0.054, 0.024)
    );
    float mError = smoothstep(aa, -aa, dError);

    float specialW = clamp(wHappy + wSleepy + wError, 0.0, 1.0);
    float specialMask = (mHappy * wHappy + mSleepy * wSleepy + mError * wError) / max(specialW, 1e-4);
    float m = mix(mNormal, specialMask, smoothstep(0.05, 0.95, specialW)) * frontFade;
    col = mix(col, eyeCol, m);

    // Subtle pulsing blue focus glint while actively working / streaming
    if (wWorking > 0.01) {
      vec2 dotOff = vec2(-0.004, 0.028);
      float dDot = min(length(pl - dotOff), length(pr - dotOff));
      float pulse = 0.62 + 0.38 * sin(uExprB.w);
      float g = smoothstep(0.015 + aa * 0.5, 0.015 - aa * 0.5, dDot) * frontFade * m;
      col = mix(col, vec3(0.231, 0.510, 0.965), g * 0.88 * pulse * wWorking * (1.0 - specialW));
    }
  }

  col = clamp(col, 0.0, 1.0);
  float finalAlpha = clamp(cov * uOpacity, 0.0, 1.0);
  fragColor = vec4(col * finalAlpha, finalAlpha);
}
`;

interface GlBundle {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  sdfTex: WebGLTexture;
  sdfMode: number;
  uResolution: WebGLUniformLocation | null;
  uFovScale: WebGLUniformLocation | null;
  uInvRotMat: WebGLUniformLocation | null;
  uPullStretch: WebGLUniformLocation | null;
  uSquash: WebGLUniformLocation | null;
  uBend: WebGLUniformLocation | null;
  uArmFlap: WebGLUniformLocation | null;
  uBreath: WebGLUniformLocation | null;
  uLook: WebGLUniformLocation | null;
  uExprA: WebGLUniformLocation | null;
  uExprB: WebGLUniformLocation | null;
  uIsDark: WebGLUniformLocation | null;
  uOpacity: WebGLUniformLocation | null;
  uSdfTex: WebGLUniformLocation | null;
  uSdfMode: WebGLUniformLocation | null;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createSdfTexture(
  gl: WebGL2RenderingContext,
  data: MascotSdfData,
): { tex: WebGLTexture; mode: number } | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);

  // Flush any prior GL error before probing RG16F
  while (gl.getError() !== gl.NO_ERROR) {
    // clear
  }

  const count = data.size * data.size;
  const rgba16 = new Uint16Array(count * 4);
  const oneHalf = floatToHalf(1.0);
  for (let i = 0; i < count; i++) {
    rgba16[i * 4] = floatToHalf(data.sdf[i]);
    rgba16[i * 4 + 1] = floatToHalf(data.dome[i]);
    rgba16[i * 4 + 2] = floatToHalf(data.eyeSdf[i]);
    rgba16[i * 4 + 3] = oneHalf;
  }
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA16F,
    data.size,
    data.size,
    0,
    gl.RGBA,
    gl.HALF_FLOAT,
    rgba16,
  );
  if (gl.getError() === gl.NO_ERROR) {
    return { tex, mode: 0 };
  }

  // Safe RGBA8 fallback
  const rgba8 = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    rgba8[i * 4] = Math.round(clamp(data.sdf[i] * 0.5 + 0.5, 0, 1) * 255);
    rgba8[i * 4 + 1] = Math.round(clamp(data.dome[i], 0, 1) * 255);
    rgba8[i * 4 + 2] = Math.round(clamp(data.eyeSdf[i] * 0.5 + 0.5, 0, 1) * 255);
    rgba8[i * 4 + 3] = 255;
  }
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    data.size,
    data.size,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    rgba8,
  );
  if (gl.getError() !== gl.NO_ERROR) {
    gl.deleteTexture(tex);
    return null;
  }
  return { tex, mode: 1 };
}

function initWebGlBundle(canvas: HTMLCanvasElement): GlBundle | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
    powerPreference: 'default',
  });
  if (!gl) return null;

  const sdfData = getMascotSdfData();
  if (!sdfData) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const texInfo = createSdfTexture(gl, sdfData);
  if (!texInfo) {
    gl.deleteProgram(program);
    return null;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  if (!vao || !vbo) {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    gl.deleteTexture(texInfo.tex);
    gl.deleteProgram(program);
    return null;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  return {
    gl,
    program,
    vao,
    vbo,
    sdfTex: texInfo.tex,
    sdfMode: texInfo.mode,
    uResolution: gl.getUniformLocation(program, 'uResolution'),
    uFovScale: gl.getUniformLocation(program, 'uFovScale'),
    uInvRotMat: gl.getUniformLocation(program, 'uInvRotMat'),
    uPullStretch: gl.getUniformLocation(program, 'uPullStretch'),
    uSquash: gl.getUniformLocation(program, 'uSquash'),
    uBend: gl.getUniformLocation(program, 'uBend'),
    uArmFlap: gl.getUniformLocation(program, 'uArmFlap'),
    uBreath: gl.getUniformLocation(program, 'uBreath'),
    uLook: gl.getUniformLocation(program, 'uLook'),
    uExprA: gl.getUniformLocation(program, 'uExprA'),
    uExprB: gl.getUniformLocation(program, 'uExprB'),
    uIsDark: gl.getUniformLocation(program, 'uIsDark'),
    uOpacity: gl.getUniformLocation(program, 'uOpacity'),
    uSdfTex: gl.getUniformLocation(program, 'uSdfTex'),
    uSdfMode: gl.getUniformLocation(program, 'uSdfMode'),
  };
}

function disposeGlBundle(bundle: GlBundle): void {
  const { gl } = bundle;
  gl.deleteBuffer(bundle.vbo);
  gl.deleteVertexArray(bundle.vao);
  gl.deleteTexture(bundle.sdfTex);
  gl.deleteProgram(bundle.program);
}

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
  const height = Math.round((SVG_H / SVG_W) * size);
  const canvasCssSize = Math.round(size * CANVAS_PAD_SCALE);

  const stageRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLSpanElement>(null);
  const moverRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glBundleRef = useRef<GlBundle | null>(null);
  const invMatRef = useRef<Float32Array>(new Float32Array(9));
  const flatSvgRef = useRef<SVGSVGElement>(null);
  const eyeTrackRef = useRef<SVGGElement>(null);

  const prevStateRef = useRef<MascotState>(state);
  const [justFinished, setJustFinished] = useState(false);
  const [overrideMood, setOverrideMood] = useState<MoodExpression | null>(null);
  const [isDraggingUI, setIsDraggingUI] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const moodTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const isDarkRef = useRef<boolean>(readIsDarkMode());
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
    quat: quatIdentity() as Quat,
    omegaX: 0,
    omegaY: 0,
    omegaZ: 0,
    posX: 0,
    posY: 0,
    velPosX: 0,
    velPosY: 0,
    stretchX: 0,
    stretchY: 0,
    velStretchX: 0,
    velStretchY: 0,
    scaleX: 1,
    scaleY: 1,
    velScaleX: 0,
    velScaleY: 0,
    bendX: 0,
    bendY: 0,
    velBendX: 0,
    velBendY: 0,
    armL: 0,
    armR: 0,
    velArmL: 0,
    velArmR: 0,
    breath: 0,
    exprHappy: 0,
    exprSleepy: 0,
    exprError: 0,
    exprSurprised: 0,
    exprWorking: 0,
    exprApproval: 0,
    pulsePhase: 0,
    popPhase: 'none' as PopPhase,
    popElapsed: 0,
    popScale: 1,
    popOpacity: 1,
    launchStartX: 0,
    launchStartY: 0,
    launchDirX: 0,
    launchDirY: 0,
    launchStartQuat: quatIdentity() as Quat,
    cursorLookX: 0,
    cursorLookY: 0,
    targetLookX: 0,
    targetLookY: 0,
    hoverTiltX: 0,
    hoverTiltY: 0,
    hovering: false,
    dragging: false,
    didDrag: false,
    pullingMood: false,
    dragStartX: 0,
    dragStartY: 0,
    lastPointerX: 0,
    lastPointerY: 0,
    lastMoveAt: 0,
    blinkValue: 0,
    blinkTimer: 3.0,
    blinkPhase: 0,
    doubleBlinkPending: false,
    doubleBlinkGap: 0,
    prevPosY: 0,
    crouchTimer: 0,
    crouchKind: 'none' as 'none' | 'tap' | 'double' | 'done',
    crouchSide: 1,
    waveTimer: 0,
    petLastX: 0,
    petLastDir: 0,
    petReversals: 0,
    petWindowStart: 0,
    petCooldownUntil: 0,
    thinkPoseIdx: 0,
    thinkPoseTimer: 0,
    time: 0,
    idleBehavior: 'none' as IdleBehavior,
    idleBehaviorEnd: 0,
    frozen: false,
    errorStart: 0,
    rafId: null as number | null,
    lastFrameAt: 0,
  });

  const effectiveState: MascotState = justFinished && state === 'idle' ? 'done' : state;
  const effectiveStateRef = useRef<MascotState>(effectiveState);
  effectiveStateRef.current = effectiveState;

  const activeMood: MoodExpression = overrideMood ?? stateToMood(effectiveState);
  const activeMoodRef = useRef<MoodExpression>(activeMood);
  activeMoodRef.current = activeMood;

  const flashMood = useCallback((mood: MoodExpression, durationMs: number) => {
    setOverrideMood(mood);
    if (moodTimerRef.current !== null) {
      window.clearTimeout(moodTimerRef.current);
    }
    moodTimerRef.current = window.setTimeout(() => {
      moodTimerRef.current = null;
      setOverrideMood(null);
    }, durationMs);
  }, []);

  const renderFrame = useCallback(() => {
    const p = physicsRef.current;

    if (moverRef.current) {
      moverRef.current.style.transform = `translate3d(calc(-50% + ${p.posX.toFixed(2)}px), calc(-50% + ${p.posY.toFixed(2)}px), 0) scale(${p.popScale.toFixed(3)})`;
      moverRef.current.style.opacity = p.popOpacity.toFixed(3);
    }

    if (glowRef.current) {
      const st = effectiveStateRef.current;
      const breathGlow = 1 + p.breath * 0.055;
      const activeBoost =
        st === 'working' || st === 'streaming'
          ? 0.09 * (0.5 + 0.5 * Math.sin(p.pulsePhase))
          : st === 'thinking'
            ? 0.06 * (0.5 + 0.5 * Math.sin(p.time * 2.4))
            : 0;
      const gScale = (0.55 + 0.45 * p.popScale) * (breathGlow + activeBoost);
      const baseOp = isActiveState(st) ? 0.9 : 0.72;
      glowRef.current.style.transform = `translate3d(${(p.posX * 0.88).toFixed(2)}px, ${(p.posY * 0.88).toFixed(2)}px, 0) scale(${gScale.toFixed(3)})`;
      glowRef.current.style.opacity = clamp(p.popOpacity * (baseOp + activeBoost * 0.8), 0, 1).toFixed(3);
    }

    if (shadowRef.current) {
      const lift = clamp(-p.posY, -10, 42);
      const distFade = clamp(1 - Math.hypot(p.posX, p.posY) / 140, 0.15, 1);
      const sx = clamp((1 - lift / 115) * (0.88 + 0.12 * p.scaleX), 0.52, 1.18);
      const sy = clamp(1 - lift / 160, 0.65, 1.08);
      const op = clamp((0.92 - lift / 64) * distFade * p.popOpacity, 0, 1);
      shadowRef.current.style.transform = `translateX(calc(-50% + ${(p.posX * 0.55).toFixed(1)}px)) scale(${sx.toFixed(2)}, ${sy.toFixed(2)})`;
      shadowRef.current.style.opacity = op.toFixed(2);
    }

    const bundle = glBundleRef.current;
    const canvas = canvasRef.current;
    if (!bundle || !canvas) return;

    const { gl } = bundle;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetPx = Math.max(2, Math.round(canvasCssSize * dpr));
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (p.popOpacity <= 0.005) return;

    let lx = p.cursorLookX;
    let ly = p.cursorLookY;
    const st = effectiveStateRef.current;
    if (!p.frozen) {
      if (st === 'thinking') {
        const pose = p.thinkPoseIdx % 3;
        const tgx = pose === 0 ? -0.042 : pose === 1 ? 0.044 : 0.0;
        const tgy = pose === 0 ? 0.032 : pose === 1 ? 0.028 : 0.038;
        lx = tgx + Math.sin(p.time * 1.3) * 0.006;
        ly = tgy + Math.cos(p.time * 1.1) * 0.004;
      } else if (st === 'working') {
        lx = Math.sin(p.time * 4.2) * 0.032;
        ly = Math.cos(p.time * 4.2) * 0.01;
      } else if (st === 'streaming') {
        lx = 0;
        ly = Math.sin(p.time * 5.0) * 0.014;
      } else if (st === 'idle' && p.idleBehavior === 'peek_left') {
        lx = -0.05;
        ly = -0.006;
      } else if (st === 'idle' && p.idleBehavior === 'peek_right') {
        lx = 0.05;
        ly = -0.006;
      }
    }
    lx = clamp(lx, -0.052, 0.052);
    ly = clamp(ly, -0.046, 0.046);

    const invMat = invMatRef.current;
    quatToInvMat3(p.quat, invMat);

    const fovScale = (0.77 * (canvasCssSize / Math.max(size, 1))) / 3.06;

    gl.useProgram(bundle.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bundle.sdfTex);
    gl.uniform1i(bundle.uSdfTex, 0);
    gl.uniform1i(bundle.uSdfMode, bundle.sdfMode);
    gl.uniform2f(bundle.uResolution, canvas.width, canvas.height);
    gl.uniform1f(bundle.uFovScale, fovScale);
    gl.uniformMatrix3fv(bundle.uInvRotMat, false, invMat);
    gl.uniform2f(bundle.uPullStretch, p.stretchX, p.stretchY);
    gl.uniform2f(bundle.uSquash, p.scaleX, p.scaleY);
    gl.uniform2f(bundle.uBend, clamp(p.bendX, -0.22, 0.22), clamp(p.bendY, -0.25, 0.35));
    gl.uniform2f(bundle.uArmFlap, clamp(p.armL, -0.065, 0.065), clamp(p.armR, -0.065, 0.065));
    gl.uniform1f(bundle.uBreath, clamp(p.breath, -1, 1));
    gl.uniform2f(bundle.uLook, lx, ly);
    gl.uniform4f(
      bundle.uExprA,
      clamp(p.exprHappy, 0, 1),
      clamp(p.exprSleepy, 0, 1),
      clamp(p.exprError, 0, 1),
      clamp(p.exprSurprised, 0, 1),
    );
    gl.uniform4f(
      bundle.uExprB,
      clamp(p.blinkValue, 0, 1),
      clamp(p.exprWorking, 0, 1),
      clamp(p.exprApproval, 0, 1),
      p.pulsePhase,
    );
    gl.uniform1f(bundle.uIsDark, isDarkRef.current ? 1 : 0);
    gl.uniform1f(bundle.uOpacity, 1);

    gl.bindVertexArray(bundle.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }, [canvasCssSize, size]);

  const stepPhysics = useCallback(
    (dt: number, now: number) => {
      const p = physicsRef.current;
      p.time += dt;
      p.pulsePhase += dt * 4.8;

      const st = effectiveStateRef.current;
      const reduced = reducedMotionRef.current;

      // Smooth cursor eye tracking (eyes lead, head follows in 3D below)
      const lookAlpha = 1 - Math.exp(-16 * dt);
      p.cursorLookX += (p.targetLookX - p.cursorLookX) * lookAlpha;
      p.cursorLookY += (p.targetLookY - p.cursorLookY) * lookAlpha;

      // Continuous expression weight smoothing (zero hard cuts)
      const targetMood: MoodExpression = p.pullingMood ? 'pulling' : activeMoodRef.current;
      applyMoodTargets(targetMood, p, reduced ? 1 : 1 - Math.exp(-12 * dt));

      // Layered organic breathing
      const breathFreq = st === 'loading_model' ? 0.92 : st === 'working' ? 2.15 : 1.55;
      p.breath = reduced
        ? 0
        : 0.65 * Math.sin(p.time * breathFreq) + 0.35 * Math.sin(p.time * (breathFreq * 0.52) + 1.1);

      // Asymmetrical natural blink (fast close, brief hold, soft open + ~22% double-blink)
      const canBlink = (animateIdle || float) && targetMood === 'normal' && !p.pullingMood && !reduced;
      if (canBlink) {
        if (p.blinkPhase === 0) {
          if (p.doubleBlinkPending) {
            p.doubleBlinkGap -= dt;
            if (p.doubleBlinkGap <= 0) {
              p.doubleBlinkPending = false;
              p.blinkPhase = 0.001;
            }
          } else {
            p.blinkTimer -= dt;
            if (p.blinkTimer <= 0) {
              p.blinkPhase = 0.001;
            }
          }
        } else {
          p.blinkPhase += dt;
          if (p.blinkPhase < 0.055) {
            const u = p.blinkPhase / 0.055;
            p.blinkValue = u * u * u;
          } else if (p.blinkPhase < 0.075) {
            p.blinkValue = 1;
          } else if (p.blinkPhase < 0.175) {
            const u = (p.blinkPhase - 0.075) / 0.1;
            p.blinkValue = 1 - (1 - (1 - u) * (1 - u));
          } else {
            p.blinkPhase = 0;
            p.blinkValue = 0;
            if (Math.random() < 0.22 && !p.doubleBlinkPending) {
              p.doubleBlinkPending = true;
              p.doubleBlinkGap = 0.13;
            } else {
              p.blinkTimer = 2.8 + Math.random() * 2.9;
            }
          }
        }
      } else {
        p.blinkValue = 0;
        p.blinkPhase = 0;
        p.doubleBlinkPending = false;
      }

      // Clear expired idle micro-behavior
      if (p.idleBehavior !== 'none' && now > p.idleBehaviorEnd) {
        p.idleBehavior = 'none';
      }

      // Thinking pose phrasing (purposeful ponder poses, not a sine pendulum)
      if (st === 'thinking') {
        p.thinkPoseTimer -= dt;
        if (p.thinkPoseTimer <= 0) {
          p.thinkPoseIdx = (p.thinkPoseIdx + 1) % 3;
          p.thinkPoseTimer = 2.3 + Math.random() * 0.8;
        }
      } else {
        p.thinkPoseTimer = 0.2;
      }

      if (p.waveTimer > 0) {
        p.waveTimer = Math.max(0, p.waveTimer - dt);
      }

      // Pull-away launch & elastic return state machine
      if (p.popPhase !== 'none') {
        p.popElapsed += dt;
        if (p.popPhase === 'launching') {
          const t = clamp(p.popElapsed / 0.22, 0, 1);
          const easeIn = t * t;
          const travel = Math.max(66, size * 0.92) * easeIn;
          p.posX = p.launchStartX + p.launchDirX * travel;
          p.posY = p.launchStartY + p.launchDirY * travel;
          p.stretchX += (p.launchDirX * 0.22 - p.stretchX) * Math.min(1, dt * 20);
          p.stretchY += (-p.launchDirY * 0.22 - p.stretchY) * Math.min(1, dt * 20);
          p.popScale = 1 - 0.74 * easeIn;
          p.popOpacity = 1 - easeIn;
          const spinQ = quatFromAxisAngle(-p.launchDirY, p.launchDirX, 0.25, t * 2.1);
          p.quat = quatNormalize(quatMul(spinQ, p.launchStartQuat));

          if (t >= 1) {
            p.popPhase = 'away';
            p.popElapsed = 0;
            p.popOpacity = 0;
            p.posX = 0;
            p.posY = 0;
            p.stretchX = 0;
            p.stretchY = 0;
            p.velPosX = 0;
            p.velPosY = 0;
            p.velStretchX = 0;
            p.velStretchY = 0;
            p.bendX = 0;
            p.bendY = 0;
            p.velBendX = 0;
            p.velBendY = 0;
            p.armL = 0;
            p.armR = 0;
            p.velArmL = 0;
            p.velArmR = 0;
            p.omegaX = 0;
            p.omegaY = 0;
            p.omegaZ = 0;
            p.pullingMood = false;
            p.quat = quatFromEulerYXZ(0.45, -0.22, 0.14);
          }
          return;
        }

        if (p.popPhase === 'away') {
          p.popOpacity = 0;
          if (p.popElapsed >= 0.48) {
            p.popPhase = 'returning';
            p.popElapsed = 0;
            p.posX = 0;
            p.posY = -12;
            p.velPosX = 0;
            p.velPosY = 0;
            p.popScale = 0.52;
            p.scaleX = 1.06;
            p.scaleY = 0.94;
            p.armL = 0.045;
            p.armR = 0.045;
            p.waveTimer = 0.95;
            p.quat = quatFromEulerYXZ(-0.95, 0.24, 0.1);
            flashMood('happy', 850);
          }
          return;
        }

        if (p.popPhase === 'returning') {
          const t = clamp(p.popElapsed / 0.56, 0, 1);
          const fadeT = clamp(p.popElapsed / 0.18, 0, 1);
          p.popOpacity = fadeT;
          const spring = 1 - Math.exp(-7.4 * t) * Math.cos(t * Math.PI * 2.15);
          p.popScale = 0.52 + 0.48 * spring;
          p.posY += (0 - p.posY) * Math.min(1, dt * 11);
          p.quat = quatSlerp(p.quat, quatIdentity(), 1 - Math.exp(-7.2 * dt));
          p.scaleX += (1 - p.scaleX) * Math.min(1, dt * 10);
          p.scaleY += (1 - p.scaleY) * Math.min(1, dt * 10);
          p.armL += (Math.sin(p.time * 14) * 0.04 - p.armL) * Math.min(1, dt * 10);
          p.armR += (Math.sin(p.time * 14 + 0.5) * 0.04 - p.armR) * Math.min(1, dt * 10);

          if (t >= 1) {
            p.popPhase = 'none';
            p.popElapsed = 0;
            p.popScale = 1;
            p.popOpacity = 1;
            p.posX = 0;
            p.posY = 0;
            p.scaleX = 1;
            p.scaleY = 1;
          }
          return;
        }
      }

      // 2-phase anticipation crouch before hops / celebrations
      let crouchYaw = 0;
      let crouchRoll = 0;
      let crouchPosY = 0;
      let crouchScaleX = 1;
      let crouchScaleY = 1;
      let crouchArmOffset = 0;
      if (p.crouchTimer > 0) {
        p.crouchTimer -= dt;
        crouchPosY = 3.2;
        crouchScaleX = 1.11;
        crouchScaleY = 0.89;
        crouchArmOffset = -0.042;
        crouchRoll = -0.09 * p.crouchSide;
        crouchYaw = -0.14 * p.crouchSide;
        if (p.crouchTimer <= 0) {
          const kind = p.crouchKind;
          const side = p.crouchSide;
          p.crouchKind = 'none';
          if (kind === 'double') {
            p.omegaY += 14.5 * side;
            p.velPosY -= 220;
            p.scaleX = 0.89;
            p.scaleY = 1.13;
            p.armL = 0.05;
            p.armR = 0.05;
            p.waveTimer = 1.15;
            flashMood('happy', 1150);
          } else if (kind === 'done') {
            p.omegaY += 11.5;
            p.velPosY -= 195;
            p.scaleX = 0.9;
            p.scaleY = 1.12;
            p.armL = 0.05;
            p.armR = 0.05;
            p.waveTimer = 1.3;
          } else if (kind === 'tap') {
            p.omegaZ += 2.6 * side;
            p.omegaY += 3.8 * side;
            p.velPosY -= 185;
            p.scaleX = 0.91;
            p.scaleY = 1.11;
            p.armL = 0.042;
            p.armR = 0.042;
            p.waveTimer = 0.65;
            flashMood('happy', 780);
          }
        }
      }

      // Expressive state choreography
      let targetYaw = 0;
      let targetPitch = 0;
      let targetRoll = 0;
      let targetPosX = 0;
      let targetPosY = 0;
      let targetScaleX = 1;
      let targetScaleY = 1;
      let targetArmL = 0;
      let targetArmR = 0;

      if (!reduced) {
        if (st === 'loading_model') {
          targetYaw += Math.sin(p.time * 0.72) * 0.14;
          targetRoll = Math.sin(p.time * 0.62) * 0.07;
          targetPosY = Math.sin(p.time * 0.92) * 2.2;
          targetArmL = -0.014 + p.breath * 0.01;
          targetArmR = -0.014 - p.breath * 0.008;
        } else if (st === 'thinking') {
          const pose = p.thinkPoseIdx % 3;
          targetYaw += pose === 0 ? -0.24 : pose === 1 ? 0.24 : 0.0;
          targetPitch = pose === 2 ? -0.14 : -0.07;
          targetRoll = pose === 0 ? 0.11 : pose === 1 ? -0.1 : 0.04;
          targetPosY = Math.sin(p.time * 1.65) * 2.4;
          targetArmL = pose === 0 ? 0.025 : -0.01;
          targetArmR = pose === 1 ? 0.025 : -0.01;
        } else if (st === 'working') {
          targetPitch = 0.13 + Math.sin(p.time * 5.2) * 0.055;
          targetYaw += Math.sin(p.time * 2.8) * 0.14;
          targetPosY = -Math.abs(Math.sin(p.time * 5.2)) * 3.8;
          const sq = Math.sin(p.time * 5.2) * 0.032;
          targetScaleX = 1 + sq;
          targetScaleY = 1 - sq;
          targetArmL = Math.sin(p.time * 5.2) * 0.028;
          targetArmR = -Math.sin(p.time * 5.2) * 0.028;
        } else if (st === 'streaming') {
          targetPitch = 0.06 + Math.sin(p.time * 5.6) * 0.085;
          targetRoll = Math.sin(p.time * 2.7) * 0.048;
          targetPosY = Math.sin(p.time * 5.6) * 1.8;
          targetArmL = Math.sin(p.time * 5.6) * 0.018;
          targetArmR = Math.sin(p.time * 5.6 + 0.8) * 0.018;
        } else if (st === 'approval') {
          targetYaw += -0.2 + Math.sin(p.time * 1.6) * 0.06;
          targetRoll = 0.12;
          targetPosY = Math.sin(p.time * 2.0) * 2.0;
          targetArmL = 0.02;
          targetArmR = -0.012;
        } else if (st === 'error') {
          const elap = (now - p.errorStart) / 1000;
          const env = Math.max(0, Math.exp(-elap * 3.1));
          const recoil = Math.max(0, Math.exp(-elap * 6.5));
          targetYaw += Math.sin(elap * 24) * 0.36 * env;
          targetRoll = Math.sin(elap * 20) * 0.11 * env;
          targetPitch = 0.1 * env - 0.14 * recoil;
          targetPosY = -2.2 * recoil;
          targetArmL = -0.035 * env;
          targetArmR = -0.035 * env;
        } else {
          // Living idle (subtle float on chat, richer float on home hero)
          const floatAmp = float ? 3.4 : 1.5;
          targetPosY = Math.sin(p.time * 1.55) * floatAmp + Math.sin(p.time * 0.78) * (floatAmp * 0.28);
          targetRoll = Math.sin(p.time * 1.05) * (float ? 0.035 : 0.02);
          targetArmL = p.breath * 0.011;
          targetArmR = p.breath * 0.011;
        }

        if (st === 'idle' && p.idleBehavior !== 'none') {
          if (p.idleBehavior === 'peek_left') {
            targetYaw -= 0.34;
            targetArmL = 0.028;
          } else if (p.idleBehavior === 'peek_right') {
            targetYaw += 0.34;
            targetArmR = 0.028;
          } else if (p.idleBehavior === 'tilt') {
            targetRoll += 0.16;
            targetArmL = -0.02;
            targetArmR = 0.024;
          } else if (p.idleBehavior === 'cozy_stretch') {
            targetScaleX = 0.94;
            targetScaleY = 1.06;
            targetArmL = 0.042;
            targetArmR = 0.042;
            targetPosY -= 2.2;
          } else if (p.idleBehavior === 'wiggle') {
            targetRoll += Math.sin(p.time * 14) * 0.11;
            targetArmL = Math.sin(p.time * 14) * 0.032;
            targetArmR = -Math.sin(p.time * 14) * 0.032;
          }
        }

        if (p.waveTimer > 0) {
          const wEnv = Math.min(1, p.waveTimer * 2.2);
          targetArmL += Math.sin(p.time * 14) * 0.048 * wEnv;
          targetArmR += Math.sin(p.time * 14 + 0.55) * 0.048 * wEnv;
        }

        // Smooth 3D head follow-through toward cursor gaze
        if (!p.dragging && st === 'idle' && p.idleBehavior === 'none') {
          targetYaw += p.cursorLookX * 2.5;
          targetPitch += -p.cursorLookY * 1.8;
        }

        if (p.crouchTimer > 0) {
          targetYaw += crouchYaw;
          targetRoll += crouchRoll;
          targetPosY += crouchPosY;
          targetScaleX *= crouchScaleX;
          targetScaleY *= crouchScaleY;
          targetArmL += crouchArmOffset;
          targetArmR += crouchArmOffset;
        }
      }

      if (p.hovering && !p.dragging) {
        targetYaw += p.hoverTiltY;
        targetPitch += p.hoverTiltX;
      }

      const targetQuat = quatFromEulerYXZ(targetYaw, targetPitch, targetRoll);

      if (!p.dragging) {
        // True 2nd-order quaternion spring-damper (lets high flick spins glide, then bounce into rest)
        const omegaMag = Math.hypot(p.omegaX, p.omegaY, p.omegaZ);
        let qErr = quatMul(targetQuat, quatConj(p.quat));
        if (qErr[3] < 0) qErr = [-qErr[0], -qErr[1], -qErr[2], -qErr[3]];
        const vLen = Math.hypot(qErr[0], qErr[1], qErr[2]);
        if (vLen > 1e-5) {
          const errAngle = 2 * Math.atan2(vLen, clamp(qErr[3], -1, 1));
          const springScale = omegaMag > 4.0 ? 0.12 : omegaMag > 1.8 ? 0.48 : 1.0;
          const kRot = (p.hovering ? 92 : 68) * springScale;
          const invV = errAngle / vLen;
          p.omegaX += qErr[0] * invV * kRot * dt;
          p.omegaY += qErr[1] * invV * kRot * dt;
          p.omegaZ += qErr[2] * invV * kRot * dt;
        }
        const dampRot = omegaMag > 3.0 ? 2.4 : p.hovering ? 8.2 : 6.8;
        const rotDecay = Math.exp(-dampRot * dt);
        p.omegaX *= rotDecay;
        p.omegaY *= rotDecay;
        p.omegaZ *= rotDecay;

        const nextOmegaMag = Math.hypot(p.omegaX, p.omegaY, p.omegaZ);
        if (nextOmegaMag > 1e-4) {
          const stepQuat = quatFromAxisAngle(p.omegaX, p.omegaY, p.omegaZ, nextOmegaMag * dt);
          p.quat = quatNormalize(quatMul(stepQuat, p.quat));
        }

        // Elastic position spring back to resting anchor
        const kPos = 215;
        const dPos = 13.0;
        p.velPosX += ((targetPosX - p.posX) * kPos - p.velPosX * dPos) * dt;
        p.velPosY += ((targetPosY - p.posY) * kPos - p.velPosY * dPos) * dt;
        p.prevPosY = p.posY;
        p.posX += p.velPosX * dt;
        p.posY += p.velPosY * dt;

        // Marshmallow landing squash on downward return crossing
        if (p.prevPosY < -1.5 && p.posY >= -1.5 && p.velPosY > 35 && !reduced) {
          p.velScaleX += 2.6;
          p.velScaleY -= 2.4;
          p.velBendY += 4.0;
        }

        // Elastic mochi stretch rebound
        const kStr = 240;
        const dStr = 14.5;
        p.velStretchX += (-p.stretchX * kStr - p.velStretchX * dStr) * dt;
        p.velStretchY += (-p.stretchY * kStr - p.velStretchY * dStr) * dt;
        p.stretchX += p.velStretchX * dt;
        p.stretchY += p.velStretchY * dt;

        // Squash-and-stretch spring
        const kSc = 225;
        const dSc = 13.8;
        p.velScaleX += ((targetScaleX - p.scaleX) * kSc - p.velScaleX * dSc) * dt;
        p.velScaleY += ((targetScaleY - p.scaleY) * kSc - p.velScaleY * dSc) * dt;
        p.scaleX += p.velScaleX * dt;
        p.scaleY += p.velScaleY * dt;
      } else {
        // Gentle cushion compression while held
        p.scaleX += (1.03 - p.scaleX) * Math.min(1, dt * 16);
        p.scaleY += (0.97 - p.scaleY) * Math.min(1, dt * 16);
      }

      // Velocity-driven soft-body bend & bottom-heavy marshmallow flare
      const targetBendX = clamp(p.velPosX * 0.00055 - p.omegaY * 0.011, -0.18, 0.18);
      const targetBendY = clamp((p.scaleX - p.scaleY) * 1.15, -0.22, 0.32);
      const kBend = 185;
      const dBend = 11.5;
      p.velBendX += ((targetBendX - p.bendX) * kBend - p.velBendX * dBend) * dt;
      p.velBendY += ((targetBendY - p.bendY) * kBend - p.velBendY * dBend) * dt;
      p.bendX += p.velBendX * dt;
      p.bendY += p.velBendY * dt;

      // Independent inertial arm lag springs (arms trail upward/downward hops & body tilt)
      const inertialArm = clamp(-p.velPosY * 0.00024, -0.048, 0.048);
      const rollArm = clamp(p.omegaZ * 0.008, -0.025, 0.025);
      const kArm = 195;
      const dArm = 10.5;
      p.velArmL += (((targetArmL + inertialArm - rollArm) - p.armL) * kArm - p.velArmL * dArm) * dt;
      p.velArmR += (((targetArmR + inertialArm + rollArm) - p.armR) * kArm - p.velArmR * dArm) * dt;
      p.armL = clamp(p.armL + p.velArmL * dt, -0.065, 0.065);
      p.armR = clamp(p.armR + p.velArmR * dt, -0.065, 0.065);
    },
    [animateIdle, flashMood, float, size],
  );

  const startLoop = useCallback(() => {
    if (!interactive || webglFailed) return;
    const p = physicsRef.current;
    if (p.rafId !== null || p.frozen || (typeof document !== 'undefined' && document.hidden)) return;
    p.lastFrameAt = performance.now();

    const tick = (now: number) => {
      p.rafId = null;
      if (p.frozen || (typeof document !== 'undefined' && document.hidden)) {
        renderFrame();
        return;
      }

      const rawDt = (now - p.lastFrameAt) / 1000;
      p.lastFrameAt = now;
      const dt = Math.min(0.032, Math.max(0.001, rawDt));

      stepPhysics(dt, now);
      renderFrame();

      const st = effectiveStateRef.current;
      const keepAlive =
        !reducedMotionRef.current &&
        (animateIdle ||
          float ||
          isActiveState(st) ||
          p.dragging ||
          p.hovering ||
          p.popPhase !== 'none' ||
          p.crouchTimer > 0 ||
          p.waveTimer > 0 ||
          p.blinkPhase > 0 ||
          Math.hypot(p.omegaX, p.omegaY, p.omegaZ) > 0.03 ||
          Math.hypot(p.velPosX, p.velPosY) > 0.2 ||
          Math.hypot(p.cursorLookX - p.targetLookX, p.cursorLookY - p.targetLookY) > 0.001);

      if (!keepAlive && reducedMotionRef.current) {
        return;
      }

      p.rafId = window.requestAnimationFrame(tick);
    };

    p.rafId = window.requestAnimationFrame(tick);
  }, [animateIdle, float, interactive, renderFrame, stepPhysics, webglFailed]);

  // Initialize WebGL2 context once when interactive
  useEffect(() => {
    if (!interactive || webglFailed) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const bundle = initWebGlBundle(canvas);
    if (!bundle) {
      setWebglFailed(true);
      return undefined;
    }
    glBundleRef.current = bundle;

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      if (physicsRef.current.rafId !== null) {
        window.cancelAnimationFrame(physicsRef.current.rafId);
        physicsRef.current.rafId = null;
      }
      setWebglFailed(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    // Watch Light/Dark theme toggles and immediately re-render
    isDarkRef.current = readIsDarkMode();
    const observer = new MutationObserver(() => {
      const nextDark = readIsDarkMode();
      if (nextDark !== isDarkRef.current) {
        isDarkRef.current = nextDark;
        renderFrame();
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });

    const onVisibility = () => {
      if (document.hidden) {
        if (physicsRef.current.rafId !== null) {
          window.cancelAnimationFrame(physicsRef.current.rafId);
          physicsRef.current.rafId = null;
        }
      } else {
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    renderFrame();
    startLoop();

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      const p = physicsRef.current;
      if (p.rafId !== null) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = null;
      }
      disposeGlBundle(bundle);
      glBundleRef.current = null;
    };
  }, [interactive, renderFrame, startLoop, webglFailed]);

  // Wake rAF whenever active state or mood changes
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;
    if (isActiveState(prev) && state === 'idle') {
      setJustFinished(true);
      if (interactive && !webglFailed && !reducedMotionRef.current) {
        const p = physicsRef.current;
        p.crouchTimer = 0.07;
        p.crouchKind = 'done';
        p.crouchSide = 1;
        startLoop();
      }
      const timer = window.setTimeout(() => setJustFinished(false), 1250);
      return () => window.clearTimeout(timer);
    }
    if (state === 'error' && interactive && !webglFailed) {
      physicsRef.current.errorStart = performance.now();
      startLoop();
    } else if (state !== 'idle' && justFinished) {
      setJustFinished(false);
    }
    if (interactive && !webglFailed) {
      renderFrame();
      startLoop();
    }
    return undefined;
  }, [interactive, justFinished, renderFrame, startLoop, state, webglFailed]);

  // Subtle idle micro-behaviors (no particles, natural glance/tilt/hop/stretch/wiggle)
  useEffect(() => {
    if (!interactive || webglFailed || !animateIdle) return undefined;
    let timer: number | null = null;
    const schedule = () => {
      const delay = 6500 + Math.round(Math.random() * 3500);
      timer = window.setTimeout(() => {
        const p = physicsRef.current;
        if (
          effectiveStateRef.current === 'idle' &&
          !p.dragging &&
          !p.hovering &&
          !p.frozen &&
          p.popPhase === 'none' &&
          p.crouchTimer <= 0 &&
          !reducedMotionRef.current
        ) {
          const choices: IdleBehavior[] = [
            'peek_left',
            'peek_right',
            'tilt',
            'hop',
            'cozy_stretch',
            'wiggle',
          ];
          const pick = choices[Math.floor(Math.random() * choices.length)];
          p.idleBehavior = pick;
          p.idleBehaviorEnd = performance.now() + (pick === 'hop' ? 760 : pick === 'wiggle' ? 920 : 1850);
          if (pick === 'hop') {
            p.crouchTimer = 0.06;
            p.crouchKind = 'tap';
            p.crouchSide = Math.random() < 0.5 ? -1 : 1;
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
  }, [animateIdle, interactive, startLoop, webglFailed]);

  // Re-render when mood override changes while sleeping or frozen
  useEffect(() => {
    if (!interactive || webglFailed) return;
    renderFrame();
    if (!physicsRef.current.frozen) startLoop();
  }, [activeMood, interactive, renderFrame, startLoop, webglFailed]);

  // Clean up mood timer on unmount
  useEffect(() => {
    return () => {
      if (moodTimerRef.current !== null) window.clearTimeout(moodTimerRef.current);
    };
  }, []);

  // Cursor eye-tracking (writes ONLY targets so rAF smoothly eases eyes + 3D head follow-through)
  useEffect(() => {
    if (!trackCursor) {
      physicsRef.current.targetLookX = 0;
      physicsRef.current.targetLookY = 0;
      physicsRef.current.cursorLookX = 0;
      physicsRef.current.cursorLookY = 0;
      if (eyeTrackRef.current) {
        eyeTrackRef.current.style.transform = 'translate(0px, 0px)';
      }
      if (interactive && !webglFailed) renderFrame();
      return undefined;
    }

    let rafId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const applyLook = () => {
      rafId = null;
      const anchor = interactive && !webglFailed ? stageRef.current : flatSvgRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = lastX - cx;
      const dy = lastY - cy;
      const dist = Math.hypot(dx, dy);
      const maxRange = 280;
      const ratio = dist > 0 ? Math.min(1, dist / maxRange) : 0;
      const nx = dist > 0 ? (dx / dist) * ratio : 0;
      const ny = dist > 0 ? (dy / dist) * ratio : 0;

      // World Y is UP, pointer Y is DOWN
      physicsRef.current.targetLookX = nx * 0.048;
      physicsRef.current.targetLookY = -ny * 0.036;

      if (interactive && !webglFailed) {
        startLoop();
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
      physicsRef.current.targetLookX = 0;
      physicsRef.current.targetLookY = 0;
      if (interactive && !webglFailed) {
        startLoop();
      } else if (eyeTrackRef.current) {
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
  }, [interactive, renderFrame, startLoop, trackCursor, webglFailed]);

  // Smoke verification hooks
  useEffect(() => {
    if (!enableSmokeHook || !interactive) return undefined;
    window.__pokatSmokeSpinMascot = (
      rotY: number,
      rotX: number,
      mood?: string,
      pullX = 0,
      pullY = 0,
    ) => {
      const p = physicsRef.current;
      p.frozen = true;
      if (p.rafId !== null) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = null;
      }
      p.popPhase = 'none';
      p.popScale = 1;
      p.popOpacity = 1;
      p.quat = quatFromEulerYXZ((rotY * Math.PI) / 180, (rotX * Math.PI) / 180, 0);
      p.posX = pullX;
      p.posY = pullY;
      const pullDist = Math.hypot(pullX, pullY);
      if (pullDist > 8) {
        const str = Math.min(0.21, (pullDist / 115) * 0.21);
        p.stretchX = (pullX / pullDist) * str;
        p.stretchY = (-pullY / pullDist) * str;
      } else {
        p.stretchX = 0;
        p.stretchY = 0;
      }
      p.bendX = 0;
      p.bendY = 0;
      p.armL = 0;
      p.armR = 0;
      p.breath = 0;
      p.scaleX = 1;
      p.scaleY = 1;
      p.blinkValue = 0;
      const parsed = parseMood(mood);
      if (parsed === 'pulling') {
        p.pullingMood = true;
        applyMoodTargets('pulling', p, 1);
      } else {
        p.pullingMood = false;
        setOverrideMood(parsed);
        applyMoodTargets(parsed ?? stateToMood(effectiveStateRef.current), p, 1);
      }
      renderFrame();
    };
    window.__pokatSmokePose = (opts: MascotSmokePoseOpts) => {
      const p = physicsRef.current;
      p.frozen = true;
      if (p.rafId !== null) {
        window.cancelAnimationFrame(p.rafId);
        p.rafId = null;
      }
      p.popPhase = 'none';
      p.popScale = 1;
      p.popOpacity = 1;
      p.quat = quatFromEulerYXZ(
        ((opts.rotY ?? 0) * Math.PI) / 180,
        ((opts.rotX ?? 0) * Math.PI) / 180,
        ((opts.rotZ ?? 0) * Math.PI) / 180,
      );
      p.posX = opts.pullX ?? 0;
      p.posY = opts.pullY ?? 0;
      const pullDist = Math.hypot(p.posX, p.posY);
      if (pullDist > 8) {
        const str = Math.min(0.21, (pullDist / 115) * 0.21);
        p.stretchX = (p.posX / pullDist) * str;
        p.stretchY = (-p.posY / pullDist) * str;
      } else {
        p.stretchX = 0;
        p.stretchY = 0;
      }
      p.armL = opts.armL ?? 0;
      p.armR = opts.armR ?? 0;
      p.bendX = opts.bendX ?? 0;
      p.bendY = opts.bendY ?? 0;
      p.breath = opts.breath ?? 0;
      p.blinkValue = opts.blink ?? 0;
      p.scaleX = opts.scaleX ?? 1;
      p.scaleY = opts.scaleY ?? 1;
      p.cursorLookX = opts.lookX ?? 0;
      p.cursorLookY = opts.lookY ?? 0;
      if (opts.pulsePhase !== undefined) p.pulsePhase = opts.pulsePhase;
      const parsed = parseMood(opts.mood);
      if (parsed === 'pulling') {
        p.pullingMood = true;
        applyMoodTargets('pulling', p, 1);
      } else {
        p.pullingMood = false;
        setOverrideMood(parsed);
        applyMoodTargets(parsed ?? stateToMood(effectiveStateRef.current), p, 1);
      }
      renderFrame();
    };
    window.__pokatSmokeStepSim = (ms: number) => {
      const p = physicsRef.current;
      p.frozen = false;
      const steps = Math.max(1, Math.round(ms / 16));
      let simNow = performance.now();
      for (let i = 0; i < steps; i++) {
        simNow += 16;
        stepPhysics(0.016, simNow);
      }
      renderFrame();
    };
    window.__pokatSmokeMascotInfo = () => {
      const p = physicsRef.current;
      return {
        webgl: glBundleRef.current !== null && !webglFailed,
        sdfMode: glBundleRef.current?.sdfMode ?? -1,
        popPhase: p.popPhase,
        posX: Number(p.posX.toFixed(2)),
        posY: Number(p.posY.toFixed(2)),
        opacity: Number(p.popOpacity.toFixed(3)),
        stretchMag: Number(Math.hypot(p.stretchX, p.stretchY).toFixed(3)),
        armFlap: [Number(p.armL.toFixed(3)), Number(p.armR.toFixed(3))],
        bendMag: Number(Math.hypot(p.bendX, p.bendY).toFixed(3)),
        exprHappy: Number(p.exprHappy.toFixed(2)),
        lookX: Number(p.cursorLookX.toFixed(4)),
        lookY: Number(p.cursorLookY.toFixed(4)),
      };
    };
    return () => {
      delete window.__pokatSmokeSpinMascot;
      delete window.__pokatSmokePose;
      delete window.__pokatSmokeStepSim;
      delete window.__pokatSmokeMascotInfo;
    };
  }, [enableSmokeHook, interactive, renderFrame, stepPhysics, webglFailed]);

  const triggerLaunch = useCallback(
    (dirX: number, dirY: number) => {
      const p = physicsRef.current;
      const len = Math.hypot(dirX, dirY);
      const nx = len > 1e-4 ? dirX / len : 0;
      const ny = len > 1e-4 ? dirY / len : 1;
      p.dragging = false;
      p.pullingMood = false;
      setIsDraggingUI(false);
      p.popPhase = 'launching';
      p.popElapsed = 0;
      p.launchStartX = p.posX;
      p.launchStartY = p.posY;
      p.launchDirX = nx;
      p.launchDirY = ny;
      p.launchStartQuat = [p.quat[0], p.quat[1], p.quat[2], p.quat[3]];
      startLoop();
    },
    [startLoop],
  );

  // Interactive pointer handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || webglFailed || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = physicsRef.current;
    if (p.popPhase !== 'none') return;
    p.frozen = false;
    p.dragging = true;
    p.didDrag = false;
    p.pullingMood = false;
    p.dragStartX = e.clientX;
    p.dragStartY = e.clientY;
    p.lastPointerX = e.clientX;
    p.lastPointerY = e.clientY;
    p.lastMoveAt = performance.now();
    p.omegaX = 0;
    p.omegaY = 0;
    p.omegaZ = 0;
    p.scaleX = 1.04;
    p.scaleY = 0.96;
    setIsDraggingUI(true);
    startLoop();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || webglFailed) return;
    const p = physicsRef.current;

    if (p.dragging) {
      e.stopPropagation();
      const now = performance.now();
      const dt = Math.max(0.004, Math.min(0.05, (now - p.lastMoveAt) / 1000));
      const dx = e.clientX - p.lastPointerX;
      const dy = e.clientY - p.lastPointerY;
      const totalDx = e.clientX - p.dragStartX;
      const totalDy = e.clientY - p.dragStartY;
      const pullDist = Math.hypot(totalDx, totalDy);

      if (pullDist >= 5) {
        p.didDrag = true;
      }

      // True 3D trackball rotation around perpendicular axis (dy, dx, 0) in Y-up view space
      const stepDist = Math.hypot(dx, dy);
      if (stepDist > 0.1) {
        const angle = stepDist * 0.0175;
        const incQ = quatFromAxisAngle(dy, dx, 0, angle);
        p.quat = quatNormalize(quatMul(incQ, p.quat));
        const instSpeed = clamp(angle / dt, 0, 20);
        const ax = dy / stepDist;
        const ay = dx / stepDist;
        p.omegaX = p.omegaX * 0.55 + ax * instSpeed * 0.45;
        p.omegaY = p.omegaY * 0.55 + ay * instSpeed * 0.45;
        p.omegaZ *= 0.85;
      }

      // Elastic pull follow + subtle resistance tremble before release launch
      const maxFollow = Math.max(26, size * 0.42);
      let fx = maxFollow * Math.tanh(totalDx / 110);
      let fy = maxFollow * Math.tanh(totalDy / 110);
      if (pullDist > 105) {
        const tension = clamp((pullDist - 105) / 55, 0, 1);
        fx += Math.sin(p.time * 42) * tension * 0.9;
        fy += Math.cos(p.time * 46) * tension * 0.7;
      }
      p.posX = fx;
      p.posY = fy;

      if (pullDist > 26) {
        const str = Math.min(0.16, ((pullDist - 26) / 145) * 0.16);
        p.stretchX = (totalDx / pullDist) * str;
        p.stretchY = (-totalDy / pullDist) * str;
      } else {
        p.stretchX = 0;
        p.stretchY = 0;
      }
      p.pullingMood = pullDist > 72;

      p.lastPointerX = e.clientX;
      p.lastPointerY = e.clientY;
      p.lastMoveAt = now;

      // Auto-snap away only if pulled extreme distance while still holding
      if (pullDist > 220) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        triggerLaunch(totalDx, totalDy);
        return;
      }

      renderFrame();
      return;
    }

    // Soft magnetic hover 3D tilt + gentle petting detector
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      const ny = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
      p.hovering = true;
      p.hoverTiltY = nx * 0.24;
      p.hoverTiltX = ny * 0.2;

      const now = performance.now();
      const dxPet = e.clientX - p.petLastX;
      if (Math.abs(dxPet) > 6) {
        const dir = dxPet > 0 ? 1 : -1;
        if (now - p.petWindowStart > 900) {
          p.petWindowStart = now;
          p.petReversals = 0;
        }
        if (p.petLastDir !== 0 && dir !== p.petLastDir) {
          p.petReversals += 1;
          if (p.petReversals >= 3 && now > p.petCooldownUntil) {
            p.petReversals = 0;
            p.petCooldownUntil = now + 2200;
            p.waveTimer = 1.25;
            p.idleBehavior = 'wiggle';
            p.idleBehaviorEnd = now + 900;
            flashMood('happy', 1500);
          }
        }
        p.petLastDir = dir;
        p.petLastX = e.clientX;
      }

      startLoop();
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || webglFailed) return;
    const p = physicsRef.current;
    if (!p.dragging) return;
    e.stopPropagation();
    const totalDx = e.clientX - p.dragStartX;
    const totalDy = e.clientY - p.dragStartY;
    const pullDist = Math.hypot(totalDx, totalDy);

    p.dragging = false;
    p.pullingMood = false;
    setIsDraggingUI(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (p.didDrag && pullDist > 155) {
      triggerLaunch(totalDx, totalDy);
      return;
    }

    if (p.didDrag) {
      if (Math.hypot(p.omegaX, p.omegaY) > 7.5) {
        p.waveTimer = 0.85;
        flashMood('happy', 1000);
      }
      startLoop();
      return;
    }

    // 2-phase anticipation crouch -> buoyant hop / pirouette (zero particles)
    const now = performance.now();
    const isDouble = now - lastTapRef.current < 320;
    lastTapRef.current = now;
    const rect = e.currentTarget.getBoundingClientRect();
    const tapSide = e.clientX >= rect.left + rect.width / 2 ? 1 : -1;

    p.crouchKind = isDouble ? 'double' : 'tap';
    p.crouchTimer = isDouble ? 0.07 : 0.065;
    p.crouchSide = tapSide;
    startLoop();
  };

  const handlePointerEnter = () => {
    if (!interactive || webglFailed) return;
    physicsRef.current.hovering = true;
    startLoop();
  };

  const handlePointerLeave = () => {
    if (!interactive || webglFailed) return;
    const p = physicsRef.current;
    p.hovering = false;
    p.hoverTiltX = 0;
    p.hoverTiltY = 0;
    startLoop();
  };

  const glowClass =
    effectiveState === 'thinking'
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

  // Non-interactive flat 2D SVG (also graceful fallback if WebGL2 is unavailable)
  if (!interactive || webglFailed) {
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
      aria-label="Pokat 3D 마스코트 (드래그해 회전하거나 길게 당겼다 놓아볼 수 있습니다)"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      className={`pokat-3d-stage shrink-0 ${isDraggingUI ? 'is-dragging' : ''} ${className}`}
      style={{ width: size, height }}
    >
      {glow && <span ref={glowRef} aria-hidden="true" className={`pokat-mascot-glow ${glowClass}`} />}

      <div ref={shadowRef} aria-hidden="true" className="pokat-3d-shadow" />

      <div
        ref={moverRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: canvasCssSize,
          height: canvasCssSize,
          transform: 'translate3d(-50%, -50%, 0)',
          pointerEvents: 'none',
          willChange: 'transform, opacity',
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            pointerEvents: 'none',
          }}
        />
      </div>
    </div>
  );
};
