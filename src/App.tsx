import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  normalizeModelId,
  type AgentStatusPayload,
  type ApprovalMode,
  type ApprovalRequest,
  type ChatMessage,
  type ChatThread,
  type ClipboardHistoryItem,
  type DotActivityItem,
  type HardwareProfile,
  type LocalEngineStatus,
  type OllamaProgressEvent,
  type OllamaStatus,
  type PokatRoutine,
  type PokatSettings,
  type ProviderId,
  type ReasoningEffort,
  type ThemeMode,
  type ToolResult,
  type UpdateCheckResult,
  type UpdateProgressEvent,
} from '../shared/types';
import { runAgentTurn } from './agent/runner';
import { ChatArea } from './components/ChatArea';
import { CommandPalette } from './components/CommandPalette';
import { DotActivityModal, type DotActivityTab } from './components/DotActivityModal';
import { FirstRunSetup } from './components/FirstRunSetup';
import { InspectorDrawer } from './components/InspectorDrawer';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';

declare global {
  interface Window {
    __pokatSmokePreviewChat?: () => void;
    __pokatSmokePreviewHome?: () => void;
    __pokatSmokePreviewSettings?: (
      tab?: 'general' | 'local' | 'connections' | 'assistant' | 'remote' | 'memory',
    ) => void;
    __pokatSmokeCloseSettings?: () => void;
    __pokatSmokePreviewOnboarding?: (open: boolean) => void;
    __pokatSmokePreviewActivity?: (tab?: DotActivityTab) => void;
    __pokatSmokeSetDotPaused?: (paused: boolean) => void;
    __pokatSmokePreviewPalette?: (open: boolean) => void;
    __pokatSmokePreviewInspector?: (tab?: 'screen' | 'system' | 'terminal' | 'files') => void;
    __pokatSmokePreviewChatSearch?: (open: boolean) => void;
    __pokatSmokeSetTheme?: (theme: ThemeMode) => void;
  }
}

const MAIN_THREAD_ID = 'pokat_main';

function createMainThread(seedMessages: ChatMessage[] = []): ChatThread {
  const now = Date.now();
  return {
    id: MAIN_THREAD_ID,
    title: 'Pokat',
    createdAt: now,
    updatedAt: now,
    messages: seedMessages,
    enableTerminal: true,
    enableComputerUse: true,
    enableWebSearch: true,
    autoApproveSession: false,
  };
}

function sanitizeMessagesOnLoad(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => {
    const next: ChatMessage = { ...m };
    if (next.status === 'streaming') {
      next.status = next.content?.trim() ? 'done' : 'stopped';
    }
    if (next.toolResults && next.toolResults.some((tr) => tr.running)) {
      next.toolResults = next.toolResults.map((tr) =>
        tr.running
          ? {
              ...tr,
              running: false,
              ok: false,
              summary: tr.summary.endsWith('중…') ? '중단됨' : tr.summary,
            }
          : tr,
      );
    }
    return next;
  });
}

function stripMarkdownForSummary(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[#>*\-\s|]+/gm, ' ')
    .replace(/[|*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 130);
}

function classifyTurnActivity(tools: ToolResult[]): {
  kind: DotActivityItem['kind'];
  title: string;
} {
  const names = new Set(tools.map((t) => t.name));
  if (names.has('create_schedule')) {
    return { kind: 'reminder', title: '포켓이 예약을 추가함' };
  }
  if (names.has('toggle_schedule') || names.has('delete_schedule')) {
    return { kind: 'schedule', title: '포켓이 예약을 변경함' };
  }
  if (names.has('save_memory')) {
    return { kind: 'turn', title: '장기 기억 저장됨' };
  }
  if (names.has('get_pc_history')) {
    return { kind: 'turn', title: 'PC 활동 기록 분석' };
  }
  if (
    names.has('run_terminal') ||
    names.has('write_file') ||
    names.has('read_file') ||
    names.has('list_files') ||
    names.has('search_files')
  ) {
    return { kind: 'turn', title: 'PC 파일 및 터미널 작업' };
  }
  if (
    names.has('open_app') ||
    names.has('play_youtube') ||
    names.has('browser_search') ||
    names.has('batch_actions') ||
    names.has('system_control') ||
    names.has('close_window') ||
    names.has('focus_window') ||
    Array.from(names).some((n) => n.startsWith('mouse_') || n.startsWith('keyboard_'))
  ) {
    return { kind: 'turn', title: 'PC 앱 및 화면 제어' };
  }
  if (names.has('web_search') || names.has('web_fetch')) {
    return { kind: 'turn', title: '웹 정보 확인 완료' };
  }
  return { kind: 'turn', title: '포켓 작업 완료' };
}

function unifyMainThread(loaded: ChatThread[]): ChatThread {
  const existingMain = loaded.find((t) => t.id === MAIN_THREAD_ID);
  if (existingMain) {
    return {
      ...existingMain,
      messages: sanitizeMessagesOnLoad(existingMain.messages ?? []),
      enableTerminal: existingMain.enableTerminal ?? true,
      enableComputerUse: existingMain.enableComputerUse ?? true,
      enableWebSearch: existingMain.enableWebSearch !== false,
    };
  }
  const latestNonEmpty = [...loaded]
    .filter((t) => t.messages.length > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (latestNonEmpty) {
    return {
      ...createMainThread(sanitizeMessagesOnLoad(latestNonEmpty.messages)),
      createdAt: latestNonEmpty.createdAt,
      updatedAt: latestNonEmpty.updatedAt,
      enableTerminal: latestNonEmpty.enableTerminal ?? true,
      enableComputerUse: latestNonEmpty.enableComputerUse ?? true,
      enableWebSearch: latestNonEmpty.enableWebSearch !== false,
      autoApproveSession: Boolean(latestNonEmpty.autoApproveSession),
    };
  }
  return createMainThread();
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<PokatSettings>(DEFAULT_SETTINGS);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [localEngineStatus, setLocalEngineStatus] = useState<LocalEngineStatus | null>(null);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [ollamaProgress, setOllamaProgress] = useState<OllamaProgressEvent | null>(null);

  const [threads, setThreads] = useState<ChatThread[]>([createMainThread()]);
  const [routines, setRoutines] = useState<PokatRoutine[]>([]);
  const [activity, setActivity] = useState<DotActivityItem[]>([]);
  const [clipboardItems, setClipboardItems] = useState<ClipboardHistoryItem[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'terminal' | 'screen' | 'system' | 'files'>('screen');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'general' | 'local' | 'connections' | 'assistant' | 'remote' | 'memory'
  >('general');
  const [bootReady, setBootReady] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingReopen, setOnboardingReopen] = useState(false);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [activityInitialTab, setActivityInitialTab] = useState<DotActivityTab>('activity');
  const [isMaximized, setIsMaximized] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const [status, setStatus] = useState<AgentStatusPayload>({ state: 'idle', text: '대기 중' });
  const [pendingApproval, setPendingApproval] = useState<ApprovalRequest | null>(null);
  const approvalResolverRef = useRef<((d: 'approve' | 'approve_session' | 'deny') => void) | null>(
    null,
  );
  const abortRef = useRef(false);
  const pendingTriggersRef = useRef<
    Array<{
      prompt: string;
      enableTerminal: boolean;
      enableComputerUse: boolean;
      source: 'schedule' | 'proactive';
      sourceLabel: string;
      routineId?: string;
    }>
  >([]);

  const [terminalLog, setTerminalLog] = useState('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [actionLogs, setActionLogs] = useState<
    Array<{ time: number; action: string; detail: string }>
  >([]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  const mainThread = threads.find((t) => t.id === MAIN_THREAD_ID) ?? threads[0] ?? createMainThread();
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
          storageDir:
            storageDir ??
            settingsRef.current.localStorageDir ??
            settingsRef.current.ollamaStorageDir,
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
      settingsRef.current = next;
      const saved = await window.pokat.saveSettings(next);
      settingsRef.current = saved;
      setSettings(saved);
      if (saved.provider === 'ollama') {
        void refreshOllama(saved.providers.ollama.baseUrl);
      } else if (saved.provider === 'local') {
        void refreshLocalEngine();
      }
    },
    [refreshLocalEngine, refreshOllama],
  );

  const patchSettings = useCallback(
    async (patch: Partial<PokatSettings>) => {
      const merged: PokatSettings = { ...settingsRef.current, ...patch };
      await updateSettings(merged);
    },
    [updateSettings],
  );

  const handleSendInMain = useCallback(
    async (
      text: string,
      attachScreen: { base64: string; mimeType: string } | null,
      overrides?: {
        enableTerminal?: boolean;
        enableComputerUse?: boolean;
        source?: 'user' | 'schedule' | 'proactive';
        sourceLabel?: string;
        routineId?: string;
      },
    ) => {
      const current =
        threadsRef.current.find((t) => t.id === MAIN_THREAD_ID) ??
        threadsRef.current[0] ??
        createMainThread();
      const useTerminal = overrides?.enableTerminal ?? current.enableTerminal;
      const useComputerUse = overrides?.enableComputerUse ?? current.enableComputerUse;
      const useWebSearch = current.enableWebSearch !== false;
      const turnStartedAt = Date.now();

      const userMsg: ChatMessage = {
        id: `usr_${turnStartedAt}`,
        role: 'user',
        content: text,
        createdAt: turnStartedAt,
        source: overrides?.source ?? 'user',
        sourceLabel: overrides?.sourceLabel,
        imageBase64: attachScreen?.base64,
        imageMimeType: attachScreen?.mimeType,
      };

      const baseMessages = [...current.messages, userMsg];
      const nextThread: ChatThread = {
        ...current,
        id: MAIN_THREAD_ID,
        title: 'Pokat',
        messages: baseMessages,
        updatedAt: turnStartedAt,
      };
      persistThreads([nextThread], true);

      abortRef.current = false;

      try {
        const result = await runAgentTurn({
          threadId: MAIN_THREAD_ID,
          initialMessages: baseMessages,
          settings: settingsRef.current,
          enableTerminal: useTerminal,
          enableComputerUse: useComputerUse,
          enableWebSearch: useWebSearch,
          autoApproveSession: Boolean(current.autoApproveSession),
          callbacks: {
            onMessagesChange: (msgs) => {
              const latest = threadsRef.current[0] ?? nextThread;
              persistThreads([{ ...latest, id: MAIN_THREAD_ID, messages: msgs, updatedAt: Date.now() }], false);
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
          const latest = threadsRef.current[0] ?? nextThread;
          persistThreads([{ ...latest, id: MAIN_THREAD_ID, autoApproveSession: true }], true);
        } else {
          persistThreads(threadsRef.current, true);
        }

        const lastAsst = [...result.messages]
          .reverse()
          .find((m) => m.role === 'assistant' && (m.content || m.errorText));
        const ok = Boolean(lastAsst && !lastAsst.errorText && lastAsst.status !== 'error');
        const summary = stripMarkdownForSummary(
          lastAsst?.content || lastAsst?.errorText || '작업을 마쳤습니다.',
        ) || '작업을 마쳤습니다.';

        // Record scheduled / briefing results into activity feed and routine summary
        if (overrides?.source === 'schedule' || overrides?.source === 'proactive') {
          const kind = overrides.source === 'proactive' ? 'briefing' : 'schedule';
          const title = overrides.sourceLabel || (kind === 'briefing' ? '아침 데일리 브리핑' : '예약 실행');
          const nextAct = await window.pokat
            .appendActivity({
              kind,
              title,
              summary,
              status: ok ? 'ok' : 'error',
              read: false,
              routineId: overrides.routineId,
            })
            .catch(() => null);
          if (nextAct) setActivity(nextAct);

          if (overrides.routineId) {
            const curRoutines = await window.pokat.getRoutines().catch(() => []);
            const target = curRoutines.find((r) => r.id === overrides.routineId);
            if (target) {
              await window.pokat
                .upsertRoutine({
                  ...target,
                  lastStatus: ok ? 'ok' : 'error',
                  lastSummary: summary.slice(0, 72),
                })
                .catch(() => {});
            }
          }
        } else {
          // Auto-populate activity feed for regular user turns that executed real tools
          const turnTools = result.messages
            .slice(baseMessages.length)
            .flatMap((m) => (m.role === 'tool' && m.toolResults ? m.toolResults : []));
          if (turnTools.length > 0) {
            const meta = classifyTurnActivity(turnTools);
            const nextAct = await window.pokat
              .appendActivity({
                kind: meta.kind,
                title: meta.title,
                summary,
                status: ok ? 'ok' : 'error',
                read: true,
              })
              .catch(() => null);
            if (nextAct) setActivity(nextAct);
          }
        }

        // Smart desktop notification policy (background / always / never)
        const mode = settingsRef.current.notificationMode ?? 'background';
        const isProactive = overrides?.source === 'schedule' || overrides?.source === 'proactive';
        const elapsedMs = Date.now() - turnStartedAt;
        if (mode !== 'never' && (isProactive || elapsedMs >= 4000)) {
          const focused = await window.pokat.windowIsFocused().catch(() => true);
          if (mode === 'always' || !focused) {
            const toastTitle = overrides?.sourceLabel
              ? `Pokat (${overrides.sourceLabel})`
              : ok
                ? 'Pokat 작업 완료'
                : 'Pokat 작업 오류';
            void window.pokat.sendNotification({ title: toastTitle, message: summary }).catch(() => {});
          }
        }
      } finally {
        persistThreads(threadsRef.current, true);
        if (!abortRef.current && !settingsRef.current.dotPaused && pendingTriggersRef.current.length > 0) {
          const nextTrig = pendingTriggersRef.current.shift();
          if (nextTrig) {
            window.setTimeout(() => {
              if (!isAgentBusyRef.current && !settingsRef.current.dotPaused) {
                void handleSendInMain(nextTrig.prompt, null, {
                  enableTerminal: nextTrig.enableTerminal,
                  enableComputerUse: nextTrig.enableComputerUse,
                  source: nextTrig.source,
                  sourceLabel: nextTrig.sourceLabel,
                  routineId: nextTrig.routineId,
                });
              }
            }, 250);
          }
        }
      }
    },
    [persistThreads],
  );

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const [loadedSettings, loadedThreads, loadedRoutines, loadedActivity, loadedClips, isMax, hw, smoke] =
        await Promise.all([
          window.pokat.getSettings(),
          window.pokat.getThreads(),
          window.pokat.getRoutines(),
          window.pokat.getActivity().catch(() => []),
          window.pokat.getClipboardHistory().catch(() => []),
          window.pokat.windowIsMaximized(),
          window.pokat.getHardwareProfile(),
          window.pokat.isSmokeMode(),
        ]);
      if (!mounted) return;
      let effectiveSettings = loadedSettings;
      if (
        (loadedSettings.provider === 'local' || loadedSettings.provider === 'ollama') &&
        normalizeModelId(loadedSettings.providers[loadedSettings.provider].model) === 'pebble-ultra'
      ) {
        const prov = loadedSettings.provider;
        effectiveSettings = {
          ...loadedSettings,
          providers: {
            ...loadedSettings.providers,
            [prov]: {
              ...loadedSettings.providers[prov],
              model: 'pebble-pro',
            },
          },
        };
        if (!smoke) {
          void window.pokat.saveSettings(effectiveSettings).catch(() => {});
        }
      }
      document.documentElement.setAttribute('data-theme', effectiveSettings.theme);
      document.documentElement.classList.toggle('dark', effectiveSettings.theme === 'dark');
      setSettings(effectiveSettings);
      setHardware(hw);
      setRoutines(loadedRoutines);
      setActivity(Array.isArray(loadedActivity) ? loadedActivity : []);
      setClipboardItems(Array.isArray(loadedClips) ? loadedClips : []);
      setIsMaximized(isMax);

      const unified = unifyMainThread(loadedThreads);
      threadsRef.current = [unified];
      setThreads([unified]);

      const [olStatus, lcStatus] = await Promise.all([
        window.pokat.ollamaGetStatus(effectiveSettings.providers.ollama.baseUrl),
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
              if (
                loadedSettings.onboardingCompleted &&
                res.downloadUrl &&
                !isAgentBusyRef.current
              ) {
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

      if (!smoke && !loadedSettings.onboardingCompleted) {
        setOnboardingReopen(false);
        setOnboardingOpen(true);
      } else if (
        !smoke &&
        loadedSettings.provider === 'local' &&
        loadedSettings.autoBootstrapOllama
      ) {
        const curModel = loadedSettings.providers.local?.model || hw.recommendedModel;
        const alreadyHas = Boolean(
          lcStatus?.installedModels.some((m) => m.toLowerCase() === curModel.toLowerCase()),
        );
        if (!alreadyHas) {
          void startLocalBootstrap(
            curModel,
            loadedSettings.localStorageDir ||
              loadedSettings.ollamaStorageDir ||
              hw.recommendedStorageDir,
          );
        }
      } else if (
        !smoke &&
        loadedSettings.provider === 'ollama' &&
        loadedSettings.autoBootstrapOllama
      ) {
        const curModel = loadedSettings.providers.ollama.model || hw.recommendedModel;
        const alreadyHas =
          olStatus.running &&
          olStatus.installedModels.some((m) => {
            const ml = m.toLowerCase();
            const tl = curModel.toLowerCase();
            return ml === tl || ml === `${tl}:latest` || ml.replace(/:latest$/, '') === tl;
          });
        if (!alreadyHas) {
          void startBootstrap(
            curModel,
            loadedSettings.ollamaStorageDir || hw.recommendedStorageDir,
            loadedSettings.providers.ollama.baseUrl,
          );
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
      const demo = createMainThread([
        {
          id: 'sm_u0',
          role: 'user',
          content: '다운로드 폴더에서 오래된 sha256 임시 파일 확인해줘',
          createdAt: now - 12 * 60_000,
        },
        {
          id: 'sm_asst_t0',
          role: 'assistant',
          thinking:
            '사용자가 다운로드 폴더에서 원본 파일 없이 남아 있는 sha256 임시 파일 목록을 확인해 달라고 요청했습니다. 안전한 조회를 위해 삭제 없이 먼저 PowerShell로 경로와 크기를 집계해 비교표로 정리하겠습니다.',
          thinkingMs: 1800,
          content: '',
          createdAt: now - 12 * 60_000 + 800,
          toolCalls: [
            {
              id: 't_long',
              name: 'run_terminal',
              args: { command: 'Get-ChildItem' },
            },
          ],
          status: 'done',
        },
        {
          id: 'sm_tool_t0',
          role: 'tool',
          content: '',
          createdAt: now - 12 * 60_000 + 1800,
          toolResults: [
            {
              callId: 't_long',
              name: 'run_terminal',
              ok: true,
              command:
                "Get-ChildItem -Path C:\\Users\\aeyey\\Downloads -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'sha256-*' -and $_.Length -gt 1048576 } | Select-Object Name, @{Name='SizeMB';Expression={[math]::Round($_.Length/1MB,1)}}, LastWriteTime | Sort-Object SizeMB -Descending | Format-Table -AutoSize",
              summary: '종료 코드 0 (68\u00A0ms)',
              stdout:
                'sha256-9a3f11c40be8.tmp  142.4 MB\nsha256-0c772e89d112.tmp   88.0 MB\nsha256-4f218c10aa9e.tmp   31.2 MB\n',
              exitCode: 0,
            },
          ],
        },
        {
          id: 'sm_a0',
          role: 'assistant',
          content: '확인 완료했습니다. 총 **3개(261.6 MB)**의 임시 파일이 남아 있습니다.',
          createdAt: now - 12 * 60_000 + 3500,
          status: 'done',
        },
        {
          id: 'sm_u1',
          role: 'user',
          content: '모델별 차이랑 정리 스크립트 알려줘',
          createdAt: now - 45_000,
        },
        {
          id: 'sm_a1',
          role: 'assistant',
          content: `현재 PC(RTX 5070, 12 GB VRAM) 기준 권장 구성 비교입니다.

| 모델 | 권장 용량 | 속도 | 특징 |
| --- | --- | --- | --- |
| Pebble 1.0 Mini | 0.7 GB | 120 tok/s | 저사양 공통 초경량 |
| Pebble 1.0 Lite | 1.8 GB | 82 tok/s | 노트북 균형형 |
| Pebble 1.0 Pro | 3.2 GB | 54 tok/s | 기본 올라운더 추천 |

\`\`\`powershell
Get-ChildItem "$HOME\\Downloads" -Filter "sha256-*" | Remove-Item -WhatIf
\`\`\`

삭제 전에 \`-WhatIf\`로 대상을 먼저 확인하면 안전합니다.`,
          createdAt: now - 35_000,
          status: 'done',
        },
      ]);
      threadsRef.current = [demo];
      setThreads([demo]);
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
      const empty = createMainThread();
      threadsRef.current = [empty];
      setThreads([empty]);
      setInspectorOpen(false);
    };

    window.__pokatSmokePreviewOnboarding = (open: boolean) => {
      if (open) {
        setSettingsOpen(false);
        setOnboardingReopen(false);
      }
      setOnboardingOpen(open);
    };

    window.__pokatSmokePreviewActivity = (tab) => {
      setSettingsOpen(false);
      const now = Date.now();
      setActivity((prev) =>
        prev.length > 0
          ? prev
          : [
              {
                id: 'sm_act_1',
                kind: 'turn',
                title: 'PC 파일 및 터미널 작업',
                summary: '다운로드 폴더 임시 파일 3개(261.6 MB)를 안전하게 조회하고 목록을 정리했습니다.',
                createdAt: now - 2 * 60_000,
                read: true,
                status: 'ok',
              },
              {
                id: 'sm_act_2',
                kind: 'reminder',
                title: '포켓이 예약을 추가함',
                summary: '30분 뒤 스트레칭 알림을 등록했습니다.',
                createdAt: now - 14 * 60_000,
                read: false,
                status: 'ok',
              },
              {
                id: 'sm_act_3',
                kind: 'briefing',
                title: '아침 데일리 브리핑',
                summary: '서울 맑음 2도, 주요 IT 뉴스 3건 및 C 드라이브 여유 공간 점검 완료.',
                createdAt: now - 2 * 3_600_000,
                read: true,
                status: 'ok',
              },
            ],
      );
      setActivityInitialTab(tab ?? 'activity');
      setRoutinesOpen(true);
    };

    window.__pokatSmokeSetDotPaused = (paused: boolean) => {
      setSettings((prev) => ({ ...prev, dotPaused: paused }));
    };

    window.__pokatSmokePreviewPalette = (open: boolean) => {
      setSettingsOpen(false);
      setRoutinesOpen(false);
      setPaletteOpen(open);
    };

    window.__pokatSmokePreviewInspector = (tab) => {
      setSettingsOpen(false);
      setRoutinesOpen(false);
      setPaletteOpen(false);
      setInspectorTab(tab ?? 'system');
      setInspectorOpen(true);
    };

    window.__pokatSmokePreviewChatSearch = (open: boolean) => {
      setChatSearchOpen(open);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (e.ctrlKey && e.altKey && key === 'u') {
        e.preventDefault();
        setPaletteOpen(false);
        setActivityInitialTab('activity');
        setRoutinesOpen((v) => !v);
      } else if (e.ctrlKey && !e.altKey && !e.shiftKey && key === 'k') {
        e.preventDefault();
        setSettingsOpen(false);
        setRoutinesOpen(false);
        setPaletteOpen((v) => !v);
      } else if (e.ctrlKey && !e.altKey && !e.shiftKey && key === 'f') {
        const curMsgs = threadsRef.current[0]?.messages ?? [];
        const hasModal = Boolean(document.querySelector('[role="dialog"]'));
        if (curMsgs.length > 0 && !hasModal) {
          e.preventDefault();
          setChatSearchOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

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
      if (settingsRef.current.dotPaused) return;
      const item = {
        prompt: rt.prompt,
        enableTerminal: rt.enableTerminal ?? true,
        enableComputerUse: rt.enableComputerUse ?? false,
        source: 'schedule' as const,
        sourceLabel: rt.name,
        routineId: rt.id,
      };
      if (isAgentBusyRef.current) {
        const exists = pendingTriggersRef.current.some((q) =>
          q.routineId ? q.routineId === item.routineId : q.sourceLabel === item.sourceLabel,
        );
        if (!exists && pendingTriggersRef.current.length < 5) {
          pendingTriggersRef.current.push(item);
        }
        return;
      }
      void handleSendInMain(item.prompt, null, {
        enableTerminal: item.enableTerminal,
        enableComputerUse: item.enableComputerUse,
        source: item.source,
        sourceLabel: item.sourceLabel,
        routineId: item.routineId,
      });
    });
    const uRoutinesUpdated = window.pokat.onRoutinesUpdated((next) => {
      if (Array.isArray(next)) setRoutines(next);
    });
    const uActivityUpdated = window.pokat.onActivityUpdated((items) => {
      if (Array.isArray(items)) setActivity(items);
    });
    const uClipboardUpdated = window.pokat.onClipboardUpdated((items) => {
      if (Array.isArray(items)) setClipboardItems(items);
    });
    const uProactive = window.pokat.onProactiveEvent((ev) => {
      if (settingsRef.current.dotPaused) return;
      if (ev.kind === 'health') {
        const current =
          threadsRef.current.find((t) => t.id === MAIN_THREAD_ID) ??
          threadsRef.current[0] ??
          createMainThread();
        const cardMsg: ChatMessage = {
          id: `pro_${Date.now()}`,
          role: 'assistant',
          content: `**${ev.title}**\n\n${ev.message}`,
          createdAt: ev.createdAt || Date.now(),
          source: 'proactive',
          sourceLabel: ev.title,
          status: 'done',
        };
        persistThreads(
          [{ ...current, id: MAIN_THREAD_ID, messages: [...current.messages, cardMsg], updatedAt: Date.now() }],
          true,
        );
      } else if (ev.kind === 'briefing') {
        const item = {
          prompt: ev.prompt || '오늘 날짜의 주요 뉴스, 날씨, 내 PC 상태를 간단히 정리해줘.',
          enableTerminal: true,
          enableComputerUse: false,
          source: 'proactive' as const,
          sourceLabel: ev.title,
        };
        if (isAgentBusyRef.current) {
          const exists = pendingTriggersRef.current.some((q) => q.sourceLabel === item.sourceLabel);
          if (!exists && pendingTriggersRef.current.length < 5) {
            pendingTriggersRef.current.push(item);
          }
          return;
        }
        void handleSendInMain(item.prompt, null, {
          enableTerminal: item.enableTerminal,
          enableComputerUse: item.enableComputerUse,
          source: item.source,
          sourceLabel: item.sourceLabel,
        });
      }
    });
    const uDotPause = window.pokat.onDotPauseToggled((paused) => {
      setSettings((prev) => ({ ...prev, dotPaused: paused }));
    });
    const uOpenAct = window.pokat.onOpenActivityRequested(() => {
      setSettingsOpen(false);
      setActivityInitialTab('activity');
      setRoutinesOpen(true);
    });

    return () => {
      mounted = false;
      window.removeEventListener('keydown', onKeyDown);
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
      delete window.__pokatSmokePreviewActivity;
      delete window.__pokatSmokeSetDotPaused;
      delete window.__pokatSmokePreviewPalette;
      delete window.__pokatSmokePreviewInspector;
      delete window.__pokatSmokePreviewChatSearch;
      delete window.__pokatSmokeSetTheme;
      uProgress();
      uUpdate();
      uTerm();
      uStop();
      uMax();
      uLog();
      uRoutine();
      uRoutinesUpdated();
      uActivityUpdated();
      uClipboardUpdated();
      uProactive();
      uDotPause();
      uOpenAct();
    };
  }, [handleSendInMain, persistThreads, refreshLocalEngine, refreshOllama, startBootstrap, startLocalBootstrap]);

  const handleClearTimeline = () => {
    if (isAgentBusy) {
      abortRef.current = true;
      void window.pokat.emergencyStop();
    }
    setChatSearchOpen(false);
    const cleared = createMainThread();
    persistThreads([cleared], true);
    setStatus({ state: 'idle', text: '대기 중' });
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
      <main className="flex-1 min-w-0 h-full flex flex-col bg-base-0 dark:bg-base-900 relative overflow-hidden">
        <TopBar
          settings={settings}
          inspectorOpen={inspectorOpen}
          isMaximized={isMaximized}
          isAgentBusy={isAgentBusy}
          hasMessages={mainThread.messages.length > 0}
          unreadActivityCount={activity.reduce((acc, item) => acc + (item.read ? 0 : 1), 0)}
          dotPaused={Boolean(settings.dotPaused)}
          availableUpdate={
            !updateDismissed && updateInfo?.updateAvailable ? updateInfo.latestVersion : null
          }
          onOpenRoutines={() => {
            setActivityInitialTab('activity');
            setRoutinesOpen(true);
          }}
          onPickWorkspace={async () => {
            const picked = await window.pokat.pickFolder();
            if (picked) void patchSettings({ workspaceDir: picked });
          }}
          onClearTimeline={handleClearTimeline}
          onOpenUpdate={() => {
            setSettingsInitialTab('general');
            setSettingsOpen(true);
          }}
          onOpenCommandPalette={() => {
            setSettingsOpen(false);
            setRoutinesOpen(false);
            setPaletteOpen(true);
          }}
          onToggleInspector={() => setInspectorOpen((v) => !v)}
          onToggleTheme={() =>
            void patchSettings({
              theme: settingsRef.current.theme === 'light' ? 'dark' : 'light',
            })
          }
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <div className="flex-1 min-h-0 flex">
          <ChatArea
            messages={mainThread.messages}
            status={status}
            settings={settings}
            hardware={hardware}
            localEngineStatus={localEngineStatus}
            ollamaStatus={ollamaStatus}
            ollamaProgress={ollamaProgress}
            pendingApproval={pendingApproval}
            enableTerminal={mainThread.enableTerminal}
            enableComputerUse={mainThread.enableComputerUse}
            enableWebSearch={mainThread.enableWebSearch !== false}
            dotPaused={Boolean(settings.dotPaused)}
            activeScheduleCount={routines.filter((r) => r.enabled).length}
            unreadActivityCount={activity.reduce((acc, item) => acc + (item.read ? 0 : 1), 0)}
            chatSearchOpen={chatSearchOpen}
            onCloseChatSearch={() => setChatSearchOpen(false)}
            onOpenCommandPalette={() => {
              setSettingsOpen(false);
              setRoutinesOpen(false);
              setPaletteOpen(true);
            }}
            onToggleDotPaused={(paused) =>
              void patchSettings({ dotPaused: paused })
            }
            onOpenDotActivity={(tab) => {
              setActivityInitialTab(tab ?? 'activity');
              setRoutinesOpen(true);
            }}
            onToggleTerminal={() => {
              persistThreads([
                { ...mainThread, enableTerminal: !mainThread.enableTerminal },
              ]);
            }}
            onToggleComputerUse={() => {
              persistThreads([
                { ...mainThread, enableComputerUse: !mainThread.enableComputerUse },
              ]);
            }}
            onToggleWebSearch={() => {
              persistThreads([
                { ...mainThread, enableWebSearch: mainThread.enableWebSearch === false },
              ]);
            }}
            onSelectProvider={(pid: ProviderId) =>
              void patchSettings({ provider: pid })
            }
            onSelectLocalModel={(model: string) => {
              if (normalizeModelId(model) === 'pebble-ultra') return;
              void patchSettings({
                provider: 'local',
                providers: {
                  ...settingsRef.current.providers,
                  local: { ...settingsRef.current.providers.local, model },
                },
              });
            }}
            onStartLocalBootstrap={(m) => {
              if (m && normalizeModelId(m) === 'pebble-ultra') return;
              void startLocalBootstrap(m);
            }}
            onSelectOllamaModel={(model: string) => {
              if (normalizeModelId(model) === 'pebble-ultra') return;
              void patchSettings({
                provider: 'ollama',
                providers: {
                  ...settingsRef.current.providers,
                  ollama: { ...settingsRef.current.providers.ollama, model },
                },
              });
            }}
            onSelectReasoningEffort={(effort: ReasoningEffort) =>
              void patchSettings({ reasoningEffort: effort })
            }
            onSelectApprovalMode={(mode: ApprovalMode) =>
              void patchSettings({ approvalMode: mode })
            }
            onRegenerateLast={() => {
              if (isAgentBusy) return;
              let lastUserIdx = -1;
              for (let i = mainThread.messages.length - 1; i >= 0; i--) {
                if (mainThread.messages[i].role === 'user') {
                  lastUserIdx = i;
                  break;
                }
              }
              if (lastUserIdx < 0) return;
              const lastUser = mainThread.messages[lastUserIdx];
              const trimmed: ChatThread = {
                ...mainThread,
                messages: mainThread.messages.slice(0, lastUserIdx),
              };
              persistThreads([trimmed], true);
              const attach = lastUser.imageBase64
                ? { base64: lastUser.imageBase64, mimeType: lastUser.imageMimeType ?? 'image/jpeg' }
                : null;
              void handleSendInMain(lastUser.content, attach);
            }}
            onStartBootstrap={(m) => void startBootstrap(m)}
            onCancelBootstrap={() => {
              void window.pokat.localEngineCancelBootstrap();
              void window.pokat.ollamaCancelBootstrap();
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenInspector={() => setInspectorOpen(true)}
            onSend={(text, attach) => {
              void handleSendInMain(text, attach ?? null);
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
              clipboardItems={clipboardItems}
              actionLogs={actionLogs}
              onAskPrompt={(prompt) => {
                if (!isAgentBusyRef.current) void handleSendInMain(prompt, null);
              }}
              onClearClipboard={() => {
                void window.pokat.clearClipboardHistory().then(() => setClipboardItems([])).catch(() => {});
              }}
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
        <DotActivityModal
          initialTab={activityInitialTab}
          dotPaused={Boolean(settings.dotPaused)}
          computerHistoryEnabled={settings.computerHistoryEnabled !== false}
          activity={activity}
          routines={routines}
          onToggleDotPaused={(paused) =>
            void patchSettings({ dotPaused: paused })
          }
          onToggleComputerHistory={(enabled) =>
            void patchSettings({ computerHistoryEnabled: enabled })
          }
          onMarkAllRead={() => {
            void window.pokat
              .markAllActivityRead()
              .then((next) => setActivity(next))
              .catch(() => {});
          }}
          onClearActivity={() => {
            void window.pokat
              .clearActivity()
              .then(() => setActivity([]))
              .catch(() => {});
          }}
          onSaveRoutines={(next) => {
            setRoutines(next);
            void window.pokat.saveRoutines(next);
          }}
          onRunRoutineNow={(rt) => {
            if (isAgentBusyRef.current) return;
            void handleSendInMain(rt.prompt, null, {
              enableTerminal: rt.enableTerminal ?? true,
              enableComputerUse: rt.enableComputerUse ?? false,
              source: 'schedule',
              sourceLabel: rt.name,
              routineId: rt.id,
            });
          }}
          onAskSummary={(prompt) => {
            if (isAgentBusyRef.current) return;
            void handleSendInMain(prompt, null);
          }}
          onClose={() => setRoutinesOpen(false)}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          settings={settings}
          routines={routines}
          localModels={localEngineStatus?.installedModels ?? ['pebble-pro']}
          clipboardItems={clipboardItems}
          dotPaused={Boolean(settings.dotPaused)}
          inspectorOpen={inspectorOpen}
          hasMessages={mainThread.messages.length > 0}
          onClose={() => setPaletteOpen(false)}
          onSendPrompt={(prompt) => {
            if (!isAgentBusyRef.current) void handleSendInMain(prompt, null);
          }}
          onCaptureAndFocus={() => {
            void window.pokat
              .captureScreen({
                hidePokat: settings.hideMainOnCapture,
                restoreAfter: true,
                drawGrid: settings.sendCoordGrid,
              })
              .then((cap) => {
                if (!isAgentBusyRef.current) {
                  void handleSendInMain('현재 화면을 보고 필요한 내용을 설명하거나 도와줘.', {
                    base64: cap.imageBase64,
                    mimeType: cap.mimeType,
                  });
                }
              })
              .catch(() => {});
          }}
          onOpenActivity={(tab) => {
            setActivityInitialTab(tab ?? 'activity');
            setRoutinesOpen(true);
          }}
          onTogglePause={(paused) =>
            void patchSettings({ dotPaused: paused })
          }
          onToggleInspector={() => setInspectorOpen((v) => !v)}
          onToggleTheme={() =>
            void patchSettings({
              theme: settingsRef.current.theme === 'light' ? 'dark' : 'light',
            })
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onPickWorkspace={() => {
            void window.pokat.pickFolder().then((picked) => {
              if (picked) void patchSettings({ workspaceDir: picked });
            });
          }}
          onClearTimeline={handleClearTimeline}
          onOpenChatSearch={() => setChatSearchOpen(true)}
          onSelectModel={(model) => {
            if (normalizeModelId(model) === 'pebble-ultra') return;
            void patchSettings({
              provider: 'local',
              providers: {
                ...settingsRef.current.providers,
                local: { ...settingsRef.current.providers.local, model },
              },
            });
          }}
          onSelectEffort={(effort) =>
            void patchSettings({ reasoningEffort: effort })
          }
          onRunRoutine={(rt) => {
            if (isAgentBusyRef.current) return;
            void handleSendInMain(rt.prompt, null, {
              enableTerminal: rt.enableTerminal ?? true,
              enableComputerUse: rt.enableComputerUse ?? false,
              source: 'schedule',
              sourceLabel: rt.name,
              routineId: rt.id,
            });
          }}
        />
      )}
    </div>
  );
};
