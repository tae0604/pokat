import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AgentStatusPayload,
  AutomationTriggerPayload,
  ClipboardHistoryItem,
  DiscoveredLocalPlugin,
  DotActivityItem,
  HardwareProfile,
  HeartbeatRunResult,
  LLMDeltaEvent,
  LLMStageEvent,
  LocalEngineStatus,
  OAuthBrokerStatus,
  OAuthLoginResult,
  OAuthProviderId,
  OllamaProgressEvent,
  OllamaStatus,
  PcHistoryResult,
  PluginActionResult,
  PluginConnectResult,
  PluginInfo,
  PluginOptionsResult,
  PluginTestResult,
  PokatActionItem,
  PokatAutomationRule,
  PokatBridge,
  PokatCalendarEvent,
  PokatNote,
  PokatRoutine,
  PokatWatcher,
  PowerStatusPayload,
  ProactiveEventPayload,
  RemoteServerStatus,
  SystemTelemetry,
  TerminalChunkEvent,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgressEvent,
} from '../shared/types';

function subscribe<T>(eventName: string, cb: (payload: T) => void): () => void {
  let active = true;
  let unlistenFn: (() => void) | null = null;
  void listen<T>(eventName, (ev) => {
    if (active) cb(ev.payload);
  }).then((fn) => {
    if (active) unlistenFn = fn;
    else fn();
  });
  return () => {
    active = false;
    unlistenFn?.();
  };
}

export function installTauriBridge(): void {
  const api: PokatBridge = {
    windowMinimize: () => invoke('win_minimize'),
    windowMaximizeToggle: () => invoke<boolean>('win_maximize_toggle'),
    windowCloseToTray: () => invoke('win_close_tray'),
    windowQuit: () => invoke('win_quit'),
    windowShowMain: () => invoke('win_show_main'),
    windowIsMaximized: () => invoke<boolean>('win_is_maximized'),
    windowIsFocused: () => invoke<boolean>('win_is_focused'),

    getSettings: () => invoke('get_settings'),
    saveSettings: (settings) => invoke('save_settings', { settings }),
    getThreads: () => invoke('get_threads'),
    saveThreads: (threads) => invoke('save_threads', { threads }),
    getRoutines: () => invoke('get_routines'),
    saveRoutines: (routines) => invoke('save_routines', { routines }),
    upsertRoutine: (routine) => invoke<PokatRoutine[]>('upsert_routine_cmd', { routine }),
    toggleRoutine: (idOrName, enabled) =>
      invoke('toggle_routine_cmd', { idOrName, enabled }),
    deleteRoutine: (idOrName) => invoke('delete_routine_cmd', { idOrName }),
    getActivity: () => invoke<DotActivityItem[]>('get_activity_cmd'),
    getActionItems: () => invoke<PokatActionItem[]>('get_action_items_cmd'),
    upsertActionItem: (item) => invoke<PokatActionItem[]>('upsert_action_item_cmd', { item }),
    toggleActionItem: (idOrTitle, status) =>
      invoke('toggle_action_item_cmd', { idOrTitle, status }),
    deleteActionItem: (idOrTitle) => invoke('delete_action_item_cmd', { idOrTitle }),
    getNotes: () => invoke<PokatNote[]>('get_notes_cmd'),
    upsertNote: (note) => invoke<PokatNote[]>('upsert_note_cmd', { note }),
    deleteNote: (idOrTitle) => invoke('delete_note_cmd', { idOrTitle }),
    getWatchers: () => invoke<PokatWatcher[]>('get_watchers_cmd'),
    upsertWatcher: (watcher) => invoke<PokatWatcher[]>('upsert_watcher_cmd', { watcher }),
    toggleWatcher: (idOrName, enabled) =>
      invoke('toggle_watcher_cmd', { idOrName, enabled }),
    deleteWatcher: (idOrName) => invoke('delete_watcher_cmd', { idOrName }),
    runHeartbeatNow: () => invoke<HeartbeatRunResult>('run_heartbeat_now_cmd'),
    getPlugins: () => invoke<PluginInfo[]>('get_plugins_cmd'),
    savePluginConfig: (args) =>
      invoke<PluginInfo[]>('save_plugin_config_cmd', {
        pluginId: args.pluginId,
        enabled: args.enabled,
        config: args.config,
        secrets: args.secrets ?? null,
        clearSecrets: args.clearSecrets ?? null,
      }),
    testPlugin: (pluginId) => invoke<PluginTestResult>('test_plugin_cmd', { pluginId }),
    executePluginAction: (pluginId, action, params) =>
      invoke<PluginActionResult>('execute_plugin_action_cmd', {
        pluginId,
        action,
        params: params ?? null,
      }),
    syncPluginsNow: (pluginId) =>
      invoke('sync_plugins_now_cmd', { pluginId: pluginId ?? null }),
    discoverLocalPlugins: () => invoke<DiscoveredLocalPlugin[]>('discover_local_plugins_cmd'),
    connectPlugin: (args) =>
      invoke<PluginConnectResult>('connect_plugin_cmd', {
        pluginId: args.pluginId,
        config: args.config,
        secrets: args.secrets ?? null,
        clearSecrets: args.clearSecrets ?? null,
        importGhCli: args.importGhCli ?? false,
      }),
    quickConnectPlugin: (raw) =>
      invoke<PluginConnectResult>('quick_connect_plugin_cmd', { raw }),
    fetchPluginOptions: (pluginId) =>
      invoke<PluginOptionsResult>('fetch_plugin_options_cmd', { pluginId }),
    oauthGetBrokerStatus: () => invoke<OAuthBrokerStatus>('oauth_get_broker_status_cmd'),
    oauthStartLogin: (pluginId, provider) =>
      invoke<OAuthLoginResult>('oauth_start_login_cmd', { pluginId, provider }),
    oauthCancelLogin: () => invoke('oauth_cancel_login_cmd'),
    oauthDisconnectAccount: (pluginId, accountId) =>
      invoke<PluginInfo[]>('oauth_disconnect_account_cmd', { pluginId, accountId }),
    oauthSaveLocalConfig: (args) =>
      invoke('oauth_save_local_config_cmd', {
        brokerUrl: args.brokerUrl ?? null,
        googleClientId: args.googleClientId ?? null,
        googleClientSecret: args.googleClientSecret ?? null,
      }),
    getAutomationRules: () => invoke<PokatAutomationRule[]>('get_automation_rules_cmd'),
    upsertAutomationRule: (rule) =>
      invoke<PokatAutomationRule[]>('upsert_automation_rule_cmd', { rule }),
    toggleAutomationRule: (idOrName, enabled) =>
      invoke('toggle_automation_rule_cmd', { idOrName, enabled }),
    deleteAutomationRule: (idOrName) =>
      invoke('delete_automation_rule_cmd', { idOrName }),
    getCalendarEvents: () => invoke<PokatCalendarEvent[]>('get_calendar_events_cmd'),
    upsertCalendarEvent: (event) =>
      invoke<PokatCalendarEvent[]>('upsert_calendar_event_cmd', { event }),
    deleteCalendarEvent: (idOrTitle) =>
      invoke('delete_calendar_event_cmd', { idOrTitle }),
    getPowerStatus: () => invoke<PowerStatusPayload>('get_power_status_cmd'),
    unloadLocalEngineNow: () => invoke('unload_local_engine_now_cmd'),
    appendActivity: (item) =>
      invoke<DotActivityItem[]>('append_activity_cmd', {
        kind: item.kind,
        title: item.title,
        summary: item.summary,
        status: item.status,
        read: item.read ?? false,
        routineId: item.routineId ?? null,
      }),
    markAllActivityRead: () => invoke<DotActivityItem[]>('mark_all_activity_read_cmd'),
    clearActivity: () => invoke('clear_activity_cmd'),
    getPcHistory: (opts) =>
      invoke<PcHistoryResult>('get_pc_history_cmd', {
        hours: opts?.hours ?? null,
        query: opts?.query ?? null,
      }),
    clearPcHistory: () => invoke('clear_pc_history_cmd'),
    getSystemTelemetry: () => invoke<SystemTelemetry>('get_system_telemetry_cmd'),
    getLiveSystemSpecs: () => invoke<Record<string, unknown>>('get_live_system_specs_cmd'),
    getClipboardHistory: () => invoke<ClipboardHistoryItem[]>('get_clipboard_history_cmd'),
    clearClipboardHistory: () => invoke('clear_clipboard_history_cmd'),
    pickFolder: () => invoke('pick_folder'),

    getHardwareProfile: () => invoke<HardwareProfile>('get_hardware_profile_cmd'),
    ollamaGetStatus: (baseUrl) =>
      invoke<OllamaStatus>('ollama_get_status_cmd', { baseUrl: baseUrl ?? null }),
    ollamaBootstrap: (opts) =>
      invoke<OllamaStatus>('ollama_bootstrap_cmd', {
        targetModel: opts?.targetModel ?? null,
        storageDir: opts?.storageDir ?? null,
        baseUrl: opts?.baseUrl ?? null,
      }),
    ollamaCancelBootstrap: () => invoke('ollama_cancel_bootstrap_cmd'),
    ollamaDeleteModel: (baseUrl, model) =>
      invoke('ollama_delete_model_cmd', { baseUrl, model }),

    localEngineGetStatus: () => invoke<LocalEngineStatus>('local_engine_get_status_cmd'),
    localEngineBootstrap: (opts) =>
      invoke<LocalEngineStatus>('local_engine_bootstrap_cmd', {
        targetModel: opts?.targetModel ?? null,
        storageDir: opts?.storageDir ?? null,
      }),
    localEngineCancelBootstrap: () => invoke('local_engine_cancel_bootstrap_cmd'),
    localEngineStop: () => invoke('local_engine_stop_cmd'),
    localEngineDeleteModel: (model) => invoke('local_engine_delete_model_cmd', { model }),
    localEngineImportGguf: (storageDir) =>
      invoke<string | null>('local_engine_import_gguf_cmd', {
        storageDir: storageDir ?? null,
      }),

    llmChat: (req) => invoke('llm_chat_cmd', { req }),
    llmTest: (provider, config) => invoke('llm_test_cmd', { provider, config }),
    llmListModels: (provider, baseUrl, apiKey) =>
      invoke('llm_list_models_cmd', { provider, baseUrl, apiKey: apiKey ?? null }),

    terminalRun: (args) => invoke('term_run', { args }),
    terminalKill: (runId) => invoke('term_kill', { runId }),
    terminalKillAll: () => invoke('term_kill_all'),
    terminalClassify: (command) => invoke('term_classify', { command }),

    captureScreen: (opts) => invoke('capture_screen_cmd', { opts: opts ?? {} }),
    setComputerControlOverlay: (args) =>
      invoke('set_computer_control_overlay_cmd', {
        active: args.active,
        detail: args.detail ?? null,
      }),
    listWindows: () => invoke('list_windows_cmd'),
    focusWindow: (titleContains) => invoke('focus_window_cmd', { titleContains }),
    closeWindow: (titleContains) => invoke('close_window_cmd', { titleContains }),
    openApp: (target, args) => invoke<string>('open_app_cmd', { target, args: args ?? null }),
    actOnControl: (opts) => invoke('act_on_control', opts),
    inspectUi: (opts) =>
      invoke('inspect_ui_cmd', {
        windowTitle: opts?.windowTitle ?? null,
        filter: opts?.filter ?? null,
        maxItems: opts?.maxItems ?? null,
      }),
    clipboardRead: () => invoke<string>('clipboard_read_cmd'),
    clipboardWrite: (text) => invoke('clipboard_write_cmd', { text }),
    getMemories: () => invoke('get_memories_cmd'),
    saveMemories: (memories) => invoke('save_memories_cmd', { memories }),
    upsertMemory: (args) =>
      invoke('upsert_memory_cmd', {
        category: args.category,
        content: args.content,
        tags: args.tags ?? [],
      }),
    deleteMemory: (idOrQuery) => invoke('delete_memory_cmd', { idOrQuery }),
    webSearch: (args) =>
      invoke('web_search_cmd', { query: args.query, maxResults: args.maxResults ?? null }),
    webFetch: (args) =>
      invoke('web_fetch_cmd', { url: args.url, maxChars: args.maxChars ?? null }),
    youtubeSearch: (args) =>
      invoke('youtube_search_cmd', { query: args.query, maxResults: args.maxResults ?? null }),
    playYouTube: (args) =>
      invoke('play_youtube_cmd', { query: args.query, browser: args.browser ?? null }),
    browserSearch: (args) =>
      invoke('browser_search_cmd', {
        query: args.query,
        site: args.site ?? null,
        browser: args.browser ?? null,
      }),
    systemControl: (action) => invoke<string>('system_control_cmd', { action }),
    sendNotification: (args) =>
      invoke('send_notification_cmd', { title: args.title, message: args.message }),
    getCursorPos: () => invoke('get_cursor_pos_cmd'),
    mouseMove: (args) => invoke('mouse_move_cmd', { x: args.x, y: args.y, mode: args.mode ?? null }),
    mouseClick: (args) =>
      invoke('mouse_click_cmd', {
        x: args.x,
        y: args.y,
        button: args.button ?? 'left',
        doubleClick: Boolean(args.doubleClick),
        mode: args.mode ?? null,
      }),
    mouseDrag: (args) =>
      invoke('mouse_drag_cmd', {
        fromX: args.fromX,
        fromY: args.fromY,
        toX: args.toX,
        toY: args.toY,
        mode: args.mode ?? null,
      }),
    mouseScroll: (args) =>
      invoke('mouse_scroll_cmd', {
        deltaY: args.deltaY,
        x: args.x ?? null,
        y: args.y ?? null,
        mode: args.mode ?? null,
      }),
    keyboardType: (args) =>
      invoke('keyboard_type_cmd', { text: args.text, pressEnter: Boolean(args.pressEnter) }),
    keyboardHotkey: (args) => invoke('keyboard_hotkey_cmd', { keys: args.keys }),
    emergencyStop: () => invoke('emergency_stop_cmd'),
    clearEmergencyStop: () => invoke('clear_emergency_stop_cmd'),

    filesList: (dirPath) => invoke('files_list', { dirPath }),
    filesRead: (args) =>
      invoke('files_read', {
        filePath: args.filePath,
        startLine: args.startLine ?? null,
        endLine: args.endLine ?? null,
      }),
    filesWrite: (args) => invoke('files_write', { filePath: args.filePath, content: args.content }),
    filesSearch: (args) => invoke('files_search', { rootDir: args.rootDir, query: args.query }),

    onTerminalChunk: (cb) => subscribe<TerminalChunkEvent>('pokat:term-chunk', cb),
    onEmergencyStop: (cb) => subscribe<unknown>('pokat:emergency-stop', () => cb()),
    onAgentStatus: (cb) => subscribe<AgentStatusPayload>('pokat:agent-status', cb),
    onRoutineTrigger: (cb) => subscribe<PokatRoutine>('pokat:routine-trigger', cb),
    onRoutinesUpdated: (cb) => subscribe<PokatRoutine[]>('pokat:routines-updated', cb),
    onActivityUpdated: (cb) => subscribe<DotActivityItem[]>('pokat:activity-updated', cb),
    onActionItemsUpdated: (cb) => subscribe<PokatActionItem[]>('pokat:action-items-updated', cb),
    onNotesUpdated: (cb) => subscribe<PokatNote[]>('pokat:notes-updated', cb),
    onWatchersUpdated: (cb) => subscribe<PokatWatcher[]>('pokat:watchers-updated', cb),
    onWatcherTrigger: (cb) =>
      subscribe<{ watcher: PokatWatcher; eventDetail: string }>('pokat:watcher-trigger', cb),
    onPluginsUpdated: (cb) => subscribe<PluginInfo[]>('pokat:plugins-updated', cb),
    onAutomationRulesUpdated: (cb) =>
      subscribe<PokatAutomationRule[]>('pokat:automation-rules-updated', cb),
    onAutomationTrigger: (cb) =>
      subscribe<AutomationTriggerPayload>('pokat:automation-trigger', cb),
    onLocalEngineUnloaded: (cb) =>
      subscribe<{ reason: string; freedAt: number }>('pokat:local-engine-unloaded', cb),
    onClipboardUpdated: (cb) =>
      subscribe<ClipboardHistoryItem[]>('pokat:clipboard-updated', cb),
    onProactiveEvent: (cb) => subscribe<ProactiveEventPayload>('pokat:proactive-event', cb),
    onDotPauseToggled: (cb) => subscribe<boolean>('pokat:dot-pause-toggled', cb),
    onOpenActivityRequested: (cb) => subscribe<unknown>('pokat:open-activity', () => cb()),
    onThemeChange: (cb) => subscribe<ThemeMode>('pokat:theme-change', cb),
    onMainWindowMaximized: (cb: (isMax: boolean) => void) => subscribe<boolean>('pokat:main-maximized', cb),
    onActionLog: (cb) =>
      subscribe<{ time: number; action: string; detail: string }>('pokat:action-log', cb),
    onOllamaProgress: (cb) => subscribe<OllamaProgressEvent>('pokat:ollama-progress', cb),
    onLLMDelta: (cb) => subscribe<LLMDeltaEvent>('pokat:llm-delta', cb),
    onLLMThinking: (cb) => subscribe<LLMDeltaEvent>('pokat:llm-thinking', cb),
    onLLMStage: (cb) => subscribe<LLMStageEvent>('pokat:llm-stage', cb),
    getInitialTheme: () => invoke<ThemeMode>('get_initial_theme'),
    getAppVersion: () => invoke<string>('get_app_version_cmd'),
    updateCheck: (feedUrl) =>
      invoke<UpdateCheckResult>('update_check_cmd', { feedUrl: feedUrl ?? null }),
    updateDownloadAndInstall: (args) =>
      invoke('update_download_and_install_cmd', {
        downloadUrl: args.downloadUrl,
        assetName: args.assetName,
        sha256: args.sha256 ?? null,
      }),
    updateCancel: () => invoke('update_cancel_cmd'),
    onUpdateProgress: (cb) => subscribe<UpdateProgressEvent>('pokat:update-progress', cb),
    remoteGetStatus: () => invoke<RemoteServerStatus>('remote_get_status_cmd'),
    remoteUpdateConfig: (enabled, allowControl) =>
      invoke<RemoteServerStatus>('remote_update_config_cmd', { enabled, allowControl }),
    remoteRegeneratePin: () => invoke<RemoteServerStatus>('remote_regenerate_pin_cmd'),
    isSmokeMode: () => invoke<boolean>('is_smoke_mode_cmd'),
    smokeSignalReady: (kind) => {
      void invoke('smoke_signal_ready', { kind });
    },
  };

  window.pokat = api;
}
