import React, { useEffect, useRef, useState } from 'react';
import {
  Blocks,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FolderOpen,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ApprovalMode,
  HardwareProfile,
  LocalEngineStatus,
  MemoryCategory,
  MemoryEntry,
  OllamaProgressEvent,
  OllamaStatus,
  PluginInfo,
  PokatSettings,
  ProviderId,
  ReasoningEffort,
  RemoteServerStatus,
  UpdateCheckResult,
  UpdateProgressEvent,
} from '../../shared/types';
import {
  dedupeOllamaModels,
  formatModelDisplayName,
  isLegacyDefaultPersona,
  normalizeEffort,
  normalizeModelId,
  PROVIDER_META,
} from '../../shared/types';
import { PluginsSettingsSection } from './PluginsSettingsSection';

interface SettingsModalProps {
  settings: PokatSettings;
  hardware: HardwareProfile | null;
  localEngineStatus: LocalEngineStatus | null;
  ollamaStatus: OllamaStatus | null;
  ollamaProgress: OllamaProgressEvent | null;
  onSave: (next: PokatSettings) => void;
  onStartLocalBootstrap: (model?: string, storageDir?: string) => void;
  onCancelLocalBootstrap: () => void;
  onDeleteLocalModel: (model: string) => Promise<void>;
  onImportLocalGguf: (storageDir?: string) => Promise<string | null>;
  onRefreshLocalEngine: () => Promise<void>;
  onStartBootstrap: (model?: string, storageDir?: string, baseUrl?: string) => void;
  onCancelBootstrap: () => void;
  onDeleteOllamaModel: (model: string) => Promise<void>;
  onRefreshOllama: (baseUrl?: string) => Promise<void>;
  updateInfo?: UpdateCheckResult | null;
  updateProgress?: UpdateProgressEvent | null;
  onCheckUpdates?: (feedUrl?: string) => Promise<UpdateCheckResult>;
  onInstallUpdate?: (info: UpdateCheckResult) => Promise<void>;
  onCancelUpdate?: () => void;
  onOpenOnboarding?: () => void;
  plugins?: PluginInfo[];
  onPluginsChange?: (next: PluginInfo[]) => void;
  onRunPrompt?: (prompt: string) => void;
  initialTab?: SettingsTab;
  onClose: () => void;
}

type SettingsTab = 'general' | 'local' | 'connections' | 'plugins' | 'assistant' | 'remote' | 'memory';

const ALL_PROVIDERS: ProviderId[] = ['ollama', 'lmstudio', 'gemini', 'openai'];

function matchesInstalled(installed: string[], id: string): boolean {
  const target = id.toLowerCase();
  return installed.some((m) => {
    const ml = m.toLowerCase();
    return ml === target || ml === `${target}:latest` || ml.replace(/:latest$/, '') === target;
  });
}

function shortGpuName(raw?: string): string {
  if (!raw) return '내 PC';
  return raw
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/^AMD\s+Radeon\s+/i, 'Radeon ')
    .trim();
}

const OpenWebUISwitch: React.FC<{
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}> = ({ checked, label, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex items-center h-4 w-7 shrink-0 rounded-full transition-colors duration-200 ${
      checked ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
    }`}
  >
    <span
      className={`pointer-events-none block size-3 rounded-full bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.34,1.36,0.64,1)] ${
        checked ? 'translate-x-[14px]' : 'translate-x-[2px]'
      }`}
    />
  </button>
);

const Section: React.FC<{ title: string; first?: boolean; children: React.ReactNode }> = ({
  title,
  first = false,
  children,
}) => (
  <section className={first ? '' : 'pt-6 mt-6 border-t border-base-100 dark:border-base-850/60'}>
    <h3 className="mb-3 text-[13px] font-medium text-base-900 dark:text-base-100">{title}</h3>
    <div className="space-y-3">{children}</div>
  </section>
);

const SettingRow: React.FC<{
  label: string;
  description?: string;
  children: React.ReactNode;
}> = ({ label, description, children }) => (
  <div className="space-y-1">
    <div className="flex min-h-7 items-center justify-between gap-4">
      <span className="text-xs text-base-800 dark:text-base-200">{label}</span>
      <div className="shrink-0">{children}</div>
    </div>
    {description && (
      <p className="text-[11px] leading-snug text-base-500 dark:text-base-400">{description}</p>
    )}
  </div>
);

const SELECT_CLS =
  'appearance-none h-8 min-w-[116px] ps-3 pe-8 rounded-lg border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850 hover:border-base-300 dark:hover:border-base-600 text-xs text-base-900 dark:text-base-100 transition-colors cursor-pointer';

const StyledSelect: React.FC<React.SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }> = ({
  wrapperClassName = '',
  className = '',
  children,
  ...rest
}) => (
  <span className={`relative inline-flex items-center ${wrapperClassName}`}>
    <select className={`${SELECT_CLS} ${className}`} {...rest}>
      {children}
    </select>
    <ChevronDown
      size={13}
      className="pointer-events-none absolute right-2.5 text-base-400"
      aria-hidden="true"
    />
  </span>
);

const INPUT_CLS =
  'h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500';

const TABS: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
  { id: 'general', label: '일반', icon: <SlidersHorizontal size={14} aria-hidden="true" /> },
  { id: 'local', label: '로컬 AI', icon: <Cpu size={14} aria-hidden="true" /> },
  { id: 'connections', label: '외부 연결', icon: <Plug size={14} aria-hidden="true" /> },
  { id: 'plugins', label: '플러그인', icon: <Blocks size={14} aria-hidden="true" /> },
  { id: 'assistant', label: '비서 및 도구', icon: <Bot size={14} aria-hidden="true" /> },
  { id: 'remote', label: '모바일 리모트', icon: <Smartphone size={14} aria-hidden="true" /> },
  { id: 'memory', label: '기억 및 학습', icon: <Brain size={14} aria-hidden="true" /> },
];

const MEMORY_CATEGORY_LABEL: Record<MemoryCategory, string> = {
  preference: '선호',
  fact: '환경',
  skill: '학습',
  correction: '교정',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  hardware,
  localEngineStatus,
  ollamaStatus,
  ollamaProgress,
  onSave,
  onStartLocalBootstrap,
  onCancelLocalBootstrap,
  onDeleteLocalModel,
  onImportLocalGguf,
  onRefreshLocalEngine,
  onStartBootstrap,
  onCancelBootstrap,
  onDeleteOllamaModel,
  onRefreshOllama,
  updateInfo,
  updateProgress,
  onCheckUpdates,
  onInstallUpdate,
  onCancelUpdate,
  onOpenOnboarding,
  plugins = [],
  onPluginsChange,
  onRunPrompt,
  initialTab = 'general',
  onClose,
}) => {
  const [draft, setDraft] = useState<PokatSettings>(() => {
    const cloned = JSON.parse(JSON.stringify(settings)) as PokatSettings;
    if (isLegacyDefaultPersona(cloned.persona)) {
      cloned.persona = '';
    }
    return cloned;
  });
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [localEngineTab, setLocalEngineTab] = useState<'local' | 'ollama'>(
    settings.provider === 'ollama' ? 'ollama' : 'local',
  );
  const [connProvider, setConnProvider] = useState<ProviderId>(
    ALL_PROVIDERS.includes(draft.provider) ? draft.provider : 'ollama',
  );
  const [customGgufSpec, setCustomGgufSpec] = useState('');
  const [confirmDeleteLocal, setConfirmDeleteLocal] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [customPullTag, setCustomPullTag] = useState('');
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<string | null>(null);
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [newMemCategory, setNewMemCategory] = useState<MemoryCategory>('preference');
  const [newMemContent, setNewMemContent] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkedOnce, setCheckedOnce] = useState(false);
  const [remoteStatus, setRemoteStatus] = useState<RemoteServerStatus | null>(null);
  const [remoteCopied, setRemoteCopied] = useState<string | null>(null);
  const [unloadMsg, setUnloadMsg] = useState<string | null>(null);
  const updateEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab !== 'general') return;
    const hasUpdateFeedback = Boolean(
      checkedOnce ||
        updateInfo?.updateAvailable ||
        updateError ||
        (updateProgress &&
          (updateProgress.phase === 'downloading' ||
            updateProgress.phase === 'verifying' ||
            updateProgress.phase === 'installing')),
    );
    if (!hasUpdateFeedback) return;
    requestAnimationFrame(() => {
      updateEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }, [tab, checkedOnce, updateInfo, updateError, updateProgress?.phase]);

  useEffect(() => {
    void window.pokat
      .getMemories()
      .then((list) => setMemories(Array.isArray(list) ? list : []))
      .catch(() => setMemories([]));
    void window.pokat
      .getAppVersion()
      .then((v) => v && setAppVersion(v))
      .catch(() => {});
    void window.pokat
      .remoteGetStatus()
      .then((st) => setRemoteStatus(st))
      .catch(() => {});
  }, []);

  const restoreThemeAndClose = () => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') restoreThemeAndClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings.theme]);

  const localCfg = draft.providers.local ?? {
    apiKey: '',
    baseUrl: 'http://127.0.0.1:11435',
    model: hardware?.recommendedModel || 'pebble-pro',
  };
  const ollamaCfg = draft.providers.ollama;
  const connCfg = draft.providers[connProvider];
  const connMeta = PROVIDER_META[connProvider];
  const installedLocal = localEngineStatus?.installedModels ?? [];
  const selectedBuiltInModel = localCfg.model || hardware?.recommendedModel || 'pebble-pro';
  const builtInModelReady = matchesInstalled(installedLocal, selectedBuiltInModel);
  const currentLocalStorage =
    draft.localStorageDir || draft.ollamaStorageDir || hardware?.recommendedStorageDir || '';
  const installedModels = ollamaStatus?.installedModels ?? [];
  const visibleInstalled = dedupeOllamaModels([], installedModels);
  const selectedLocalModel = ollamaCfg.model || hardware?.recommendedModel || 'pebble-pro';
  const localModelReady = Boolean(
    ollamaStatus?.running && matchesInstalled(installedModels, selectedLocalModel),
  );
  const gpuShort = shortGpuName(hardware?.gpuName);
  const drives = hardware?.drives ?? [];
  const currentStorage = draft.ollamaStorageDir || hardware?.recommendedStorageDir || '';

  const isBusy = Boolean(
    ollamaProgress &&
      (ollamaProgress.phase === 'checking' ||
        ollamaProgress.phase === 'downloading_engine' ||
        ollamaProgress.phase === 'extracting_engine' ||
        ollamaProgress.phase === 'starting_server' ||
        ollamaProgress.phase === 'pulling_model'),
  );
  const isLocalBusy = isBusy && ollamaProgress?.engine === 'local';
  const isOllamaBusy = isBusy && ollamaProgress?.engine !== 'local';

  const handleThemeSelect = (theme: 'light' | 'dark') => {
    setDraft((prev) => ({ ...prev, theme }));
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
  };

  const updateConn = (patch: Partial<typeof connCfg>) => {
    setDraft((prev) => ({
      ...prev,
      provider: connProvider,
      providers: {
        ...prev.providers,
        [connProvider]: { ...prev.providers[connProvider], ...patch },
      },
    }));
    setTestResult(null);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.pokat.llmTest(connProvider, connCfg);
      setTestResult({ ok: res.ok, message: res.message });
      if (res.models && res.models.length > 0) setFetchedModels(res.models);
    } catch (err) {
      setTestResult({ ok: false, message: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleLoadModels = async () => {
    setTesting(true);
    try {
      const list = await window.pokat.llmListModels(connProvider, connCfg.baseUrl, connCfg.apiKey);
      setFetchedModels(list);
      setTestResult({
        ok: true,
        message: list.length > 0 ? `모델 ${list.length}개 불러옴` : '사용 가능한 모델 없음',
      });
    } catch (err) {
      setTestResult({ ok: false, message: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const activeTabLabel = TABS.find((t) => t.id === tab)?.label ?? '설정';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pokat-settings-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) restoreThemeAndClose();
      }}
      className="anim-backdrop fixed inset-0 z-50 bg-black/40 dark:bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="anim-modal w-[min(860px,calc(100vw-48px))] h-[min(590px,calc(100vh-56px))] rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-900 shadow-2xl overflow-hidden flex">
        {/* Left Navigation Column (Open WebUI SettingsModal.svelte) */}
        <nav
          aria-label="설정 카테고리"
          className="w-[196px] shrink-0 bg-base-50 dark:bg-base-950 border-e border-base-100 dark:border-base-850/50 p-2.5 flex flex-col"
        >
          <h2
            id="pokat-settings-title"
            className="px-2.5 py-2 text-sm font-semibold text-base-900 dark:text-base-100"
          >
            설정
          </h2>
          <div className="space-y-0.5 mt-1" role="tablist">
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={`w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-xs transition-colors text-left ${
                    active
                      ? 'bg-base-200/70 dark:bg-base-850 text-base-900 dark:text-base-0 font-medium'
                      : 'text-base-600 dark:text-base-400 hover:bg-base-100 dark:hover:bg-base-900 hover:text-base-900 dark:hover:text-base-100'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Right Content Pane */}
        <div className="flex-1 flex flex-col min-w-0 bg-base-0 dark:bg-base-900">
          <div className="h-12 shrink-0 px-6 flex items-center justify-between border-b border-base-100 dark:border-base-850/60">
            <span className="text-sm font-medium text-base-900 dark:text-base-100">
              {activeTabLabel}
            </span>
            <button
              type="button"
              onClick={restoreThemeAndClose}
              aria-label="설정 창 닫기"
              className="size-7 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div key={tab} className="anim-tab flex-1 min-h-0 overflow-y-auto px-6 py-4">
            {tab === 'general' && (
              <>
                <Section title="화면 및 기본 동작" first>
                  <SettingRow label="화면 테마">
                    <StyledSelect
                      aria-label="화면 테마"
                      value={draft.theme}
                      onChange={(e) => handleThemeSelect(e.target.value as 'light' | 'dark')}
                    >
                      <option value="light">라이트</option>
                      <option value="dark">다크</option>
                    </StyledSelect>
                  </SettingRow>

                  <SettingRow
                    label="실행 권한"
                    description="터미널 명령이나 마우스/화면 조작을 실행하기 전 확인 방식을 정합니다."
                  >
                    <StyledSelect
                      aria-label="실행 권한"
                      value={draft.approvalMode}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          approvalMode: e.target.value as ApprovalMode,
                        }))
                      }
                    >
                      <option value="ask">승인 요청</option>
                      <option value="smart">나 대신 승인</option>
                      <option value="auto">전체 액세스</option>
                    </StyledSelect>
                  </SettingRow>

                  <SettingRow
                    label="기본 추론 강도"
                    description="Instant는 대기 없는 즉답, Low / Medium / High는 단계별 추론으로 동작합니다."
                  >
                    <StyledSelect
                      aria-label="기본 추론 강도"
                      value={normalizeEffort(draft.reasoningEffort)}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          reasoningEffort: e.target.value as ReasoningEffort,
                        }))
                      }
                    >
                      <option value="instant">Instant</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </StyledSelect>
                  </SettingRow>
                  <SettingRow
                    label="Windows 시작 시 자동 실행"
                    description="로그인 후 트레이에서 바로 단축키로 Pokat을 호출할 수 있습니다."
                  >
                    <OpenWebUISwitch
                      checked={Boolean(draft.launchAtLogin)}
                      label="Windows 시작 시 자동 실행"
                      onChange={(v) => setDraft((prev) => ({ ...prev, launchAtLogin: v }))}
                    />
                  </SettingRow>
                </Section>

                <Section title="단축키">
                  <SettingRow label="창 열기 / 숨기기">
                    <kbd className="px-2 py-0.5 rounded-md border border-base-200 dark:border-base-700 bg-base-50 dark:bg-base-850 font-mono text-[11px] text-base-700 dark:text-base-300">
                      {draft.hotkeyToggleDot}
                    </kbd>
                  </SettingRow>
                  <SettingRow label="실행 즉시 정지">
                    <kbd className="px-2 py-0.5 rounded-md border border-base-200 dark:border-base-700 bg-base-50 dark:bg-base-850 font-mono text-[11px] text-base-700 dark:text-base-300">
                      {draft.hotkeyEmergencyStop}
                    </kbd>
                  </SettingRow>
                </Section>

                {onOpenOnboarding && (
                  <Section title="초기 설정">
                    <SettingRow
                      label="초기 설정 마법사"
                      description="내 PC 사양에 맞는 AI 모델 추천과 저장 드라이브 설정을 다시 엽니다."
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenOnboarding();
                        }}
                        className="h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850 transition-colors"
                      >
                        다시 열기
                      </button>
                    </SettingRow>
                  </Section>
                )}

                <Section title="소프트웨어 업데이트 및 정보">
                  <SettingRow
                    label={appVersion ? `Pokat v${appVersion}` : 'Pokat'}
                    description={
                      updateError
                        ? '업데이트 확인 중 오류가 발생했습니다.'
                        : updateInfo?.updateAvailable
                          ? `새 버전 v${updateInfo.latestVersion}을(를) 사용할 수 있습니다.`
                          : checkedOnce && updateInfo && !updateInfo.updateAvailable
                            ? updateInfo.feedConfigured
                              ? '이미 최신 버전입니다.'
                              : '업데이트 주소가 설정되지 않았습니다.'
                            : '내 Windows PC에서 바로 실행되는 경량 로컬 AI 데스크톱 비서'
                    }
                  >
                    <div className="flex items-center gap-2">
                      {onCheckUpdates && (
                        <button
                          type="button"
                          disabled={checkingUpdate}
                          onClick={async () => {
                            setCheckingUpdate(true);
                            setUpdateError(null);
                            try {
                              await onCheckUpdates();
                              setCheckedOnce(true);
                            } catch (err) {
                              setUpdateError(String(err));
                            } finally {
                              setCheckingUpdate(false);
                            }
                          }}
                          className="h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850 disabled:opacity-50 transition-colors"
                        >
                          {checkingUpdate ? '확인 중...' : '업데이트 확인'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void window.pokat.windowQuit()}
                        className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      >
                        완전 종료
                      </button>
                    </div>
                  </SettingRow>

                  <SettingRow
                    label="시작 시 자동 업데이트"
                    description="새 버전이 있으면 시작 시 자동으로 다운로드하고 설치합니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.autoCheckUpdates !== false}
                      label="시작 시 자동 업데이트"
                      onChange={(v) => setDraft((prev) => ({ ...prev, autoCheckUpdates: v }))}
                    />
                  </SettingRow>

                  {updateError && (
                    <div className="text-xs text-red-600 dark:text-red-400 break-words">
                      {updateError}
                    </div>
                  )}

                  {updateProgress &&
                    (updateProgress.phase === 'downloading' ||
                      updateProgress.phase === 'verifying' ||
                      updateProgress.phase === 'installing') && (
                      <div
                        aria-live="polite"
                        className="rounded-xl border border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-850/60 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-base-800 dark:text-base-200 truncate">
                            {updateProgress.message}
                          </span>
                          <span className="flex items-center gap-2 shrink-0 text-base-500 tabular">
                            {updateProgress.speedMbps > 0 && (
                              <span>{updateProgress.speedMbps.toFixed(1)}{'\u00A0'}MB/s</span>
                            )}
                            <span>{Math.round(updateProgress.percent)}%</span>
                            {updateProgress.phase === 'downloading' && onCancelUpdate && (
                              <button
                                type="button"
                                onClick={onCancelUpdate}
                                className="text-base-600 hover:text-base-900 dark:hover:text-base-100"
                              >
                                취소
                              </button>
                            )}
                          </span>
                        </div>
                        <div className="w-full h-1 rounded-full bg-base-200 dark:bg-base-800 overflow-hidden">
                          <div
                            className="progress-fill"
                            style={
                              {
                                '--progress': Math.max(
                                  0.03,
                                  Math.min(1, updateProgress.percent / 100),
                                ),
                              } as React.CSSProperties
                            }
                          />
                        </div>
                      </div>
                    )}

                  {updateInfo && updateInfo.updateAvailable && (
                    <div className="rounded-xl border border-brand/25 bg-brand/[0.06] dark:bg-brand/15 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-base-900 dark:text-base-100">
                          새 버전 v{updateInfo.latestVersion} 사용 가능
                        </span>
                        {onInstallUpdate && (
                          <button
                            type="button"
                            onClick={async () => {
                              setUpdateError(null);
                              try {
                                await onInstallUpdate(updateInfo);
                              } catch (err) {
                                if (String(err) !== 'CANCELLED') setUpdateError(String(err));
                              }
                            }}
                            className="h-7 px-3 rounded-full bg-brand text-white text-[11.5px] font-medium hover:opacity-90"
                          >
                            지금 업데이트
                          </button>
                        )}
                      </div>
                      {updateInfo.releaseNotes && (
                        <p className="text-[11px] text-base-600 dark:text-base-300 whitespace-pre-line line-clamp-4">
                          {updateInfo.releaseNotes}
                        </p>
                      )}
                    </div>
                  )}

                  <div ref={updateEndRef} />
                </Section>
              </>
            )}

            {tab === 'local' && (
              <>
                <div
                  role="tablist"
                  className="grid grid-cols-2 p-1 mb-5 rounded-xl bg-base-100 dark:bg-base-850 gap-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={localEngineTab === 'local'}
                    onClick={() => setLocalEngineTab('local')}
                    className={`h-8 rounded-lg text-xs font-medium transition-colors ${
                      localEngineTab === 'local'
                        ? 'bg-base-0 dark:bg-base-900 text-base-950 dark:text-base-0 shadow-xs'
                        : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
                    }`}
                  >
                    Pokat 내장 엔진 (설치 불필요)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={localEngineTab === 'ollama'}
                    onClick={() => setLocalEngineTab('ollama')}
                    className={`h-8 rounded-lg text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                      localEngineTab === 'ollama'
                        ? 'bg-base-0 dark:bg-base-900 text-base-950 dark:text-base-0 shadow-xs'
                        : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
                    }`}
                  >
                    <span>Ollama 연동</span>
                    {ollamaStatus?.running && (
                      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {localEngineTab === 'local' ? (
                  <>
                    <Section title="Pokat 내장 엔진 (포트 11435)" first>
                      {ollamaStatus?.running && (
                        <div className="rounded-xl border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850/60 px-3 py-2 flex items-center justify-between gap-2 text-[11.5px] text-base-600 dark:text-base-300">
                          <span>
                            {visibleInstalled.length > 0
                              ? `기존 Ollama(11434, 모델 ${visibleInstalled.length}개)가 감지되었습니다. 폴더와 포트가 분리되어 충돌하지 않습니다.`
                              : '기존 Ollama(11434)가 감지되었습니다. 폴더와 포트가 분리되어 충돌하지 않습니다.'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setLocalEngineTab('ollama');
                              setDraft((prev) => ({ ...prev, provider: 'ollama' }));
                            }}
                            className="shrink-0 font-medium text-brand hover:underline"
                          >
                            전환
                          </button>
                        </div>
                      )}

                      {hardware && (
                        <SettingRow label="감지된 하드웨어">
                          <span className="text-xs text-base-600 dark:text-base-400 tabular">
                            {gpuShort}
                            {hardware.vramGb > 0 ? ` (${hardware.vramGb}\u00A0GB)` : ''} / RAM{' '}
                            {Math.round(hardware.totalRamGb)}{'\u00A0'}GB
                          </span>
                        </SettingRow>
                      )}

                      <SettingRow label="내장 가속 백엔드">
                        <span className="text-xs text-base-600 dark:text-base-400">
                          {localEngineStatus?.backend === 'vulkan'
                            ? 'Vulkan GPU 가속'
                            : localEngineStatus?.backend === 'cpu'
                              ? 'CPU 모드'
                              : '설치 시 자동 감지'}
                        </span>
                      </SettingRow>

                      <SettingRow label="기본 모델">
                        <StyledSelect
                          aria-label="기본 내장 모델"
                          value={normalizeModelId(selectedBuiltInModel)}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              provider: 'local',
                              providers: {
                                ...prev.providers,
                                local: {
                                  ...(prev.providers.local ?? { apiKey: '', baseUrl: 'http://127.0.0.1:11435', model: 'pebble-pro' }),
                                  model: e.target.value,
                                },
                              },
                            }))
                          }
                        >
                          <option value="pebble-mini">Pebble 1.0 Mini (초경량 공통)</option>
                          <option value="pebble-lite">Pebble 1.0 Lite (노트북 경량 공통)</option>
                          <option value="pebble-pro">Pebble 1.0 Pro (기본 올라운더 추천)</option>
                          <option value="pebble-ultra" disabled>Pebble 1.0 Ultra (준비 중)</option>
                          {installedLocal
                            .filter(
                              (m) =>
                                !['pebble-mini', 'pebble-lite', 'pebble-pro', 'pebble-ultra'].includes(
                                  normalizeModelId(m),
                                ),
                            )
                            .map((m) => (
                              <option key={m} value={normalizeModelId(m)}>
                                {formatModelDisplayName(m)}
                              </option>
                            ))}
                        </StyledSelect>
                      </SettingRow>

                      {isLocalBusy && ollamaProgress ? (
                        <div
                          aria-live="polite"
                          className="rounded-xl border border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-850/60 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-base-800 dark:text-base-200 truncate">
                              {ollamaProgress.message}
                            </span>
                            <span className="flex items-center gap-2 shrink-0 text-base-500 tabular">
                              {ollamaProgress.speedMbps > 0 && (
                                <span>{ollamaProgress.speedMbps.toFixed(1)}{'\u00A0'}MB/s</span>
                              )}
                              <span>{Math.round(ollamaProgress.percent)}%</span>
                              <button
                                type="button"
                                onClick={onCancelLocalBootstrap}
                                className="text-base-600 hover:text-base-900 dark:hover:text-base-100"
                              >
                                중지
                              </button>
                            </span>
                          </div>
                          <div className="w-full h-1 rounded-full bg-base-200 dark:bg-base-800 overflow-hidden">
                            <div
                              className="progress-fill"
                              style={
                                {
                                  '--progress': Math.max(
                                    0.03,
                                    Math.min(1, ollamaProgress.percent / 100),
                                  ),
                                } as React.CSSProperties
                              }
                            />
                          </div>
                        </div>
                      ) : (
                        <SettingRow label="준비 상태">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex items-center gap-1.5 text-xs text-base-600 dark:text-base-400">
                              <span
                                className={`size-2 rounded-full ${
                                  builtInModelReady ? 'bg-emerald-500' : 'bg-base-300 dark:bg-base-600'
                                }`}
                                aria-hidden="true"
                              />
                              <span>
                                {builtInModelReady
                                  ? localEngineStatus?.running
                                    ? '실행 중'
                                    : '준비됨'
                                  : '설치 필요'}
                              </span>
                            </span>
                            {!builtInModelReady &&
                              normalizeModelId(selectedBuiltInModel) !== 'pebble-ultra' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onStartLocalBootstrap(selectedBuiltInModel, currentLocalStorage)
                                }
                                className="px-3 py-1 rounded-full bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90"
                              >
                                설치
                              </button>
                            )}
                          </div>
                        </SettingRow>
                      )}

                      <SettingRow
                        label="모델 저장 드라이브"
                        description="Ollama 모델 폴더와 분리된 gguf 전용 폴더에 저장됩니다."
                      >
                        <div className="flex items-center gap-1.5">
                          {drives.length > 0 && (
                            <StyledSelect
                              aria-label="내장 모델 저장 드라이브"
                              className="tabular"
                              value={
                                drives.find(
                                  (d) =>
                                    d.letter.toUpperCase() ===
                                    currentLocalStorage.slice(0, 1).toUpperCase(),
                                )?.path ?? currentLocalStorage
                              }
                              onChange={(e) =>
                                setDraft((prev) => ({ ...prev, localStorageDir: e.target.value }))
                              }
                            >
                              {drives.map((d) => (
                                <option key={d.letter} value={d.path}>
                                  {d.letter}: {d.mediaType} ({Math.round(d.freeGb)}{'\u00A0'}GB)
                                </option>
                              ))}
                            </StyledSelect>
                          )}
                          <button
                            type="button"
                            aria-label="다른 폴더 직접 선택"
                            onClick={async () => {
                              const picked = await window.pokat.pickFolder();
                              if (picked) {
                                setDraft((prev) => ({ ...prev, localStorageDir: picked }));
                              }
                            }}
                            className="size-8 rounded-lg border border-base-200 dark:border-base-700 flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                          >
                            <FolderOpen size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </SettingRow>
                    </Section>

                    <Section title="내장 모델 관리">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            setImportMsg(null);
                            try {
                              const slug = await onImportLocalGguf(currentLocalStorage);
                              if (slug) {
                                setImportMsg(`불러오기 완료: ${slug}`);
                                setDraft((prev) => ({
                                  ...prev,
                                  provider: 'local',
                                  providers: {
                                    ...prev.providers,
                                    local: {
                                      ...(prev.providers.local ?? { apiKey: '', baseUrl: 'http://127.0.0.1:11435', model: slug }),
                                      model: slug,
                                    },
                                  },
                                }));
                              }
                            } catch (err) {
                              setImportMsg(String(err));
                            }
                          }}
                          className="h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850"
                        >
                          GGUF 파일 불러오기
                        </button>
                        {importMsg && (
                          <span className="text-[11px] text-base-500 dark:text-base-400">
                            {importMsg}
                          </span>
                        )}
                      </div>

                      <form
                        className="flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const spec = customGgufSpec.trim();
                          if (!spec || isBusy) return;
                          onStartLocalBootstrap(spec, currentLocalStorage);
                          setCustomGgufSpec('');
                        }}
                      >
                        <input
                          name="customGgufSpec"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="owner/repo:model.gguf 또는 HTTPS .gguf 주소"
                          value={customGgufSpec}
                          onChange={(e) => setCustomGgufSpec(e.target.value)}
                          className={`${INPUT_CLS} flex-1 min-w-0`}
                        />
                        <button
                          type="submit"
                          disabled={!customGgufSpec.trim() || isBusy}
                          className="h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850 disabled:opacity-50"
                        >
                          설치
                        </button>
                      </form>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] font-medium text-base-500">
                          설치된 내장 모델 ({installedLocal.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => void onRefreshLocalEngine()}
                          className="text-[11px] text-base-500 hover:text-base-900 dark:hover:text-base-100"
                        >
                          새로고침
                        </button>
                      </div>

                      {installedLocal.length === 0 ? (
                        <div className="py-3 text-xs text-base-400">설치된 내장 모델이 없습니다</div>
                      ) : (
                        <div className="divide-y divide-base-100 dark:divide-base-850 border-t border-b border-base-100 dark:border-base-850">
                          {installedLocal.map((tag) => {
                            const isConfirming = confirmDeleteLocal === tag;
                            return (
                              <div key={tag} className="flex items-center justify-between py-2 gap-2">
                                <span className="text-xs text-base-800 dark:text-base-200 truncate">
                                  {formatModelDisplayName(tag)}
                                </span>
                                {isConfirming ? (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteLocal(null);
                                        void onDeleteLocalModel(tag);
                                      }}
                                      className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-medium"
                                    >
                                      삭제 확인
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteLocal(null)}
                                      className="px-2 py-0.5 rounded-md text-[11px] text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                                    >
                                      취소
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`${formatModelDisplayName(tag)} 삭제`}
                                    onClick={() => setConfirmDeleteLocal(tag)}
                                    className="size-7 rounded-lg flex items-center justify-center text-base-400 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                                  >
                                    <Trash2 size={13} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </Section>
                  </>
                ) : (
                  <>
                <Section title="내 PC 사양 및 기본 모델 (Ollama 11434)" first>
                  {hardware && (
                    <SettingRow label="감지된 하드웨어">
                      <span className="text-xs text-base-600 dark:text-base-400 tabular">
                        {gpuShort}
                        {hardware.vramGb > 0 ? ` (${hardware.vramGb}\u00A0GB)` : ''} / RAM{' '}
                        {Math.round(hardware.totalRamGb)}{'\u00A0'}GB
                      </span>
                    </SettingRow>
                  )}

                  <SettingRow label="기본 모델">
                    <StyledSelect
                      aria-label="기본 로컬 모델"
                      value={normalizeModelId(selectedLocalModel)}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          provider: 'ollama',
                          providers: {
                            ...prev.providers,
                            ollama: { ...prev.providers.ollama, model: e.target.value },
                          },
                        }))
                      }
                    >
                      <option value="pebble-mini">Pebble 1.0 Mini (초경량 공통)</option>
                      <option value="pebble-lite">Pebble 1.0 Lite (노트북 경량 공통)</option>
                      <option value="pebble-pro">Pebble 1.0 Pro (기본 올라운더 추천)</option>
                      <option value="pebble-ultra" disabled>Pebble 1.0 Ultra (준비 중)</option>
                      {visibleInstalled
                        .filter((m) => {
                          const n = normalizeModelId(m);
                          return (
                            n !== 'pebble-mini' &&
                            n !== 'pebble-lite' &&
                            n !== 'pebble-pro' &&
                            n !== 'pebble-ultra'
                          );
                        })
                        .map((m) => (
                          <option key={m} value={normalizeModelId(m)}>
                            {formatModelDisplayName(m)}
                          </option>
                        ))}
                      {!['pebble-mini', 'pebble-lite', 'pebble-pro', 'pebble-ultra'].includes(
                        normalizeModelId(selectedLocalModel),
                      ) &&
                        !matchesInstalled(visibleInstalled, selectedLocalModel) && (
                          <option value={normalizeModelId(selectedLocalModel)}>
                            {formatModelDisplayName(selectedLocalModel)}
                          </option>
                        )}
                    </StyledSelect>
                  </SettingRow>

                  {isOllamaBusy && ollamaProgress ? (
                    <div
                      aria-live="polite"
                      className="rounded-xl border border-base-200 dark:border-base-800 bg-base-50 dark:bg-base-850/60 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-base-800 dark:text-base-200 truncate">
                          {ollamaProgress.message}
                        </span>
                        <span className="flex items-center gap-2 shrink-0 text-base-500 tabular">
                          {ollamaProgress.speedMbps > 0 && (
                            <span>{ollamaProgress.speedMbps.toFixed(1)}{'\u00A0'}MB/s</span>
                          )}
                          <span>{Math.round(ollamaProgress.percent)}%</span>
                          <button
                            type="button"
                            onClick={onCancelBootstrap}
                            className="text-base-600 hover:text-base-900 dark:hover:text-base-100"
                          >
                            중지
                          </button>
                        </span>
                      </div>
                      <div className="w-full h-1 rounded-full bg-base-200 dark:bg-base-800 overflow-hidden">
                        <div
                          className="progress-fill"
                          style={
                            {
                              '--progress': Math.max(
                                0.03,
                                Math.min(1, ollamaProgress.percent / 100),
                              ),
                            } as React.CSSProperties
                          }
                        />
                      </div>
                    </div>
                  ) : (
                    <SettingRow label="준비 상태">
                      <div className="flex items-center gap-2.5">
                        <span className="inline-flex items-center gap-1.5 text-xs text-base-600 dark:text-base-400">
                          <span
                            className={`size-2 rounded-full ${
                              localModelReady ? 'bg-emerald-500' : 'bg-base-300 dark:bg-base-600'
                            }`}
                            aria-hidden="true"
                          />
                          <span>{localModelReady ? '준비됨' : '설치 필요'}</span>
                        </span>
                        {!localModelReady &&
                          normalizeModelId(selectedLocalModel) !== 'pebble-ultra' && (
                          <button
                            type="button"
                            onClick={() =>
                              onStartBootstrap(
                                selectedLocalModel,
                                currentStorage,
                                ollamaCfg.baseUrl,
                              )
                            }
                            className="px-3 py-1 rounded-full bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90"
                          >
                            설치
                          </button>
                        )}
                      </div>
                    </SettingRow>
                  )}

                  <SettingRow
                    label="모델 저장 드라이브"
                    description="추론 속도는 GPU에서 돌아 동일하며 SSD는 첫 로딩만 더 빠릅니다."
                  >
                    <div className="flex items-center gap-1.5">
                      {drives.length > 0 && (
                        <StyledSelect
                          aria-label="모델 저장 드라이브"
                          className="tabular"
                          value={
                            drives.find(
                              (d) =>
                                d.letter.toUpperCase() ===
                                currentStorage.slice(0, 1).toUpperCase(),
                            )?.path ?? currentStorage
                          }
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, ollamaStorageDir: e.target.value }))
                          }
                        >
                          {drives.map((d) => (
                            <option key={d.letter} value={d.path}>
                              {d.letter}: {d.mediaType} ({Math.round(d.freeGb)}{'\u00A0'}GB)
                            </option>
                          ))}
                        </StyledSelect>
                      )}
                      <button
                        type="button"
                        aria-label="다른 폴더 직접 선택"
                        onClick={async () => {
                          const picked = await window.pokat.pickFolder();
                          if (picked) {
                            setDraft((prev) => ({ ...prev, ollamaStorageDir: picked }));
                          }
                        }}
                        className="size-8 rounded-lg border border-base-200 dark:border-base-700 flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                      >
                        <FolderOpen size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </SettingRow>
                </Section>

                <Section title="모델 관리">
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const tag = customPullTag.trim();
                      if (!tag || isBusy) return;
                      setDraft((prev) => ({
                        ...prev,
                        provider: 'ollama',
                        providers: {
                          ...prev.providers,
                          ollama: { ...prev.providers.ollama, model: tag },
                        },
                      }));
                      onStartBootstrap(tag, currentStorage, ollamaCfg.baseUrl);
                      setCustomPullTag('');
                    }}
                  >
                    <input
                      name="customOllamaModel"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="Ollama 모델 태그 직접 추가 (예: gemma3:12b)"
                      value={customPullTag}
                      onChange={(e) => setCustomPullTag(e.target.value)}
                      className={`${INPUT_CLS} flex-1 min-w-0`}
                    />
                    <button
                      type="submit"
                      disabled={!customPullTag.trim() || isBusy}
                      className="h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 text-xs font-medium text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850 disabled:opacity-50"
                    >
                      설치
                    </button>
                  </form>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-medium text-base-500">
                      설치된 모델 ({visibleInstalled.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => void onRefreshOllama(ollamaCfg.baseUrl)}
                      className="text-[11px] text-base-500 hover:text-base-900 dark:hover:text-base-100"
                    >
                      새로고침
                    </button>
                  </div>

                  {visibleInstalled.length === 0 ? (
                    <div className="py-3 text-xs text-base-400">설치된 모델이 없습니다</div>
                  ) : (
                    <div className="divide-y divide-base-100 dark:divide-base-850 border-t border-b border-base-100 dark:border-base-850">
                      {visibleInstalled.map((tag) => {
                        const isConfirming = confirmDeleteModel === tag;
                        return (
                          <div key={tag} className="flex items-center justify-between py-2 gap-2">
                            <span className="font-mono text-xs text-base-800 dark:text-base-200 truncate">
                              {tag}
                            </span>
                            {isConfirming ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteModel(null);
                                    void onDeleteOllamaModel(tag);
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-medium"
                                >
                                  삭제 확인
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteModel(null)}
                                  className="px-2 py-0.5 rounded-md text-[11px] text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                                >
                                  취소
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`${tag} 삭제`}
                                onClick={() => setConfirmDeleteModel(tag)}
                                className="size-7 rounded-lg flex items-center justify-center text-base-400 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Section>
                  </>
                )}
              </>
            )}

            {tab === 'connections' && (
              <Section title="엔진 및 API 연결" first>
                <SettingRow label="활성 엔진">
                  <StyledSelect
                    aria-label="활성 AI 엔진"
                    value={connProvider}
                    onChange={(e) => {
                      const next = e.target.value as ProviderId;
                      setConnProvider(next);
                      setDraft((prev) => ({ ...prev, provider: next }));
                      setTestResult(null);
                      setFetchedModels([]);
                    }}
                  >
                    {ALL_PROVIDERS.map((pid) => (
                      <option key={pid} value={pid}>
                        {PROVIDER_META[pid].name}
                      </option>
                    ))}
                  </StyledSelect>
                </SettingRow>

                {connMeta.needsKey && (
                  <div className="space-y-1">
                    <label htmlFor="conn-api-key" className="block text-xs text-base-800 dark:text-base-200">
                      API 키
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id="conn-api-key"
                        name="externalApiKey"
                        autoComplete="off"
                        spellCheck={false}
                        type={showKey ? 'text' : 'password'}
                        value={connCfg.apiKey}
                        onChange={(e) => updateConn({ apiKey: e.target.value })}
                        placeholder={connProvider === 'gemini' ? 'AIza…' : 'sk-…'}
                        className={`${INPUT_CLS} flex-1 min-w-0`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        aria-label={showKey ? 'API 키 숨기기' : 'API 키 표시'}
                        className="size-8 rounded-lg border border-base-200 dark:border-base-700 flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-850"
                      >
                        {showKey ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="conn-base-url" className="block text-xs text-base-800 dark:text-base-200">
                    서버 주소
                  </label>
                  <input
                    id="conn-base-url"
                    name="externalBaseUrl"
                    type="url"
                    autoComplete="off"
                    spellCheck={false}
                    value={connCfg.baseUrl}
                    onChange={(e) => updateConn({ baseUrl: e.target.value })}
                    placeholder={connMeta.defaultUrl}
                    className={`${INPUT_CLS} w-full`}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="conn-model" className="block text-xs text-base-800 dark:text-base-200">
                    모델 이름
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="conn-model"
                      name="externalModelName"
                      autoComplete="off"
                      spellCheck={false}
                      value={connCfg.model}
                      onChange={(e) => updateConn({ model: e.target.value })}
                      placeholder={connMeta.placeholderModel}
                      className={`${INPUT_CLS} flex-1 min-w-0`}
                    />
                    <button
                      type="button"
                      disabled={testing}
                      onClick={() => void handleLoadModels()}
                      className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 inline-flex items-center gap-1.5 text-xs text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-850 disabled:opacity-50"
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      <span>목록 조회</span>
                    </button>
                  </div>
                  {fetchedModels.length > 0 && (
                    <StyledSelect
                      aria-label="조회된 모델 선택"
                      wrapperClassName="w-full mt-1.5"
                      className="w-full"
                      value={connCfg.model}
                      onChange={(e) => updateConn({ model: e.target.value })}
                    >
                      {fetchedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </StyledSelect>
                  )}
                </div>

                <div className="flex items-center gap-3 pt-1" aria-live="polite">
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestConnection()}
                    className="h-8 px-3.5 rounded-full bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                  >
                    {testing ? '확인 중…' : '연결 테스트'}
                  </button>
                  {testResult && (
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs ${
                        testResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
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
              </Section>
            )}

            {tab === 'plugins' && (
              <PluginsSettingsSection
                plugins={plugins}
                onPluginsChange={(next) => onPluginsChange?.(next)}
                onRunPrompt={(prompt) => {
                  onClose();
                  onRunPrompt?.(prompt);
                }}
              />
            )}

            {tab === 'remote' && (
              <>
                <Section title="모바일 리모트 연결" first>
                  <SettingRow
                    label="모바일 리모트 허용"
                    description="같은 Wi-Fi 또는 USB 연결된 휴대폰 Pokat에서 이 PC를 찾고 연결할 수 있습니다."
                  >
                    <OpenWebUISwitch
                      checked={remoteStatus?.enabled ?? Boolean(draft.remoteEnabled ?? true)}
                      label="모바일 리모트 허용"
                      onChange={async (v) => {
                        const allow = remoteStatus?.allowControl ?? Boolean(draft.remoteAllowControl ?? true);
                        setDraft((p) => ({ ...p, remoteEnabled: v }));
                        try {
                          setRemoteStatus(await window.pokat.remoteUpdateConfig(v, allow));
                        } catch {}
                      }}
                    />
                  </SettingRow>

                  <SettingRow
                    label="원격 마우스/키보드/터미널 허용"
                    description="끄면 화면 보기와 PC AI 채팅만 허용되고 제어 명령은 차단됩니다."
                  >
                    <OpenWebUISwitch
                      checked={remoteStatus?.allowControl ?? Boolean(draft.remoteAllowControl ?? true)}
                      label="원격 마우스/키보드/터미널 허용"
                      onChange={async (v) => {
                        const en = remoteStatus?.enabled ?? Boolean(draft.remoteEnabled ?? true);
                        setDraft((p) => ({ ...p, remoteAllowControl: v }));
                        try {
                          setRemoteStatus(await window.pokat.remoteUpdateConfig(en, v));
                        } catch {}
                      }}
                    />
                  </SettingRow>

                  <SettingRow label="연결 상태">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                        remoteStatus?.running && remoteStatus?.enabled
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-base-500 dark:text-base-400'
                      }`}
                    >
                      <span
                        className={`size-2 rounded-full ${
                          remoteStatus?.running && remoteStatus?.enabled ? 'bg-emerald-500' : 'bg-base-400'
                        }`}
                      />
                      {remoteStatus?.running && remoteStatus?.enabled ? '실행 중' : '꺼짐'}
                    </span>
                  </SettingRow>
                </Section>

                <Section title="페어링 PIN">
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850 px-4 py-3">
                    <div>
                      <p className="text-[11px] text-base-500 dark:text-base-400 mb-1">
                        휴대폰 Pokat의 PC 리모트 화면에 아래 6자리 PIN을 입력하세요.
                      </p>
                      <span className="font-mono text-2xl font-bold tracking-[0.28em] text-base-900 dark:text-base-0 tabular">
                        {remoteStatus?.pin || '------'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const next = await window.pokat.remoteRegeneratePin();
                          setRemoteStatus(next);
                          setDraft((p) => ({ ...p, remotePin: next.pin }));
                        } catch {}
                      }}
                      className="h-8 px-3 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-900 text-xs font-medium text-base-800 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 inline-flex items-center gap-1.5 shrink-0"
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      PIN 재발급
                    </button>
                  </div>
                </Section>

                <Section title="연결 주소">
                  {(remoteStatus?.urls?.length ?? 0) > 0 ? (
                    <div className="space-y-2">
                      {remoteStatus!.urls.map((url) => (
                        <div
                          key={url}
                          className="flex items-center justify-between gap-2 rounded-lg border border-base-200 dark:border-base-700 bg-base-50/60 dark:bg-base-850 px-3 py-2"
                        >
                          <span className="font-mono text-xs text-base-800 dark:text-base-200">{url}</span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(url);
                              setRemoteCopied(url);
                              setTimeout(() => setRemoteCopied(null), 1600);
                            }}
                            className="h-7 px-2.5 rounded-md border border-base-200 dark:border-base-700 text-[11px] font-medium text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-800 inline-flex items-center gap-1"
                          >
                            <Copy size={11} aria-hidden="true" />
                            {remoteCopied === url ? '복사됨' : '복사'}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-base-500 dark:text-base-400">
                      감지된 LAN 주소가 없습니다. USB 연결 시 휴대폰에서 http://127.0.0.1:17890 주소를 사용하세요.
                    </p>
                  )}
                  <p className="text-[11px] text-base-500 dark:text-base-400">
                    Windows 방화벽에서 포트 {remoteStatus?.port ?? 17890}(TCP) 및 {remoteStatus?.discoveryPort ?? 17891}(UDP)을 허용해야 같은 Wi-Fi에서 자동 검색됩니다.
                  </p>
                </Section>
              </>
            )}

            {tab === 'assistant' && (
              <>
                <Section title="자동화 및 화면 제어" first>
                  <SettingRow
                    label="앱 시작 시 로컬 AI 자동 준비"
                    description="내장 AI 엔진과 추천 모델이 없으면 백그라운드에서 자동으로 준비합니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.autoBootstrapOllama}
                      label="앱 시작 시 로컬 AI 자동 준비"
                      onChange={(v) => setDraft((p) => ({ ...p, autoBootstrapOllama: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="화면 캡처 시 Pokat 창 잠시 숨기기"
                    description="뒤에 있는 대상 프로그램을 가리지 않고 정확하게 촬영합니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.hideMainOnCapture}
                      label="화면 캡처 시 Pokat 창 잠시 숨기기"
                      onChange={(v) => setDraft((p) => ({ ...p, hideMainOnCapture: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="클릭 정확도용 좌표 격자 표시"
                    description="AI에게 전달하는 캡처 화면에 0~1000 정규화 좌표 격자를 덧그립니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.sendCoordGrid}
                      label="클릭 정확도용 좌표 격자 표시"
                      onChange={(v) => setDraft((p) => ({ ...p, sendCoordGrid: v }))}
                    />
                  </SettingRow>

                  <SettingRow label="최대 연속 도구 실행 횟수">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={40}
                      aria-label="최대 연속 도구 실행 횟수"
                      value={draft.maxAgentSteps}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          maxAgentSteps: Math.max(1, Math.min(40, Number(e.target.value) || 15)),
                        }))
                      }
                      className={`${INPUT_CLS} w-20 text-right tabular`}
                    />
                  </SettingRow>
                </Section>

                <Section title="자동 실행 및 알림">
                  <SettingRow
                    label="백그라운드 실행 일시 중지"
                    description="켜면 예약 작업, 리마인더, 리소스 감지와 PC 활동 기록이 잠시 멈춥니다."
                  >
                    <OpenWebUISwitch
                      checked={Boolean(draft.dotPaused)}
                      label="백그라운드 실행 일시 중지"
                      onChange={(v) => setDraft((p) => ({ ...p, dotPaused: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="데스크톱 완료 알림"
                    description="긴 작업이나 예약 실행이 끝났을 때 Windows 알림을 띄웁니다."
                  >
                    <StyledSelect
                      aria-label="데스크톱 완료 알림"
                      className="min-w-[168px]"
                      value={draft.notificationMode ?? 'background'}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          notificationMode: e.target.value as 'background' | 'always' | 'never',
                        }))
                      }
                    >
                      <option value="background">백그라운드일 때만 (추천)</option>
                      <option value="always">항상 알림</option>
                      <option value="never">알림 끄기</option>
                    </StyledSelect>
                  </SettingRow>

                  <SettingRow
                    label="로컬 PC 활동 기록"
                    description="활성 앱과 창 제목 사용 시간을 내 PC에만 저장합니다 (비밀번호 및 시크릿 창 제외)."
                  >
                    <OpenWebUISwitch
                      checked={draft.computerHistoryEnabled !== false}
                      label="로컬 PC 활동 기록"
                      onChange={(v) => setDraft((p) => ({ ...p, computerHistoryEnabled: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="클립보드 기록 (메모리 전용)"
                    description="최근 복사한 텍스트를 메모리에만 임시 보관해 빠른 명령과 PC 패널에서 바로 쓸 수 있습니다. 비밀번호와 시크릿 창은 제외됩니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.clipboardHistoryEnabled !== false}
                      label="클립보드 기록 (메모리 전용)"
                      onChange={(v) => setDraft((p) => ({ ...p, clipboardHistoryEnabled: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="PC 리소스 경고 알림"
                    description="메모리 92% 이상 또는 디스크 여유 공간 8GB 미만일 때 알려줍니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.proactiveHealthWatch !== false}
                      label="PC 리소스 경고 알림"
                      onChange={(v) => setDraft((p) => ({ ...p, proactiveHealthWatch: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="매일 아침 데일리 브리핑"
                    description="지정한 시각에 오늘 날씨, 뉴스, PC 상태를 자동으로 정리해줍니다."
                  >
                    <div className="flex items-center gap-2">
                      {draft.proactiveDailyBriefing && (
                        <input
                          type="time"
                          aria-label="아침 브리핑 시각"
                          value={draft.proactiveBriefingTime ?? '09:00'}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, proactiveBriefingTime: e.target.value }))
                          }
                          className={`${INPUT_CLS} tabular`}
                        />
                      )}
                      <OpenWebUISwitch
                        checked={Boolean(draft.proactiveDailyBriefing)}
                        label="매일 아침 데일리 브리핑"
                        onChange={(v) => setDraft((p) => ({ ...p, proactiveDailyBriefing: v }))}
                      />
                    </div>
                  </SettingRow>
                </Section>

                <Section title="백그라운드 절전 및 게임 감지">
                  <SettingRow
                    label="미사용 시 GPU 메모리 자동 해제"
                    description="일정 시간 대화가 없으면 내장 AI 모델을 VRAM에서 내려 GPU와 전력을 아낍니다."
                  >
                    <div className="flex items-center gap-2">
                      <StyledSelect
                        aria-label="미사용 시 GPU 메모리 자동 해제"
                        className="min-w-[128px]"
                        value={String(draft.idleUnloadMinutes ?? 15)}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, idleUnloadMinutes: Number(e.target.value) }))
                        }
                      >
                        <option value="0">끄기</option>
                        <option value="3">3분</option>
                        <option value="5">5분</option>
                        <option value="10">10분</option>
                        <option value="15">15분 (권장)</option>
                        <option value="30">30분</option>
                      </StyledSelect>
                      <button
                        type="button"
                        onClick={() => {
                          void window.pokat
                            .unloadLocalEngineNow()
                            .then(() => {
                              setUnloadMsg('메모리를 비웠습니다.');
                              window.setTimeout(() => setUnloadMsg(null), 2500);
                            })
                            .catch(() => {});
                        }}
                        className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 whitespace-nowrap"
                      >
                        지금 메모리 비우기
                      </button>
                    </div>
                  </SettingRow>
                  {unloadMsg && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{unloadMsg}</p>
                  )}

                  <SettingRow
                    label="게임 및 전체화면 실행 중 자동 보류"
                    description="전체화면 게임이나 발표 중에는 백그라운드 AI 실행을 미루고 종료 후 한꺼번에 요약합니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.gameModeAutoPause !== false}
                      label="게임 및 전체화면 실행 중 자동 보류"
                      onChange={(v) => setDraft((p) => ({ ...p, gameModeAutoPause: v }))}
                    />
                  </SettingRow>

                  <SettingRow
                    label="PC 시작 및 복귀 시 놓친 항목 요약"
                    description="20분 이상 자리를 비우거나 PC를 다시 켜면 새 메일과 일정 등을 한 번에 정리합니다."
                  >
                    <OpenWebUISwitch
                      checked={draft.catchupBriefingEnabled !== false}
                      label="PC 시작 및 복귀 시 놓친 항목 요약"
                      onChange={(v) => setDraft((p) => ({ ...p, catchupBriefingEnabled: v }))}
                    />
                  </SettingRow>
                </Section>

                <Section title="맞춤 지침 (선택)">
                  <p className="text-[11px] leading-snug text-base-500 dark:text-base-400">
                    Pokat의 말투나 답변 스타일, 선호하는 작업 방식을 자유롭게 적어둘 수 있습니다. 비워두면 기본 동작으로 실행됩니다.
                  </p>
                  <textarea
                    id="persona-textarea"
                    name="persona"
                    rows={4}
                    aria-label="맞춤 지침"
                    placeholder="예: 친근한 반말로 짧게 답해줘 / 파일 작업 결과는 표로 정리해줘"
                    value={draft.persona}
                    onChange={(e) => setDraft((p) => ({ ...p, persona: e.target.value }))}
                    className="w-full p-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs leading-relaxed text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500 resize-y"
                  />
                </Section>
              </>
            )}

            {tab === 'memory' && (
              <>
                <Section title="장기 기억 추가" first>
                  <form
                    className="flex gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const content = newMemContent.trim();
                      if (!content) return;
                      await window.pokat.upsertMemory({
                        category: newMemCategory,
                        content,
                        tags: [],
                      });
                      const next = await window.pokat.getMemories();
                      setMemories(next);
                      setNewMemContent('');
                    }}
                  >
                    <StyledSelect
                      aria-label="기억 분류"
                      className="min-w-[82px]"
                      value={newMemCategory}
                      onChange={(e) => setNewMemCategory(e.target.value as MemoryCategory)}
                    >
                      <option value="preference">선호</option>
                      <option value="fact">환경</option>
                      <option value="skill">학습</option>
                      <option value="correction">교정</option>
                    </StyledSelect>
                    <input
                      name="newMemoryContent"
                      autoComplete="off"
                      placeholder="예: 유튜브는 항상 크롬 브라우저로 열어줘"
                      value={newMemContent}
                      onChange={(e) => setNewMemContent(e.target.value)}
                      className={`${INPUT_CLS} flex-1 min-w-0`}
                    />
                    <button
                      type="submit"
                      disabled={!newMemContent.trim()}
                      className="h-8 px-3 rounded-lg bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                    >
                      저장
                    </button>
                  </form>
                </Section>

                <Section title={`기억된 내용 (${memories.length})`}>
                  {memories.length === 0 ? (
                    <div className="py-3 text-xs text-base-400">
                      저장된 기억이 없습니다. 대화 중 &ldquo;앞으로 ~해줘&rdquo;라고 알려주면 Pokat이 스스로 기록합니다.
                    </div>
                  ) : (
                    <div className="divide-y divide-base-100 dark:divide-base-850 border-t border-b border-base-100 dark:border-base-850">
                      {memories.map((m) => (
                        <div key={m.id} className="flex items-start justify-between gap-3 py-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-base-100 dark:bg-base-850 text-[10px] font-medium text-base-600 dark:text-base-300">
                                {MEMORY_CATEGORY_LABEL[m.category] ?? m.category}
                              </span>
                              <span className="text-[10px] text-base-400 tabular">
                                참조 {m.hits}회
                              </span>
                            </div>
                            <p className="text-xs text-base-800 dark:text-base-200 break-words">
                              {m.content}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label="기억 삭제"
                            onClick={async () => {
                              await window.pokat.deleteMemory(m.id);
                              setMemories(await window.pokat.getMemories());
                            }}
                            className="size-7 shrink-0 rounded-lg flex items-center justify-center text-base-400 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </Section>

                {matchesInstalled(installedModels, 'pebble-trained') && (
                  <Section title="커스텀 학습 모델">
                    <SettingRow
                      label="학습된 모델 (pebble-trained)"
                      description="로컬에 등록된 커스텀 파인튜닝 모델을 모델 목록에서 바로 사용할 수 있습니다."
                    >
                      <span className="inline-flex items-center gap-1.5 text-xs text-base-600 dark:text-base-400">
                        <span
                          className="size-2 rounded-full bg-emerald-500"
                          aria-hidden="true"
                        />
                        <span>Ollama 등록됨</span>
                      </span>
                    </SettingRow>
                  </Section>
                )}
              </>
            )}
          </div>

          <div className="shrink-0 border-t border-base-100 dark:border-base-850/60 px-6 py-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={restoreThemeAndClose}
              className="px-4 py-1.5 rounded-full text-xs font-medium text-base-600 dark:text-base-400 hover:bg-base-100 dark:hover:bg-base-850 transition-colors"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="px-4 py-1.5 rounded-full bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 text-xs font-medium hover:opacity-90 transition-opacity"
            >
              저장
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
