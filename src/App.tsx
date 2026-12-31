import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  type AgentStatusPayload,
  type ApprovalMode,
  type ApprovalRequest,
  type ChatMessage,
  type ChatThread,
  type HardwareProfile,
  type LocalEngineStatus,
  type OllamaProgressEvent,
  type OllamaStatus,
  type PokatRoutine,
  type PokatSettings,
  type ProviderId,
  type ReasoningEffort,
  type ThemeMode,
  type UpdateCheckResult,
  type UpdateProgressEvent,
} from '../shared/types';
import { runAgentTurn } from './agent/runner';
import { ChatArea } from './components/ChatArea';
import { FirstRunSetup } from './components/FirstRunSetup';
import { InspectorDrawer } from './components/InspectorDrawer';
import { RoutinesModal } from './components/RoutinesModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';

declare global {
  interface Window {
    __pokatSmokePreviewChat?: () => void;
    __pokatSmokePreviewHome?: () => void;
    __pokatSmokePreviewSettings?: (tab?: 'general' | 'local' | 'connections' | 'assistant' | 'remote' | 'memory') => void;
    __pokatSmokeCloseSettings?: () => void;
    __pokatSmokePreviewOnboarding?: (open: boolean) => void;
    __pokatSmokeSetTheme?: (theme: ThemeMode) => void;
  }
}

function createEmptyThread(): ChatThread {
  return {
    id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: '새 채팅',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    enableTerminal: true,
    enableComputerUse: true,
    enableWebSearch: true,
    autoApproveSession: false,
  };
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<PokatSettings>(DEFAULT_SETTINGS);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [localEngineStatus, setLocalEngineStatus] = useState<LocalEngineStatus | null>(null);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [ollamaProgress, setOllamaProgress] = useState<OllamaProgressEvent | null>(null);

  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [routines, setRoutines] = useState<PokatRoutine[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'terminal' | 'screen' | 'files'>('screen');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'local' | 'connections' | 'assistant' | 'remote' | 'memory'>('general');
  const [bootReady, setBootReady] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingReopen, setOnboardingReopen] = useState(false);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const [status, setStatus] = useState<AgentStatusPayload>({ state: 'idle', text: '대기 중' });
  const [pendingApproval, setPendingApproval] = useState<ApprovalRequest | null>(null);
  const approvalResolverRef = useRef<((d: 'approve' | 'approve_session' | 'deny') => void) | null>(null);
  const abortRef = useRef(false);

  const [terminalLog, setTerminalLog] = useState('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [actionLogs, setActionLogs] = useState<Array<{ time: number; action: string; detail: string }>>([]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const isAgentBusy =
    status.state === 'loading_model' ||
    status.state === 'thinking' ||
    status.state === 'working' ||
    status.state === 'approval';
  const isAgentBusyRef = useRef(false);
  isAgentBusyRef.current = isAgentBusy;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
  }, [settings.theme]);

  // Ctrl+B toggles sidebar rail cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const refreshLocalEngine = useCallback(async () => {
    try {
      const st = await window.pokat.localEngineGetStatus();
      setLocalEngineStatus(st);
    } catch {
      // ignore
    }
  }, []);

  const refreshOllama = useCallback(async (baseUrl?: string) => {
    try {
      const st = await window.pokat.ollamaGetStatus(baseUrl);
      setOllamaStatus(st);
    } catch {
      // ignore
    }
  }, []);

  const startLocalBootstrap = useCallback(
    async (targetModel?: string, storageDir?: string) => {
      try {
        const st = await window.pokat.localEngineBootstrap({
          targetModel: targetModel ?? settingsRef.current.providers.local?.model,
          storageDir: storageDir ?? settingsRef.current.localStorageDir ?? settingsRef.current.ollamaStorageDir,
        });
        setLocalEngineStatus(st);
        const refreshedSettings = await window.pokat.getSettings();
        setSettings(refreshedSettings);
      } catch {
        void refreshLocalEngine();
      }
    },
    [refreshLocalEngine],
  );

  const startBootstrap = useCallback(
    async (targetModel?: string, storageDir?: string, baseUrl?: string) => {
      try {
        const st = await window.pokat.ollamaBootstrap({
          targetModel: targetModel ?? settingsRef.current.providers.ollama.model,
          storageDir: storageDir ?? settingsRef.current.ollamaStorageDir,
          baseUrl: baseUrl ?? settingsRef.current.providers.ollama.baseUrl,
        });
        setOllamaStatus(st);
        const refreshedSettings = await window.pokat.getSettings();
        setSettings(refreshedSettings);
      } catch {
        void refreshOllama(baseUrl);
      }
    },
    [refreshOllama],
  );

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const [loadedSettings, loadedThreads, loadedRoutines, isMax, hw, smoke] =
        await Promise.all([
          window.pokat.getSettings(),
          window.pokat.getThreads(),
          window.pokat.getRoutines(),
          window.pokat.windowIsMaximized(),
          window.pokat.getHardwareProfile(),
          window.pokat.isSmokeMode(),
        ]);
      if (!mounted) return;
      document.documentElement.setAttribute('data-theme', loadedSettings.theme);
      document.documentElement.classList.toggle('dark', loadedSettings.theme === 'dark');
      setSettings(loadedSettings);
      setHardware(hw);
      setRoutines(loadedRoutines);
      setIsMaximized(isMax);

      if (loadedThreads.length > 0) {
        const nonEmpty = loadedThreads.filter((t) => t.messages.length > 0);
        const firstEmpty = loadedThreads.find((t) => t.messages.length === 0) ?? createEmptyThread();
        const deduped = [firstEmpty, ...nonEmpty];
        setThreads(deduped);
        setActiveThreadId(firstEmpty.id);
      } else {
        const first = createEmptyThread();
        setThreads([first]);
        setActiveThreadId(first.id);
      }

      const [olStatus, lcStatus] = await Promise.all([
        window.pokat.ollamaGetStatus(loadedSettings.providers.ollama.baseUrl),
        window.pokat.localEngineGetStatus().catch(() => null),
      ]);
      if (!mounted) return;
      setOllamaStatus(olStatus);
      setLocalEngineStatus(lcStatus);

      // Silent auto-update check and zero-click install after startup
      if (!smoke && loadedSettings.autoCheckUpdates !== false) {
        window.setTimeout(() => {
          if (!mounted) return;
          void window.pokat
            .updateCheck()
            .then((res) => {
              if (!mounted || !res?.updateAvailable) return;
              setUpdateInfo(res);
              if (loadedSettings.onboardingCompleted && res.downloadUrl && !isAgentBusyRef.current) {
                void window.pokat
                  .updateDownloadAndInstall({
                    downloadUrl: res.downloadUrl,
                    assetName: res.assetName,
                    sha256: res.sha256 ?? null,
                  })
                  .catch(() => {});
              }
            })
            .catch(() => {});
        }, 2500);
      }

      // Open standalone full-window first-run setup before mounting main chat shell (zero flash)
      if (!smoke && !loadedSettings.onboardingCompleted) {
        setOnboardingReopen(false);
        setOnboardingOpen(true);
      } else if (!smoke && loadedSettings.provider === 'local' && loadedSettings.autoBootstrapOllama) {
        const curModel = loadedSettings.providers.local?.model || hw.recommendedModel;
        const alreadyHas = Boolean(
          lcStatus?.installedModels.some((m) => m.toLowerCase() === curModel.toLowerCase()),
        );
        if (!alreadyHas) {
          void startLocalBootstrap(
            curModel,
            loadedSettings.localStorageDir || loadedSettings.ollamaStorageDir || hw.recommendedStorageDir,
          );
        }
      } else if (!smoke && loadedSettings.provider === 'ollama' && loadedSettings.autoBootstrapOllama) {
        const curModel = loadedSettings.providers.ollama.model || hw.recommendedModel;
        const alreadyHas =
          olStatus.running &&
          olStatus.installedModels.some((m) => {
            const ml = m.toLowerCase();
            const tl = curModel.toLowerCase();
            return ml === tl || ml === `${tl}:latest` || ml.replace(/:latest$/, '') === tl;
          });
        if (!alreadyHas) {
          void startBootstrap(curModel, loadedSettings.ollamaStorageDir || hw.recommendedStorageDir, loadedSettings.providers.ollama.baseUrl);
        }
      }
      setBootReady(true);
      window.pokat.smokeSignalReady('main');
    })();

    // Ephemeral smoke preview hooks (never persisted to disk)
    window.__pokatSmokeSetTheme = (t: ThemeMode) => {
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.classList.toggle('dark', t === 'dark');
    };

    window.__pokatSmokePreviewChat = () => {
      const now = Date.now();
      const demo: ChatThread = {
        id: 'smoke_preview',
        title: '내 PC 로컬 AI 환경 구성 및 터미널 제어',
        createdAt: now,
        updatedAt: now,
        enableTerminal: true,
        enableComputerUse: true,
        messages: [
          {
            id: 'sm_u0',
            role: 'user',
            content: '안녕 내 PC 그래픽카드 확인하고 메모장 열어줘',
            createdAt: now - 45_000,
          },
          {
            id: 'sm_asst_pre',
            role: 'assistant',
            content: '',
            thinking: 'nvidia-smi로 GPU 모델과 VRAM을 확인한 뒤 메모장을 실행하겠습니다.',
            thinkingMs: 4000,
            createdAt: now - 42_000,
            status: 'done',
          },
          {
            id: 'sm_t1',
            role: 'tool',
            content: '',
            createdAt: now - 40_000,
            toolResults: [
              {
                callId: 'c1',
                name: 'run_terminal',
                ok: true,
                command: 'nvidia-smi --query-gpu=name,memory.total --format=csv,noheader',
                summary: '종료 코드 0 (42\u00A0ms)',
                stdout: 'NVIDIA GeForce RTX 5070, 12227 MiB\n',
                exitCode: 0,
              },
              {
                callId: 'c2',
                name: 'open_app',
                ok: true,
                summary: 'notepad.exe 실행했습니다',
              },
            ],
          },
          {
            id: 'sm_a1',
            role: 'assistant',
            content:
              '현재 PC의 **RTX 5070 (12\u00A0GB VRAM)** 사양을 감지해 로컬 비전 모델 `qwen3-vl:8b`을 연결하고 메모장을 실행했습니다.\n\n```powershell\nollama run qwen3-vl:8b\n```',
            createdAt: now - 35_000,
            status: 'done',
          },
          {
            id: 'sm_u1',
            role: 'user',
            content: 'HDD에 깔아도 괜찮을까?',
            createdAt: now - 15_000,
          },
          {
            id: 'sm_a2',
            role: 'assistant',
            thinking: 'GPU VRAM 추론 특성과 첫 로딩 차이를 간단히 정리해 안내합니다.',
            thinkingMs: 2000,
            content:
              'GPU VRAM에서 추론하므로 답변 생성 속도는 HDD와 SSD가 동일합니다. 첫 모델 로딩 시간만 차이가 나며 Pokat이 모델을 30분간 메모리에 유지해 쾌적하게 동작합니다.',
            createdAt: now - 10_000,
            status: 'done',
          },
        ],
      };
      setThreads([demo]);
      setActiveThreadId(demo.id);
      setInspectorOpen(false);
    };

    window.__pokatSmokePreviewSettings = (tab) => {
      setOnboardingOpen(false);
      setSettingsInitialTab(tab ?? 'general');
      setSettingsOpen(true);
    };

    window.__pokatSmokeCloseSettings = () => {
      setSettingsOpen(false);
    };

    window.__pokatSmokePreviewHome = () => {
      const empty = createEmptyThread();
      setThreads([empty]);
      setActiveThreadId(empty.id);
      setInspectorOpen(false);
    };

    window.__pokatSmokePreviewOnboarding = (open: boolean) => {
      if (open) {
        setSettingsOpen(false);
        setOnboardingReopen(false);
      }
      setOnboardingOpen(open);
    };

    const uProgress = window.pokat.onOllamaProgress((ev) => {
      setOllamaProgress(ev);
      if (ev.phase === 'ready' || ev.phase === 'cancelled' || ev.phase === 'error') {
        if (ev.engine === 'local') {
          void refreshLocalEngine();
        } else {
          void refreshOllama();
        }
        void window.pokat.getSettings().then(setSettings);
      }
    });
    const uUpdate = window.pokat.onUpdateProgress((ev) => {
      setUpdateProgress(ev);
    });
    const uTerm = window.pokat.onTerminalChunk((ev) => {
      setTerminalLog((prev) => `${prev}${ev.chunk}`.slice(-60_000));
    });
    const uStop = window.pokat.onEmergencyStop(() => {
      abortRef.current = true;
      setActiveRunId(null);
      if (approvalResolverRef.current) {
        approvalResolverRef.current('deny');
        approvalResolverRef.current = null;
        setPendingApproval(null);
      }
      setStatus({ state: 'idle', text: '긴급 정지됨' });
    });
    const uMax = window.pokat.onMainWindowMaximized((m) => setIsMaximized(m));
    const uLog = window.pokat.onActionLog((entry) => {
      setActionLogs((prev) => [...prev.slice(-80), entry]);
    });
    const uRoutine = window.pokat.onRoutineTrigger((rt) => {
      if (isAgentBusyRef.current) return;
      const nt = createEmptyThread();
      nt.title = `[예약] ${rt.name}`;
      nt.routineId = rt.id;
      nt.enableTerminal = rt.enableTerminal ?? true;
      nt.enableComputerUse = rt.enableComputerUse ?? false;
      setThreads((prev) => [nt, ...prev]);
      setActiveThreadId(nt.id);
      void handleSendInThread(nt, rt.prompt, null);
    });

    return () => {
      mounted = false;
      if (saveThreadsTimerRef.current !== null) {
        window.clearTimeout(saveThreadsTimerRef.current);
        saveThreadsTimerRef.current = null;
        void window.pokat.saveThreads(threadsRef.current);
      }
      delete window.__pokatSmokePreviewChat;
      delete window.__pokatSmokePreviewHome;
      delete window.__pokatSmokePreviewSettings;
      delete window.__pokatSmokeCloseSettings;
      delete window.__pokatSmokePreviewOnboarding;
      delete window.__pokatSmokeSetTheme;
      uProgress();
      uUpdate();
      uTerm();
      uStop();
      uMax();
      uLog();
      uRoutine();
    };
  }, [refreshLocalEngine, refreshOllama, startBootstrap, startLocalBootstrap]);

  const saveThreadsTimerRef = useRef<number | null>(null);

  const persistThreads = useCallback((next: ChatThread[], immediate = true) => {
    threadsRef.current = next;
    setThreads(next);
    if (immediate) {
      if (saveThreadsTimerRef.current !== null) {
        window.clearTimeout(saveThreadsTimerRef.current);
        saveThreadsTimerRef.current = null;
      }
      void window.pokat.saveThreads(next);
      return;
    }
    if (saveThreadsTimerRef.current === null) {
      saveThreadsTimerRef.current = window.setTimeout(() => {
        saveThreadsTimerRef.current = null;
        void window.pokat.saveThreads(threadsRef.current);
      }, 1200);
    }
  }, []);

  const updateSettings = useCallback(
    async (next: PokatSettings) => {
      const saved = await window.pokat.saveSettings(next);
      setSettings(saved);
      if (saved.provider === 'ollama') {
        void refreshOllama(saved.providers.ollama.baseUrl);
      } else if (saved.provider === 'local') {
        void refreshLocalEngine();
      }
    },
    [refreshLocalEngine, refreshOllama],
  );

  const handleSendInThread = async (
    targetThread: ChatThread,
    text: string,
    attachScreen: { base64: string; mimeType: string } | null,
  ) => {
    const userMsg: ChatMessage = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: Date.now(),
      imageBase64: attachScreen?.base64,
      imageMimeType: attachScreen?.mimeType,
    };

    const nextTitle =
      targetThread.messages.length === 0 ? text.replace(/\s+/g, ' ').slice(0, 32) : targetThread.title;
    const baseMessages = [...targetThread.messages, userMsg];

    const updatedInit = threadsRef.current.some((t) => t.id === targetThread.id)
      ? threadsRef.current.map((t) =>
          t.id === targetThread.id
            ? { ...t, title: nextTitle, messages: baseMessages, updatedAt: Date.now() }
            : t,
        )
      : [{ ...targetThread, title: nextTitle, messages: baseMessages, updatedAt: Date.now() }, ...threadsRef.current];
    persistThreads(updatedInit);

    abortRef.current = false;

    try {
      const result = await runAgentTurn({
        threadId: targetThread.id,
        initialMessages: baseMessages,
        settings: settingsRef.current,
        enableTerminal: targetThread.enableTerminal,
        enableComputerUse: targetThread.enableComputerUse,
        enableWebSearch: targetThread.enableWebSearch !== false,
        autoApproveSession: Boolean(targetThread.autoApproveSession),
        callbacks: {
          onMessagesChange: (msgs) => {
            const nextList = threadsRef.current.map((t) =>
              t.id === targetThread.id ? { ...t, messages: msgs, updatedAt: Date.now() } : t,
            );
            persistThreads(nextList, false);
          },
          onStatusChange: (st) => {
            setStatus(st);
          },
          requestApproval: (req) =>
            new Promise<'approve' | 'approve_session' | 'deny'>((resolve) => {
              approvalResolverRef.current = resolve;
              setPendingApproval(req);
              void window.pokat.windowShowMain();
            }),
          shouldAbort: () => abortRef.current,
        },
      });

      if (result.autoApproveSession) {
        persistThreads(
          threadsRef.current.map((t) =>
            t.id === targetThread.id ? { ...t, autoApproveSession: true } : t,
          ),
          true,
        );
      } else {
        persistThreads(threadsRef.current, true);
      }
    } finally {
      persistThreads(threadsRef.current, true);
    }
  };

  const handleNewChat = () => {
    const existingEmpty = threads.find((t) => t.messages.length === 0);
    if (existingEmpty) {
      setActiveThreadId(existingEmpty.id);
      return;
    }
    const nt = createEmptyThread();
    persistThreads([nt, ...threads]);
    setActiveThreadId(nt.id);
  };

  const handleDeleteThread = (id: string) => {
    const remaining = threads.filter((t) => t.id !== id);
    if (remaining.length === 0) {
      const nt = createEmptyThread();
      persistThreads([nt]);
      setActiveThreadId(nt.id);
    } else {
      persistThreads(remaining);
      if (activeThreadId === id) setActiveThreadId(remaining[0].id);
    }
  };

  const handleRenameThread = (id: string, title: string) => {
    persistThreads(threads.map((t) => (t.id === id ? { ...t, title } : t)));
  };

  const handleRunManualCommand = async (command: string) => {
    const runId = `manual_${Date.now()}`;
    setActiveRunId(runId);
    setTerminalLog((prev) => `${prev}\nPS ${settings.workspaceDir}> ${command}\n`);
    try {
      await window.pokat.terminalRun({ runId, command, cwd: settings.workspaceDir });
    } finally {
      setActiveRunId(null);
    }
  };

  if (!bootReady) {
    return <div className="w-full h-full bg-base-0 dark:bg-base-900" />;
  }

  if (onboardingOpen) {
    return (
      <FirstRunSetup
        settings={settings}
        hardware={hardware}
        localEngineStatus={localEngineStatus}
        ollamaStatus={ollamaStatus}
        ollamaProgress={ollamaProgress}
        isMaximized={isMaximized}
        isReopen={onboardingReopen}
        onThemeChange={(nextTheme) => {
          document.documentElement.setAttribute('data-theme', nextTheme);
          document.documentElement.classList.toggle('dark', nextTheme === 'dark');
          setSettings((prev) => ({ ...prev, theme: nextTheme }));
        }}
        onComplete={({
          provider,
          providers,
          storageDir,
          workspaceDir,
          approvalMode,
          launchAtLogin,
          theme,
          startBootstrap: shouldStart,
          keepWizardOpen,
        }) => {
          const next: PokatSettings = {
            ...settings,
            provider,
            providers,
            onboardingCompleted: true,
            localStorageDir:
              provider === 'local'
                ? storageDir || settings.localStorageDir || settings.ollamaStorageDir
                : settings.localStorageDir || storageDir || settings.ollamaStorageDir,
            ollamaStorageDir:
              provider === 'ollama'
                ? storageDir || settings.ollamaStorageDir
                : settings.ollamaStorageDir || storageDir,
            workspaceDir: workspaceDir || settings.workspaceDir,
            approvalMode,
            launchAtLogin,
            theme,
          };
          void updateSettings(next);
          if (shouldStart && provider === 'local') {
            void startLocalBootstrap(
              providers.local.model,
              storageDir || settings.localStorageDir || settings.ollamaStorageDir,
            );
          } else if (shouldStart && provider === 'ollama') {
            void startBootstrap(
              providers.ollama.model,
              storageDir || settings.ollamaStorageDir,
              providers.ollama.baseUrl,
            );
          }
          if (!keepWizardOpen) {
            setOnboardingOpen(false);
            setOnboardingReopen(false);
          }
        }}
        onStartBootstrap={(engine, model, storageDir) => {
          if (engine === 'local') {
            void startLocalBootstrap(model, storageDir);
          } else {
            void startBootstrap(model, storageDir, settings.providers.ollama.baseUrl);
          }
        }}
        onCancelBootstrap={() => {
          void window.pokat.localEngineCancelBootstrap();
          void window.pokat.ollamaCancelBootstrap();
        }}
        onFinishAfterBootstrap={() => {
          setOnboardingOpen(false);
          setOnboardingReopen(false);
        }}
        onSkip={() => {
          void updateSettings({ ...settings, onboardingCompleted: true });
          setOnboardingOpen(false);
          setOnboardingReopen(false);
        }}
      />
    );
  }

  return (
    <div
      className={`flex w-full h-full overflow-hidden bg-base-0 dark:bg-base-900 text-base-900 dark:text-base-100 ${
        isMaximized ? '' : 'border border-base-200/70 dark:border-base-850'
      }`}
    >
      <div
        inert={!sidebarOpen}
        className={`w-[256px] shrink-0 h-full transition-[margin-left,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          sidebarOpen ? 'ml-0 opacity-100' : '-ml-[256px] opacity-0 pointer-events-none'
        }`}
      >
        <Sidebar
          threads={threads}
          activeThreadId={activeThreadId}
          settings={settings}
          runningThreadId={isAgentBusy ? status.threadId ?? null : null}
          onNewChat={handleNewChat}
          onSelectThread={setActiveThreadId}
          onDeleteThread={handleDeleteThread}
          onRenameThread={handleRenameThread}
          onOpenRoutines={() => setRoutinesOpen(true)}
          onPickWorkspace={async () => {
            const picked = await window.pokat.pickFolder();
            if (picked) void updateSettings({ ...settings, workspaceDir: picked });
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          availableUpdate={
            !updateDismissed && updateInfo?.updateAvailable ? updateInfo.latestVersion : null
          }
          onOpenUpdate={() => {
            setSettingsInitialTab('general');
            setSettingsOpen(true);
          }}
          onDismissUpdate={() => setUpdateDismissed(true)}
          onToggleTheme={() =>
            void updateSettings({
              ...settings,
              theme: settings.theme === 'light' ? 'dark' : 'light',
            })
          }
          onCollapse={() => setSidebarOpen(false)}
        />
      </div>

      <main className="flex-1 min-w-0 h-full flex flex-col bg-base-0 dark:bg-base-900 relative overflow-hidden">
        <TopBar
          settings={settings}
          localEngineStatus={localEngineStatus}
          ollamaStatus={ollamaStatus}
          sidebarOpen={sidebarOpen}
          inspectorOpen={inspectorOpen}
          isMaximized={isMaximized}
          isHomeView={(activeThread?.messages.length ?? 0) === 0}
          onExpandSidebar={() => setSidebarOpen(true)}
          onToggleInspector={() => setInspectorOpen((v) => !v)}
          onSelectLocalModel={(model: string) =>
            void updateSettings({
              ...settings,
              provider: 'local',
              providers: {
                ...settings.providers,
                local: { ...settings.providers.local, model },
              },
            })
          }
          onStartLocalBootstrap={(m) => void startLocalBootstrap(m)}
          onSelectOllamaModel={(model: string) =>
            void updateSettings({
              ...settings,
              provider: 'ollama',
              providers: {
                ...settings.providers,
                ollama: { ...settings.providers.ollama, model },
              },
            })
          }
          onSelectProvider={(pid: ProviderId) => void updateSettings({ ...settings, provider: pid })}
          onStartBootstrap={(m) => void startBootstrap(m)}
          onOpenSettings={() => {
            setSettingsInitialTab('local');
            setSettingsOpen(true);
          }}
        />

        <div className="flex-1 min-h-0 flex">
          <ChatArea
            messages={activeThread?.messages ?? []}
            status={status}
            settings={settings}
            hardware={hardware}
            localEngineStatus={localEngineStatus}
            ollamaStatus={ollamaStatus}
            ollamaProgress={ollamaProgress}
            pendingApproval={pendingApproval}
            enableTerminal={activeThread?.enableTerminal ?? true}
            enableComputerUse={activeThread?.enableComputerUse ?? true}
            enableWebSearch={activeThread?.enableWebSearch !== false}
            onToggleTerminal={() => {
              if (!activeThread) return;
              persistThreads(
                threads.map((t) =>
                  t.id === activeThread.id ? { ...t, enableTerminal: !t.enableTerminal } : t,
                ),
              );
            }}
            onToggleComputerUse={() => {
              if (!activeThread) return;
              persistThreads(
                threads.map((t) =>
                  t.id === activeThread.id ? { ...t, enableComputerUse: !t.enableComputerUse } : t,
                ),
              );
            }}
            onToggleWebSearch={() => {
              if (!activeThread) return;
              persistThreads(
                threads.map((t) =>
                  t.id === activeThread.id
                    ? { ...t, enableWebSearch: t.enableWebSearch === false }
                    : t,
                ),
              );
            }}
            onSelectProvider={(pid: ProviderId) => void updateSettings({ ...settings, provider: pid })}
            onSelectLocalModel={(model: string) =>
              void updateSettings({
                ...settings,
                provider: 'local',
                providers: {
                  ...settings.providers,
                  local: { ...settings.providers.local, model },
                },
              })
            }
            onStartLocalBootstrap={(m) => void startLocalBootstrap(m)}
            onSelectOllamaModel={(model: string) =>
              void updateSettings({
                ...settings,
                provider: 'ollama',
                providers: {
                  ...settings.providers,
                  ollama: { ...settings.providers.ollama, model },
                },
              })
            }
            onSelectReasoningEffort={(effort: ReasoningEffort) =>
              void updateSettings({ ...settings, reasoningEffort: effort })
            }
            onSelectApprovalMode={(mode: ApprovalMode) =>
              void updateSettings({ ...settings, approvalMode: mode })
            }
            onRegenerateLast={() => {
              if (!activeThread || isAgentBusy) return;
              let lastUserIdx = -1;
              for (let i = activeThread.messages.length - 1; i >= 0; i--) {
                if (activeThread.messages[i].role === 'user') {
                  lastUserIdx = i;
                  break;
                }
              }
              if (lastUserIdx < 0) return;
              const lastUser = activeThread.messages[lastUserIdx];
              const trimmedThread: ChatThread = {
                ...activeThread,
                messages: activeThread.messages.slice(0, lastUserIdx),
              };
              persistThreads(
                threadsRef.current.map((t) => (t.id === activeThread.id ? trimmedThread : t)),
              );
              const attach = lastUser.imageBase64
                ? { base64: lastUser.imageBase64, mimeType: lastUser.imageMimeType ?? 'image/jpeg' }
                : null;
              void handleSendInThread(trimmedThread, lastUser.content, attach);
            }}
            onStartBootstrap={(m) => void startBootstrap(m)}
            onCancelBootstrap={() => {
              void window.pokat.localEngineCancelBootstrap();
              void window.pokat.ollamaCancelBootstrap();
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onSend={(text, attach) => {
              const target = activeThread ?? createEmptyThread();
              if (!activeThread) setActiveThreadId(target.id);
              void handleSendInThread(target, text, attach ?? null);
            }}
            onStop={() => void window.pokat.emergencyStop()}
            onApprovalDecision={(decision) => {
              const resolve = approvalResolverRef.current;
              approvalResolverRef.current = null;
              setPendingApproval(null);
              resolve?.(decision);
            }}
          />

          <div
            inert={!inspectorOpen}
            className={`w-[300px] shrink-0 h-full transition-[margin-right,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              inspectorOpen ? 'mr-0 opacity-100' : '-mr-[300px] opacity-0 pointer-events-none'
            }`}
          >
            <InspectorDrawer
              open={inspectorOpen}
              initialTab={inspectorTab}
              workspaceDir={settings.workspaceDir}
              terminalLog={terminalLog}
              activeRunId={activeRunId}
              isAgentBusy={isAgentBusy}
              actionLogs={actionLogs}
              onRunCommand={(cmd) => void handleRunManualCommand(cmd)}
              onKillTerminal={() => {
                if (activeRunId) void window.pokat.terminalKill(activeRunId);
              }}
              onEmergencyStop={() => void window.pokat.emergencyStop()}
              onClose={() => setInspectorOpen(false)}
            />
          </div>
        </div>
      </main>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          hardware={hardware}
          localEngineStatus={localEngineStatus}
          ollamaStatus={ollamaStatus}
          ollamaProgress={ollamaProgress}
          initialTab={settingsInitialTab}
          onSave={(next) => void updateSettings(next)}
          onStartLocalBootstrap={(m, dir) => void startLocalBootstrap(m, dir)}
          onCancelLocalBootstrap={() => void window.pokat.localEngineCancelBootstrap()}
          onDeleteLocalModel={async (m) => {
            await window.pokat.localEngineDeleteModel(m);
            await refreshLocalEngine();
          }}
          onImportLocalGguf={async (dir) => {
            const slug = await window.pokat.localEngineImportGguf(dir);
            await refreshLocalEngine();
            return slug;
          }}
          onRefreshLocalEngine={refreshLocalEngine}
          onStartBootstrap={(m, dir, url) => void startBootstrap(m, dir, url)}
          onCancelBootstrap={() => void window.pokat.ollamaCancelBootstrap()}
          onDeleteOllamaModel={async (m) => {
            await window.pokat.ollamaDeleteModel(settings.providers.ollama.baseUrl, m);
            await refreshOllama(settings.providers.ollama.baseUrl);
          }}
          onRefreshOllama={refreshOllama}
          updateInfo={updateInfo}
          updateProgress={updateProgress}
          onCheckUpdates={async (feedUrl?: string) => {
            const res = await window.pokat.updateCheck(feedUrl);
            setUpdateInfo(res);
            if (res.updateAvailable) setUpdateDismissed(false);
            return res;
          }}
          onInstallUpdate={async (info: UpdateCheckResult) => {
            await window.pokat.updateDownloadAndInstall({
              downloadUrl: info.downloadUrl,
              assetName: info.assetName,
              sha256: info.sha256 ?? null,
            });
          }}
          onCancelUpdate={() => void window.pokat.updateCancel()}
          onOpenOnboarding={() => {
            setOnboardingReopen(true);
            setOnboardingOpen(true);
          }}
          onClose={() => {
            setSettingsInitialTab('general');
            setSettingsOpen(false);
          }}
        />
      )}

      {!settingsOpen &&
        updateProgress &&
        (updateProgress.phase === 'downloading' ||
          updateProgress.phase === 'verifying' ||
          updateProgress.phase === 'installing') && (
          <div
            aria-live="polite"
            className="fixed bottom-4 right-4 z-50 w-[280px] rounded-2xl border border-base-200 dark:border-base-700 bg-base-0/95 dark:bg-base-900/95 backdrop-blur-md shadow-lg px-3.5 py-2.5 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-base-800 dark:text-base-100 truncate">
                {updateProgress.message}
              </span>
              <span className="flex items-center gap-2 shrink-0 text-base-500 tabular">
                <span>{Math.round(updateProgress.percent)}%</span>
                {updateProgress.phase === 'downloading' && (
                  <button
                    type="button"
                    onClick={() => void window.pokat.updateCancel()}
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
                    '--progress': Math.max(0.03, Math.min(1, updateProgress.percent / 100)),
                  } as React.CSSProperties
                }
              />
            </div>
          </div>
        )}

      {routinesOpen && (
        <RoutinesModal
          routines={routines}
          onSave={(next) => {
            setRoutines(next);
            void window.pokat.saveRoutines(next);
          }}
          onRunNow={(rt) => {
            if (isAgentBusyRef.current) return;
            const nt = createEmptyThread();
            nt.title = `[예약] ${rt.name}`;
            nt.enableTerminal = rt.enableTerminal ?? true;
            nt.enableComputerUse = rt.enableComputerUse ?? false;
            setThreads((prev) => [nt, ...prev]);
            setActiveThreadId(nt.id);
            void handleSendInThread(nt, rt.prompt, null);
          }}
          onClose={() => setRoutinesOpen(false)}
        />
      )}
    </div>
  );
};
