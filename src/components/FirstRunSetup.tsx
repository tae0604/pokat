import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  Minus,
  Moon,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ApprovalMode,
  HardwareProfile,
  LocalEngineStatus,
  OllamaProgressEvent,
  OllamaStatus,
  PokatSettings,
  ProviderId,
  RecommendedModelCard,
  ThemeMode,
} from '../../shared/types';
import {
  dedupeOllamaModels,
  formatModelDisplayName,
  normalizeModelId,
  PEBBLE_PRESETS,
  PROVIDER_META,
} from '../../shared/types';
import { PokatMascot } from './PokatMascot';
import { PokatSidebarLogo, PokatWordmark } from './PokatWordmark';

declare global {
  interface Window {
    __pokatSmokeSetOnboardingStep?: (step: 0 | 1 | 2 | 3) => void;
  }
}

export interface FirstRunSetupCompleteOpts {
  provider: ProviderId;
  providers: PokatSettings['providers'];
  storageDir: string;
  workspaceDir: string;
  approvalMode: ApprovalMode;
  launchAtLogin: boolean;
  theme: ThemeMode;
  startBootstrap?: boolean;
  keepWizardOpen?: boolean;
}

interface FirstRunSetupProps {
  settings: PokatSettings;
  hardware: HardwareProfile | null;
  localEngineStatus: LocalEngineStatus | null;
  ollamaStatus: OllamaStatus | null;
  ollamaProgress: OllamaProgressEvent | null;
  isMaximized: boolean;
  isReopen?: boolean;
  onThemeChange: (theme: ThemeMode) => void;
  onComplete: (opts: FirstRunSetupCompleteOpts) => void;
  onStartBootstrap: (engine: 'local' | 'ollama', model: string, storageDir: string) => void;
  onCancelBootstrap: () => void;
  onFinishAfterBootstrap: () => void;
  onSkip: () => void;
}

type SetupStep = 0 | 1 | 2 | 3 | 4;
type ModelTab = 'pebble' | 'opensource' | 'cloud';

const CLOUD_PROVIDERS: ProviderId[] = ['gemini', 'openai', 'lmstudio'];

const RAIL_STEPS: Array<{ id: 1 | 2 | 3; label: string; desc: string }> = [
  { id: 1, label: 'PC 환경 및 저장 위치', desc: '하드웨어 및 드라이브' },
  { id: 2, label: 'AI 모델 선택', desc: '로컬 또는 외부 연결' },
  { id: 3, label: '권한 및 시작 설정', desc: '승인 방식과 작업 폴더' },
];

const APPROVAL_OPTIONS: Array<{
  mode: ApprovalMode;
  title: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    mode: 'smart',
    title: '나 대신 승인 (추천)',
    desc: '안전한 조회는 바로 실행하고 위험한 작업에만 확인을 요청합니다.',
    icon: <ShieldCheck size={16} aria-hidden="true" />,
  },
  {
    mode: 'ask',
    title: '승인 요청',
    desc: '터미널 명령이나 화면 조작 시 항상 먼저 물어봅니다.',
    icon: <Shield size={16} aria-hidden="true" />,
  },
  {
    mode: 'auto',
    title: '전체 액세스',
    desc: '확인 없이 모든 작업을 바로 실행합니다.',
    icon: <ShieldAlert size={16} aria-hidden="true" />,
  },
];

function matchesInstalled(installed: string[], id: string): boolean {
  const t = normalizeModelId(id);
  return installed.some((m) => normalizeModelId(m) === t);
}

function shortGpu(raw?: string): string {
  if (!raw) return '감지 중';
  return raw
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/^AMD\s+Radeon\s+/i, 'Radeon ')
    .trim();
}

const WindowControls: React.FC<{
  isMaximized: boolean;
  onClose: () => void;
  closeLabel: string;
}> = ({ isMaximized, onClose, closeLabel }) => (
  <div className="flex items-center gap-0.5 shrink-0">
    <button
      type="button"
      onClick={() => void window.pokat.windowMinimize()}
      className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
      aria-label="창 최소화"
    >
      <Minus size={13} aria-hidden="true" />
    </button>
    <button
      type="button"
      onClick={() => void window.pokat.windowMaximizeToggle()}
      className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
      aria-label={isMaximized ? '창 이전 크기로 복원' : '창 최대화'}
    >
      {isMaximized ? (
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M2.5 2.5V1H9V7.5H7.5" stroke="currentColor" strokeWidth="1" />
          <rect x="1" y="2.5" width="6.5" height="6.5" stroke="currentColor" strokeWidth="1" />
        </svg>
      ) : (
        <Square size={10} aria-hidden="true" />
      )}
    </button>
    <button
      type="button"
      onClick={onClose}
      className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-red-500 hover:text-white dark:text-base-400 transition-colors"
      aria-label={closeLabel}
    >
      <X size={14} aria-hidden="true" />
    </button>
  </div>
);

export const FirstRunSetup: React.FC<FirstRunSetupProps> = ({
  settings,
  hardware,
  localEngineStatus,
  ollamaStatus,
  ollamaProgress,
  isMaximized,
  isReopen = false,
  onThemeChange,
  onComplete,
  onStartBootstrap,
  onCancelBootstrap,
  onFinishAfterBootstrap,
  onSkip,
}) => {
  const modelManuallyPickedRef = useRef(false);
  const [step, setStep] = useState<SetupStep>(0);
  const [localEngine, setLocalEngine] = useState<'local' | 'ollama'>('local');
  const [modelTab, setModelTab] = useState<ModelTab>('pebble');
  const [storageDir, setStorageDir] = useState(
    settings.localStorageDir || settings.ollamaStorageDir || hardware?.recommendedStorageDir || '',
  );
  const [workspaceDir, setWorkspaceDir] = useState(settings.workspaceDir || '');
  const [selectedLocalModel, setSelectedLocalModel] = useState(
    hardware?.recommendedModel || 'pebble-pro',
  );
  const [customOllamaTag, setCustomOllamaTag] = useState('');
  const [cloudProvider, setCloudProvider] = useState<ProviderId>(
    CLOUD_PROVIDERS.includes(settings.provider) ? settings.provider : 'gemini',
  );
  const [draftProviders, setDraftProviders] = useState<PokatSettings['providers']>(() =>
    JSON.parse(JSON.stringify(settings.providers)),
  );
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>(settings.approvalMode || 'smart');
  const [launchAtLogin, setLaunchAtLogin] = useState<boolean>(Boolean(settings.launchAtLogin));
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);

  // Sync defaults when hardware finishes loading on first mount
  useEffect(() => {
    if (!storageDir && hardware?.recommendedStorageDir) {
      setStorageDir(hardware.recommendedStorageDir);
    }
  }, [hardware?.recommendedStorageDir, storageDir]);

  useEffect(() => {
    if (hardware?.recommendedModel && !modelManuallyPickedRef.current) {
      setSelectedLocalModel(hardware.recommendedModel);
    }
  }, [hardware?.recommendedModel]);

  // Smoke preview hook
  useEffect(() => {
    window.__pokatSmokeSetOnboardingStep = (next: 0 | 1 | 2 | 3) => {
      setStep(next);
    };
    return () => {
      delete window.__pokatSmokeSetOnboardingStep;
    };
  }, []);

  // Auto-enter main window shortly after bootstrap finishes successfully inside Step 4
  useEffect(() => {
    if (step !== 4 || ollamaProgress?.phase !== 'ready') return;
    const t = window.setTimeout(() => {
      onFinishAfterBootstrap();
    }, 650);
    return () => window.clearTimeout(t);
  }, [step, ollamaProgress?.phase, onFinishAfterBootstrap]);

  const effectiveEngine: 'local' | 'ollama' = modelTab === 'opensource' ? 'ollama' : localEngine;
  const installed =
    effectiveEngine === 'local'
      ? localEngineStatus?.installedModels ?? []
      : ollamaStatus?.installedModels ?? [];
  const drives = hardware?.drives ?? [];

  const pebbleCards: RecommendedModelCard[] = useMemo(() => {
    const recId = hardware?.recommendedModel || 'pebble-pro';
    const sizes: Record<string, number> =
      effectiveEngine === 'local'
        ? {
            'pebble-mini': 0.7,
            'pebble-lite': 1.8,
            'pebble-pro': 3.2,
            'pebble-ultra': 6.3,
          }
        : {
            'pebble-mini': 0.9,
            'pebble-lite': 2.0,
            'pebble-pro': 3.4,
            'pebble-ultra': 6.1,
          };
    const minVram: Record<string, number> = {
      'pebble-mini': 1.5,
      'pebble-lite': 3.0,
      'pebble-pro': 5.0,
      'pebble-ultra': 9.0,
    };
    return PEBBLE_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      subtitle: p.subtitle,
      sizeGb: sizes[p.id] ?? 6.0,
      minVramGb: minVram[p.id] ?? 8.0,
      vision: true,
      tools: true,
      recommended: p.id === recId,
    }));
  }, [hardware, effectiveEngine]);

  const alternativeCards: RecommendedModelCard[] = useMemo(() => {
    const base: RecommendedModelCard[] =
      hardware?.alternativeModels && hardware.alternativeModels.length > 0
        ? hardware.alternativeModels
        : [
            {
              id: 'gemma4:12b',
              label: 'Gemma 4 12B',
              subtitle: 'Google 최신 12B 멀티모달 (비전, 오디오, 도구)',
              sizeGb: 7.5,
              minVramGb: 10,
              vision: true,
              tools: true,
              recommended: true,
            },
            {
              id: 'qwen3.5:9b',
              label: 'Qwen3.5 9B',
              subtitle: 'Alibaba 최신 9B 고속 비전 및 추론',
              sizeGb: 6.1,
              minVramGb: 8,
              vision: true,
              tools: true,
              recommended: false,
            },
          ];

    const known = new Set([...PEBBLE_PRESETS.map((p) => p.id), ...base.map((b) => normalizeModelId(b.id))]);
    const extras: RecommendedModelCard[] = dedupeOllamaModels([], installed)
      .filter((tag) => !known.has(normalizeModelId(tag)))
      .map((tag) => ({
        id: tag,
        label: formatModelDisplayName(tag),
        subtitle: '이 PC에 이미 설치된 로컬 모델',
        sizeGb: 0,
        minVramGb: 0,
        vision: true,
        tools: true,
        recommended: false,
      }));
    return [...base, ...extras];
  }, [hardware, installed]);

  const activeProvider: ProviderId = modelTab === 'cloud' ? cloudProvider : effectiveEngine;
  const activeCloudCfg = draftProviders[cloudProvider];
  const activeCloudMeta = PROVIDER_META[cloudProvider];
  const isCloudMissingKey =
    modelTab === 'cloud' && activeCloudMeta.needsKey && !activeCloudCfg.apiKey.trim();

  const effectiveLocalModel =
    modelTab === 'opensource' && customOllamaTag.trim()
      ? customOllamaTag.trim()
      : selectedLocalModel;

  const isChosenLocalReady =
    activeProvider === 'local'
      ? matchesInstalled(localEngineStatus?.installedModels ?? [], effectiveLocalModel)
      : activeProvider === 'ollama'
        ? Boolean(
            ollamaStatus?.running &&
              matchesInstalled(ollamaStatus?.installedModels ?? [], effectiveLocalModel),
          )
        : true;

  const ollamaCount = ollamaStatus?.installedModels?.length ?? 0;
  const engineStatusText =
    localEngine === 'local'
      ? ollamaStatus?.running
        ? ollamaCount > 0
          ? `Pokat 내장 AI 엔진 (기존 Ollama ${ollamaCount}개 모델과 분리 실행)`
          : 'Pokat 내장 AI 엔진 (기존 Ollama와 분리 실행)'
        : 'Pokat 내장 AI 엔진 (Ollama 별도 설치 불필요)'
      : ollamaStatus?.running
        ? ollamaCount > 0
          ? `Ollama 실행 중 (${ollamaCount}개 모델 감지됨)`
          : 'Ollama 실행 중'
        : ollamaStatus?.installed
          ? 'Ollama 설치 감지됨 (시작 시 자동 실행)'
          : 'Ollama 엔진 자동 설치 예정';

  const handleCloseWindow = () => {
    if (isReopen) {
      onSkip();
    } else {
      void window.pokat.windowQuit();
    }
  };

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    onThemeChange(next);
  };

  const updateCloudCfg = (patch: Partial<PokatSettings['providers'][ProviderId]>) => {
    setDraftProviders((prev) => ({
      ...prev,
      [cloudProvider]: { ...prev[cloudProvider], ...patch },
    }));
    setTestResult(null);
  };

  const handleTestCloud = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.pokat.llmTest(cloudProvider, activeCloudCfg);
      setTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setTestResult({ ok: false, message: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const buildNextProviders = (): PokatSettings['providers'] =>
    effectiveEngine === 'local'
      ? {
          ...draftProviders,
          local: {
            ...(draftProviders.local ?? {
              apiKey: '',
              baseUrl: 'http://127.0.0.1:11435',
              model: effectiveLocalModel,
            }),
            model: effectiveLocalModel,
          },
        }
      : {
          ...draftProviders,
          ollama: {
            ...draftProviders.ollama,
            model: effectiveLocalModel,
          },
        };

  const handleFinalAction = () => {
    const providers = buildNextProviders();
    if (isChosenLocalReady) {
      onComplete({
        provider: activeProvider,
        providers,
        storageDir,
        workspaceDir,
        approvalMode,
        launchAtLogin,
        theme,
        startBootstrap: false,
        keepWizardOpen: false,
      });
    } else {
      onComplete({
        provider: effectiveEngine,
        providers,
        storageDir,
        workspaceDir,
        approvalMode,
        launchAtLogin,
        theme,
        startBootstrap: true,
        keepWizardOpen: true,
      });
      setStep(4);
    }
  };

  const renderModelRow = (card: RecommendedModelCard, badgeOverride?: string) => {
    const isComingSoon = normalizeModelId(card.id) === 'pebble-ultra';
    const isCustomOverriding = modelTab === 'opensource' && customOllamaTag.trim().length > 0;
    const selected =
      !isComingSoon &&
      !isCustomOverriding &&
      normalizeModelId(selectedLocalModel) === normalizeModelId(card.id);
    const ready = !isComingSoon && matchesInstalled(installed, card.id);
    const badge = isComingSoon
      ? '준비 중'
      : (badgeOverride ?? (card.recommended ? '내 PC 추천' : undefined));

    return (
      <button
        key={card.id}
        type="button"
        disabled={isComingSoon}
        onClick={() => {
          if (isComingSoon) return;
          modelManuallyPickedRef.current = true;
          setCustomOllamaTag('');
          setSelectedLocalModel(card.id);
        }}
        className={`w-full px-4 py-3 rounded-2xl border text-left transition-colors flex items-center gap-3.5 ${
          isComingSoon
            ? 'border-base-200/80 dark:border-base-800/80 bg-base-50/60 dark:bg-base-900/40 opacity-60 cursor-not-allowed'
            : selected
              ? 'border-brand bg-brand/[0.06] dark:bg-brand/15'
              : 'border-base-200 dark:border-base-800 hover:bg-base-50 dark:hover:bg-base-850/60'
        }`}
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-semibold text-base-900 dark:text-base-100">
              {card.label}
            </span>
            {badge && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-medium ${
                  isComingSoon
                    ? 'bg-base-200/80 dark:bg-base-800 text-base-500 dark:text-base-400'
                    : 'bg-brand/12 text-brand'
                }`}
              >
                {badge}
              </span>
            )}
            {ready && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                설치됨
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-base-500 dark:text-base-400 truncate">
            {isComingSoon ? '차세대 고성능 PC 전용 모델 (현재 개발 준비 중)' : card.subtitle}
          </p>
        </div>

        <div className="shrink-0 flex items-center gap-3">
          {!isComingSoon && card.sizeGb > 0 && (
            <span className="text-[11.5px] text-base-400 tabular">
              {card.sizeGb.toFixed(1)}{'\u00A0'}GB
            </span>
          )}
          <span
            className={`size-[18px] rounded-full border flex items-center justify-center ${
              selected
                ? 'border-brand bg-brand text-white'
                : 'border-base-300 dark:border-base-700'
            }`}
          >
            {selected && <Check size={11} strokeWidth={3} aria-hidden="true" />}
          </span>
        </div>
      </button>
    );
  };

  // =====================================
  // STEP 0: FULL-CANVAS WELCOME HERO
  // =====================================
  if (step === 0) {
    return (
      <div
        className={`pokat-home-canvas w-full h-full flex flex-col ${
          isMaximized ? '' : 'border border-base-200/70 dark:border-base-850'
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[52%] -translate-x-1/2 w-[144%] h-[150%] rounded-[50%] bg-[linear-gradient(150deg,#6eb4ff_0%,#1d86ff_48%,#0077ff_100%)] opacity-55 dark:opacity-24 blur-[clamp(92px,9.5vw,200px)] z-0"
        />
        <div className="pokat-home-noise" aria-hidden="true" />

        {/* Frameless window drag bar */}
        <header
          data-tauri-drag-region
          className="relative z-20 h-11 shrink-0 px-3 flex items-center justify-between select-none"
        >
          <span className="px-2 text-xs text-base-400">
            {isReopen ? '초기 설정 다시 열기' : ''}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}
              className="h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-medium text-base-600 dark:text-base-300 hover:bg-base-100/80 dark:hover:bg-base-850 transition-colors"
            >
              {theme === 'light' ? <Moon size={12} aria-hidden="true" /> : <Sun size={12} aria-hidden="true" />}
              <span>{theme === 'light' ? '다크' : '라이트'}</span>
            </button>
            <WindowControls
              isMaximized={isMaximized}
              onClose={handleCloseWindow}
              closeLabel={isReopen ? '초기 설정 닫기' : 'Pokat 종료'}
            />
          </div>
        </header>

        {/* Centered welcome content */}
        <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 pb-14 text-center">
          <div className="anim-msg flex flex-col items-center">
            <PokatMascot size={78} float animateIdle trackCursor glow interactive className="mb-5" />
            <PokatWordmark
              height={26}
              className="text-base-950 dark:text-base-0 mb-5"
            />
            <h1 className="text-[28px] font-semibold tracking-tight text-base-950 dark:text-base-0">
              Pokat에 오신 것을 환영합니다
            </h1>
            <p className="mt-2.5 text-[15px] text-base-600 dark:text-base-300 max-w-md leading-relaxed">
              내 Windows PC에서 바로 실행되는 로컬 AI 비서를 몇 단계로 준비합니다.
            </p>

            <div className="mt-8 flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="h-11 px-8 rounded-full bg-brand text-white text-sm font-semibold shadow-sm hover:opacity-92 active:scale-[0.98] transition-[transform,opacity]"
              >
                시작하기
              </button>
              <button
                type="button"
                onClick={onSkip}
                className="px-3 py-1.5 rounded-full text-xs font-medium text-base-600 dark:text-base-300 hover:bg-base-900/5 dark:hover:bg-white/10 transition-colors"
              >
                기본 설정으로 바로 시작
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // =====================================
  // STEP 4: LIVE DOWNLOAD / SETUP PROGRESS
  // =====================================
  if (step === 4) {
    const phase = ollamaProgress?.phase ?? 'checking';
    const isError = phase === 'error';
    const isReady = phase === 'ready';
    const pct = isReady ? 100 : Math.max(0, Math.min(100, ollamaProgress?.percent ?? 2));
    const ratio = Math.max(0.03, Math.min(1, pct / 100));

    return (
      <div
        className={`w-full h-full flex flex-col bg-base-0 dark:bg-base-900 ${
          isMaximized ? '' : 'border border-base-200/70 dark:border-base-850'
        }`}
      >
        <header
          data-tauri-drag-region
          className="h-11 shrink-0 px-3 flex items-center justify-end select-none"
        >
          <WindowControls
            isMaximized={isMaximized}
            onClose={handleCloseWindow}
            closeLabel={isReopen ? '초기 설정 닫기' : 'Pokat 종료'}
          />
        </header>

        <main className="flex-1 flex flex-col items-center justify-center px-6 pb-12">
          <div className="w-full max-w-[440px] flex flex-col items-center text-center">
            <PokatMascot
              size={52}
              state={isError ? 'error' : isReady ? 'done' : 'working'}
              className="mb-5"
            />
            <h1 className="text-xl font-semibold text-base-900 dark:text-base-100">
              {isError
                ? '모델 준비 중 문제가 발생했습니다'
                : isReady
                  ? '준비가 완료되었습니다'
                  : `${formatModelDisplayName(effectiveLocalModel)} 준비 중`}
            </h1>
            <p className="mt-2 text-sm text-base-500 dark:text-base-400">
              {ollamaProgress?.message || '로컬 AI 엔진과 모델 구성을 확인하고 있습니다.'}
            </p>

            {!isError && (
              <div className="w-full mt-7 space-y-2">
                <div className="w-full h-1.5 rounded-full bg-base-100 dark:bg-base-800 overflow-hidden">
                  <div
                    className="progress-fill"
                    style={{ '--progress': ratio } as React.CSSProperties}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-base-500 tabular">
                  <span>
                    {ollamaProgress && ollamaProgress.totalMb > 0
                      ? `${Math.round(ollamaProgress.downloadedMb)} / ${Math.round(ollamaProgress.totalMb)}\u00A0MB`
                      : isReady
                        ? '완료'
                        : '확인 중'}
                  </span>
                  <span className="flex items-center gap-2.5">
                    {ollamaProgress && ollamaProgress.speedMbps > 0 && (
                      <span>{ollamaProgress.speedMbps.toFixed(1)}{'\u00A0'}MB/s</span>
                    )}
                    <span className="font-medium text-base-700 dark:text-base-200">
                      {Math.round(pct)}%
                    </span>
                  </span>
                </div>
              </div>
            )}

            <div className="mt-8 flex items-center gap-2.5 flex-wrap justify-center">
              {isError ? (
                <>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="h-9 px-4 rounded-full border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
                  >
                    이전 단계로
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartBootstrap(effectiveEngine, effectiveLocalModel, storageDir)}
                    className="h-9 px-5 rounded-full bg-brand text-white text-xs font-medium hover:opacity-90"
                  >
                    다시 시도
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onFinishAfterBootstrap}
                    className="h-9 px-5 rounded-full bg-brand text-white text-xs font-medium hover:opacity-90"
                  >
                    백그라운드에서 계속하고 바로 시작
                  </button>
                  {!isReady && (
                    <button
                      type="button"
                      onClick={() => {
                        onCancelBootstrap();
                        setStep(3);
                      }}
                      className="h-9 px-4 rounded-full border border-base-200 dark:border-base-700 text-xs font-medium text-base-600 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-850"
                    >
                      취소
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  // =====================================
  // STEPS 1-3: NATIVE SPLIT-PANE OOBE
  // =====================================
  return (
    <div
      className={`w-full h-full flex overflow-hidden bg-base-0 dark:bg-base-900 ${
        isMaximized ? '' : 'border border-base-200/70 dark:border-base-850'
      }`}
    >
      {/* Left Rail */}
      <aside className="w-[272px] shrink-0 bg-base-50 dark:bg-base-950 border-e border-base-100 dark:border-base-850/60 flex flex-col select-none">
        <div
          data-tauri-drag-region
          className="h-14 shrink-0 px-5 flex items-center gap-2.5"
        >
          <PokatSidebarLogo height={18} className="text-base-1000 dark:text-base-0" />
          <span className="text-xs font-medium text-base-400">초기 설정</span>
        </div>

        <nav aria-label="초기 설정 단계" className="flex-1 px-3.5 pt-4 space-y-1">
          {RAIL_STEPS.map((rs) => {
            const isActive = step === rs.id;
            const isDone = step > rs.id;
            const canClick = isDone;
            return (
              <button
                key={rs.id}
                type="button"
                disabled={!canClick}
                onClick={() => canClick && setStep(rs.id)}
                className={`w-full px-3 py-2.5 rounded-xl flex items-start gap-3 text-left transition-colors ${
                  isActive
                    ? 'bg-base-200/65 dark:bg-base-850/90 text-base-950 dark:text-base-0'
                    : isDone
                      ? 'text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900'
                      : 'text-base-400 dark:text-base-500 cursor-default'
                }`}
              >
                <span
                  className={`mt-0.5 size-5 shrink-0 rounded-full flex items-center justify-center text-[11px] font-semibold tabular ${
                    isActive
                      ? 'bg-brand text-white'
                      : isDone
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'border border-base-300 dark:border-base-700 text-base-400'
                  }`}
                >
                  {isDone ? <Check size={11} strokeWidth={2.8} aria-hidden="true" /> : rs.id}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium leading-tight">
                    {rs.label}
                  </span>
                  <span className="block text-[11px] text-base-400 mt-0.5">
                    {rs.desc}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Quiet Hardware & Theme Footer */}
        <div className="shrink-0 p-4 border-t border-base-100 dark:border-base-850/60 space-y-3">
          <div className="space-y-1 text-[11.5px] text-base-500 dark:text-base-400">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-base-700 dark:text-base-200">
                {shortGpu(hardware?.gpuName)}
                {hardware?.vramGb ? ` (${hardware.vramGb}\u00A0GB)` : ''}
              </span>
              <span className="shrink-0 tabular">
                {hardware ? `${Math.round(hardware.totalRamGb)}\u00A0GB RAM` : ''}
              </span>
            </div>
            <div className="text-[11px] text-base-400 truncate">
              {engineStatusText}
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleTheme}
            className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-xs text-base-600 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900 transition-colors"
          >
            {theme === 'light' ? (
              <Moon size={13.5} aria-hidden="true" />
            ) : (
              <Sun size={13.5} aria-hidden="true" />
            )}
            <span>{theme === 'light' ? '다크 모드' : '라이트 모드'}</span>
          </button>
        </div>
      </aside>

      {/* Right Main Pane */}
      <div className="flex-1 min-w-0 flex flex-col bg-base-0 dark:bg-base-900">
        <header
          data-tauri-drag-region
          className="h-11 shrink-0 px-3 flex items-center justify-end select-none"
        >
          <WindowControls
            isMaximized={isMaximized}
            onClose={handleCloseWindow}
            closeLabel={isReopen ? '초기 설정 닫기' : 'Pokat 종료'}
          />
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <div key={step} className="anim-tab max-w-[560px] mx-auto w-full px-10 pt-4 pb-8">
            {step === 1 && (
              <div className="space-y-7">
                <div>
                  <h1 className="text-[22px] font-semibold tracking-tight text-base-950 dark:text-base-0">
                    PC 환경 및 저장 위치
                  </h1>
                  <p className="mt-1.5 text-sm text-base-500 dark:text-base-400">
                    감지된 사양을 바탕으로 로컬 AI 모델을 저장할 드라이브를 선택하세요.
                  </p>
                </div>

                {/* 3-column hairline hardware summary */}
                <div className="grid grid-cols-[1.05fr_0.75fr_1.25fr] divide-x divide-base-100 dark:divide-base-850 rounded-2xl border border-base-200 dark:border-base-800 py-4 px-2">
                  <div className="px-3.5 min-w-0">
                    <span className="block text-[11px] text-base-400 mb-1">그래픽카드</span>
                    <span className="block text-[13px] font-semibold text-base-900 dark:text-base-100 truncate tabular">
                      {shortGpu(hardware?.gpuName)}
                    </span>
                    {hardware && hardware.vramGb > 0 && (
                      <span className="block text-[11px] text-base-500 tabular mt-0.5">
                        VRAM {hardware.vramGb}{'\u00A0'}GB
                      </span>
                    )}
                  </div>
                  <div className="px-3.5 min-w-0">
                    <span className="block text-[11px] text-base-400 mb-1">메모리</span>
                    <span className="block text-[13px] font-semibold text-base-900 dark:text-base-100 tabular">
                      {hardware ? `${Math.round(hardware.totalRamGb)}\u00A0GB` : '감지 중'}
                    </span>
                    <span className="block text-[11px] text-base-500 tabular mt-0.5">
                      {hardware ? `여유 ${Math.round(hardware.availRamGb)}\u00A0GB` : ''}
                    </span>
                  </div>
                  <div className="px-3.5 min-w-0">
                    <span className="block text-[11px] text-base-400 mb-1">프로세서</span>
                    <span className="block text-[13px] font-semibold text-base-900 dark:text-base-100 truncate">
                      {hardware?.cpuName
                        ?.replace(/^\s*(AMD|Intel\(R\)|Core\(TM\))\s+/i, '')
                        .replace(/\s+\d+-Core\s+Processor\s*$/i, '')
                        .replace(/\s+Processor\s*$/i, '')
                        .trim() ?? '감지 중'}
                    </span>
                    {hardware && (
                      <span className="block text-[11px] text-base-500 tabular mt-0.5">
                        {hardware.cpuThreads} 스레드
                      </span>
                    )}
                  </div>
                </div>

                {/* Drive selection */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-base-800 dark:text-base-200">
                      <HardDrive size={13.5} className="text-base-400" aria-hidden="true" />
                      <span>로컬 AI 모델 저장 드라이브</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await window.pokat.pickFolder();
                        if (picked) setStorageDir(picked);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-base-500 hover:text-brand transition-colors"
                    >
                      <FolderOpen size={12.5} aria-hidden="true" />
                      <span>폴더 직접 선택</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {drives.map((d) => {
                      const active =
                        storageDir.slice(0, 1).toUpperCase() === d.letter.toUpperCase();
                      const lowSpace = d.freeGb < 10;
                      return (
                        <button
                          key={d.letter}
                          type="button"
                          onClick={() => setStorageDir(d.path)}
                          className={`w-full px-4 py-3 rounded-2xl border flex items-center justify-between text-left transition-colors ${
                            active
                              ? 'border-brand bg-brand/[0.06] dark:bg-brand/15'
                              : 'border-base-200 dark:border-base-800 hover:bg-base-50 dark:hover:bg-base-850/60'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13.5px] font-semibold text-base-900 dark:text-base-100">
                                {d.letter}: 드라이브
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-base-100 dark:bg-base-800 text-[10.5px] font-medium text-base-600 dark:text-base-300">
                                {d.mediaType}
                              </span>
                              {d.recommended && (
                                <span className="px-1.5 py-0.5 rounded bg-brand/12 text-brand text-[10.5px] font-medium">
                                  추천
                                </span>
                              )}
                              {lowSpace && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-400 text-[10.5px] font-medium">
                                  공간 부족
                                </span>
                              )}
                            </div>
                            <span className="block mt-0.5 text-[11px] font-mono text-base-400 truncate">
                              {d.path}
                            </span>
                          </div>
                          <span className="shrink-0 text-xs text-base-500 dark:text-base-400 tabular ms-3">
                            여유 {Math.round(d.freeGb)}{'\u00A0'}GB
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-xs text-base-500 dark:text-base-400 leading-relaxed pt-1">
                    GPU VRAM에서 추론하므로 답변 속도는 동일하며, SSD는 첫 모델 로딩만 더 빠릅니다.
                  </p>
                </div>

                <div className="flex items-center gap-2 text-xs text-base-600 dark:text-base-300 pt-1">
                  <Cpu size={14} className="text-brand shrink-0" aria-hidden="true" />
                  <span>{engineStatusText}</span>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-6">
                <div>
                  <h1 className="text-[22px] font-semibold tracking-tight text-base-950 dark:text-base-0">
                    AI 모델 선택
                  </h1>
                  <p className="mt-1.5 text-sm text-base-500 dark:text-base-400">
                    Pokat 전용 모델, 다른 오픈소스 AI, 또는 클라우드 API를 선택하세요.
                  </p>
                </div>

                {/* 3-tab selector */}
                <div
                  role="tablist"
                  className="grid grid-cols-3 p-1 rounded-xl bg-base-100 dark:bg-base-850 gap-1"
                >
                  {(
                    [
                      ['pebble', 'Pokat 전용 (Pebble)'],
                      ['opensource', '다른 오픈소스 AI'],
                      ['cloud', '클라우드 / 외부 연결'],
                    ] as Array<[ModelTab, string]>
                  ).map(([id, label]) => {
                    const active = modelTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setModelTab(id)}
                        className={`h-8 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-base-0 dark:bg-base-900 text-base-950 dark:text-base-0 shadow-xs'
                            : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {modelTab === 'pebble' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setLocalEngine('local')}
                        className={`px-3 py-2 rounded-xl border text-left transition-colors ${
                          localEngine === 'local'
                            ? 'border-brand bg-brand/[0.06] dark:bg-brand/15'
                            : 'border-base-200 dark:border-base-800 hover:bg-base-50 dark:hover:bg-base-850/60'
                        }`}
                      >
                        <span className="block text-xs font-semibold text-base-900 dark:text-base-100">
                          Pokat 내장 엔진 (추천)
                        </span>
                        <span className="block text-[11px] text-base-500 dark:text-base-400 mt-0.5">
                          Ollama 별도 설치 불필요
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setLocalEngine('ollama')}
                        className={`px-3 py-2 rounded-xl border text-left transition-colors ${
                          localEngine === 'ollama'
                            ? 'border-brand bg-brand/[0.06] dark:bg-brand/15'
                            : 'border-base-200 dark:border-base-800 hover:bg-base-50 dark:hover:bg-base-850/60'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-base-900 dark:text-base-100">
                          <span>기존 Ollama 사용</span>
                          {ollamaStatus?.running && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-medium">
                              실행 중
                            </span>
                          )}
                        </span>
                        <span className="block text-[11px] text-base-500 dark:text-base-400 mt-0.5">
                          11434 포트와 충돌 없이 연동
                        </span>
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      {pebbleCards.map((card) =>
                        renderModelRow(card, card.recommended ? '내 PC 추천' : undefined),
                      )}
                    </div>
                  </div>
                )}

                {modelTab === 'opensource' && (
                  <div className="space-y-4">
                    <p className="text-xs text-base-500 dark:text-base-400">
                      다른 오픈소스 모델은 Ollama(11434)를 통해 자동 설치 및 실행됩니다.
                    </p>
                    <div className="space-y-2.5">
                      {alternativeCards.map((card) =>
                        renderModelRow(card, card.recommended ? '최적 대안' : undefined),
                      )}
                    </div>

                    <div className="pt-2 border-t border-base-100 dark:border-base-850 space-y-1.5">
                      <label
                        htmlFor="oobe-custom-tag"
                        className="block text-xs font-medium text-base-700 dark:text-base-300"
                      >
                        Ollama 모델 태그 직접 입력 (선택)
                      </label>
                      <input
                        id="oobe-custom-tag"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="예: qwen3.5:4b"
                        value={customOllamaTag}
                        onChange={(e) => {
                          modelManuallyPickedRef.current = true;
                          setCustomOllamaTag(e.target.value);
                        }}
                        className="w-full h-9 px-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
                      />
                    </div>
                  </div>
                )}

                {modelTab === 'cloud' && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="oobe-cloud-provider"
                        className="block text-xs font-medium text-base-700 dark:text-base-300"
                      >
                        외부 제공자
                      </label>
                      <span className="relative inline-flex items-center w-full">
                        <select
                          id="oobe-cloud-provider"
                          value={cloudProvider}
                          onChange={(e) => {
                            setCloudProvider(e.target.value as ProviderId);
                            setTestResult(null);
                          }}
                          className="appearance-none w-full h-9 ps-3 pe-8 rounded-xl border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 cursor-pointer"
                        >
                          {CLOUD_PROVIDERS.map((pid) => (
                            <option key={pid} value={pid}>
                              {PROVIDER_META[pid].name}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          size={14}
                          className="pointer-events-none absolute right-2.5 text-base-400"
                          aria-hidden="true"
                        />
                      </span>
                    </div>

                    {activeCloudMeta.needsKey && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="oobe-api-key"
                          className="block text-xs font-medium text-base-700 dark:text-base-300"
                        >
                          API 키
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="oobe-api-key"
                            type={showKey ? 'text' : 'password'}
                            autoComplete="off"
                            spellCheck={false}
                            value={activeCloudCfg.apiKey}
                            onChange={(e) => updateCloudCfg({ apiKey: e.target.value })}
                            placeholder={cloudProvider === 'gemini' ? 'AIza...' : 'sk-...'}
                            className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
                          />
                          <button
                            type="button"
                            onClick={() => setShowKey((v) => !v)}
                            aria-label={showKey ? 'API 키 숨기기' : 'API 키 표시'}
                            className="size-9 rounded-xl border border-base-200 dark:border-base-700 flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                          >
                            {showKey ? (
                              <EyeOff size={14} aria-hidden="true" />
                            ) : (
                              <Eye size={14} aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="oobe-base-url"
                        className="block text-xs font-medium text-base-700 dark:text-base-300"
                      >
                        서버 주소
                      </label>
                      <input
                        id="oobe-base-url"
                        type="url"
                        autoComplete="off"
                        spellCheck={false}
                        value={activeCloudCfg.baseUrl}
                        onChange={(e) => updateCloudCfg({ baseUrl: e.target.value })}
                        placeholder={activeCloudMeta.defaultUrl}
                        className="w-full h-9 px-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="oobe-cloud-model"
                        className="block text-xs font-medium text-base-700 dark:text-base-300"
                      >
                        모델 이름
                      </label>
                      <input
                        id="oobe-cloud-model"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        value={activeCloudCfg.model}
                        onChange={(e) => updateCloudCfg({ model: e.target.value })}
                        placeholder={activeCloudMeta.placeholderModel}
                        className="w-full h-9 px-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
                      />
                    </div>

                    <div className="flex items-center gap-3 pt-1" aria-live="polite">
                      <button
                        type="button"
                        disabled={testing || isCloudMissingKey}
                        onClick={() => void handleTestCloud()}
                        className="h-8 px-4 rounded-full bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90 disabled:opacity-45"
                      >
                        {testing ? '확인 중...' : '연결 테스트'}
                      </button>
                      {testResult && (
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs ${
                            testResult.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {testResult.ok ? (
                            <CheckCircle2 size={14} aria-hidden="true" />
                          ) : (
                            <XCircle size={14} aria-hidden="true" />
                          )}
                          <span>{testResult.message}</span>
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="space-y-7">
                <div>
                  <h1 className="text-[22px] font-semibold tracking-tight text-base-950 dark:text-base-0">
                    권한 및 시작 설정
                  </h1>
                  <p className="mt-1.5 text-sm text-base-500 dark:text-base-400">
                    작업 확인 방식과 기본 폴더를 정하면 바로 시작할 수 있습니다.
                  </p>
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-base-800 dark:text-base-200">
                    실행 권한
                  </span>
                  <div className="space-y-2">
                    {APPROVAL_OPTIONS.map((opt) => {
                      const active = approvalMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => setApprovalMode(opt.mode)}
                          className={`w-full px-4 py-3 rounded-2xl border flex items-center gap-3.5 text-left transition-colors ${
                            active
                              ? 'border-brand bg-brand/[0.06] dark:bg-brand/15'
                              : 'border-base-200 dark:border-base-800 hover:bg-base-50 dark:hover:bg-base-850/60'
                          }`}
                        >
                          <span className={active ? 'text-brand shrink-0' : 'text-base-400 shrink-0'}>
                            {opt.icon}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-[13.5px] font-semibold text-base-900 dark:text-base-100">
                              {opt.title}
                            </span>
                            <span className="block text-xs text-base-500 dark:text-base-400 mt-0.5">
                              {opt.desc}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3 pt-1 border-t border-base-100 dark:border-base-850">
                  <div className="flex items-center justify-between gap-4 pt-2">
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-base-800 dark:text-base-200">
                        기본 작업 폴더
                      </span>
                      <span className="block text-[11.5px] font-mono text-base-500 truncate mt-0.5">
                        {workspaceDir || '기본 홈 폴더'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await window.pokat.pickFolder();
                        if (picked) setWorkspaceDir(picked);
                      }}
                      className="shrink-0 h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
                    >
                      폴더 변경
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-2">
                    <div>
                      <span className="block text-xs font-semibold text-base-800 dark:text-base-200">
                        Windows 시작 시 자동 실행
                      </span>
                      <span className="block text-[11.5px] text-base-500 mt-0.5">
                        로그인 후 트레이에서 바로 단축키로 호출할 수 있습니다.
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={launchAtLogin}
                      aria-label="Windows 시작 시 자동 실행"
                      onClick={() => setLaunchAtLogin((v) => !v)}
                      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${
                        launchAtLogin ? 'bg-brand' : 'bg-base-300 dark:bg-base-700'
                      }`}
                    >
                      <span
                        className={`pointer-events-none block size-4 rounded-full bg-white transition-transform duration-200 ${
                          launchAtLogin ? 'translate-x-[18px]' : 'translate-x-[2px]'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-base-50 dark:bg-base-950 border border-base-100 dark:border-base-850 px-4 py-3 flex items-center justify-between text-xs text-base-600 dark:text-base-300">
                  <span>
                    창 열기 / 숨기기{' '}
                    <kbd className="ms-1.5 px-1.5 py-0.5 rounded bg-base-0 dark:bg-base-850 border border-base-200 dark:border-base-700 font-mono text-[11px]">
                      {settings.hotkeyToggleDot}
                    </kbd>
                  </span>
                  <span>
                    실행 즉시 정지{' '}
                    <kbd className="ms-1.5 px-1.5 py-0.5 rounded bg-base-0 dark:bg-base-850 border border-base-200 dark:border-base-700 font-mono text-[11px]">
                      {settings.hotkeyEmergencyStop}
                    </kbd>
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Anchored Footer */}
        <footer className="h-16 shrink-0 px-10 border-t border-base-100 dark:border-base-850/60 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setStep((prev) => (prev === 3 ? 2 : prev === 2 ? 1 : 0))}
            className="h-9 px-4 rounded-full text-xs font-medium text-base-600 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-850 transition-colors"
          >
            이전
          </button>

          <div className="flex items-center gap-3">
            {step === 2 && isCloudMissingKey && (
              <span className="text-[11.5px] text-amber-600 dark:text-amber-400">
                API 키를 입력하면 다음으로 이동할 수 있습니다
              </span>
            )}
            {step < 3 ? (
              <button
                type="button"
                disabled={step === 2 && isCloudMissingKey}
                onClick={() => setStep((prev) => (prev === 1 ? 2 : 3))}
                className="h-9 px-6 rounded-full bg-brand text-white text-xs font-semibold hover:opacity-90 disabled:opacity-45 transition-opacity"
              >
                다음
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinalAction}
                className="h-9 px-6 rounded-full bg-brand text-white text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                {isChosenLocalReady ? 'Pokat 시작하기' : '설치하고 시작하기'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};
