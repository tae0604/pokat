export type ProviderId = 'local' | 'ollama' | 'lmstudio' | 'gemini' | 'openai';
export type ApprovalMode = 'ask' | 'smart' | 'auto';
export type ReasoningEffort = 'instant' | 'low' | 'medium' | 'high';
export type ThemeMode = 'light' | 'dark';

export const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  instant: 'Instant',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export function normalizeEffort(raw?: string | null): ReasoningEffort {
  if (raw === 'low') return 'low';
  if (raw === 'medium') return 'medium';
  if (raw === 'high') return 'high';
  return 'instant';
}

export function normalizeModelId(model: string): string {
  return model.trim().toLowerCase().replace(/:latest$/, '');
}

export function isHiddenCompanionModel(model: string): boolean {
  return normalizeModelId(model).endsWith('-think');
}

export function dedupeOllamaModels(presets: string[], installed: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...presets, ...installed]) {
    if (!raw || isHiddenCompanionModel(raw)) continue;
    const key = normalizeModelId(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(raw);
  }
  return out;
}
export type RiskLevel = 'safe_read' | 'normal_write' | 'high_risk';
export type AgentStatusState = 'idle' | 'loading_model' | 'thinking' | 'working' | 'approval' | 'error';

export interface LLMStageEvent {
  requestId: string;
  stage: 'loading_model' | 'thinking';
}

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface RemoteServerStatus {
  enabled: boolean;
  allowControl: boolean;
  running: boolean;
  port: number;
  discoveryPort: number;
  pin: string;
  hostname: string;
  ips: string[];
  urls: string[];
  lastError?: string | null;
}

export interface PokatSettings {
  provider: ProviderId;
  providers: Record<ProviderId, ProviderConfig>;
  autoBootstrapOllama: boolean;
  onboardingCompleted?: boolean;
  launchAtLogin?: boolean;
  autoCheckUpdates?: boolean;
  updateFeedUrl?: string;
  oauthBrokerUrl?: string;
  dotPaused?: boolean;
  notificationMode?: 'background' | 'always' | 'never';
  computerHistoryEnabled?: boolean;
  clipboardHistoryEnabled?: boolean;
  proactiveHealthWatch?: boolean;
  proactiveDailyBriefing?: boolean;
  proactiveBriefingTime?: string;
  idleUnloadMinutes?: number;
  gameModeAutoPause?: boolean;
  catchupBriefingEnabled?: boolean;
  remoteEnabled?: boolean;
  remoteAllowControl?: boolean;
  remotePort?: number;
  remotePin?: string;
  remoteToken?: string;
  localStorageDir?: string;
  ollamaStorageDir: string;
  approvalMode: ApprovalMode;
  reasoningEffort: ReasoningEffort;
  theme: ThemeMode;
  assistantName?:string;
  mascotColor?:'white'|'blue'|'mint'|'lilac';
  persona: string;
  workspaceDir: string;
  hideMainOnCapture: boolean;
  sendCoordGrid: boolean;
  maxAgentSteps: number;
  hotkeyToggleDot: string;
  hotkeyEmergencyStop: string;
}

export interface StorageDriveOption {
  letter: string;
  path: string;
  mediaType: string;
  freeGb: number;
  totalGb: number;
  recommended: boolean;
}

export interface RecommendedModelCard {
  id: string;
  label: string;
  subtitle: string;
  sizeGb: number;
  minVramGb: number;
  vision: boolean;
  tools: boolean;
  recommended: boolean;
}

export interface HardwareProfile {
  cpuName: string;
  cpuThreads: number;
  totalRamGb: number;
  availRamGb: number;
  gpuName: string;
  vramMb: number;
  vramGb: number;
  gpuVendor: string;
  recommendedStorageDir: string;
  recommendedStorageMedia: string;
  storageFreeGb: number;
  drives: StorageDriveOption[];
  tier: 'high' | 'mid' | 'light' | string;
  recommendedModel: string;
  recommendedReason: string;
  catalog: RecommendedModelCard[];
  alternativeModels?: RecommendedModelCard[];
}

export interface OllamaStatus {
  running: boolean;
  installed: boolean;
  binaryPath?: string | null;
  baseUrl: string;
  modelsDir: string;
  installedModels: string[];
  recommendedModel: string;
  recommendedReady: boolean;
  bootstrapping: boolean;
}

export interface LocalEngineStatus {
  running: boolean;
  engineInstalled: boolean;
  enginePath?: string | null;
  backend: 'vulkan' | 'cpu' | 'uninstalled' | string;
  baseUrl: string;
  port: number;
  activeModel?: string | null;
  modelsDir: string;
  installedModels: string[];
  recommendedModel: string;
  recommendedReady: boolean;
  bootstrapping: boolean;
  externalOllamaRunning: boolean;
  externalOllamaModels: string[];
}

export interface OllamaProgressEvent {
  engine?: 'local' | 'ollama';
  phase:
    | 'checking'
    | 'downloading_engine'
    | 'extracting_engine'
    | 'starting_server'
    | 'pulling_model'
    | 'ready'
    | 'cancelled'
    | 'error';
  model: string;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  speedMbps: number;
  message: string;
}

export interface LLMDeltaEvent {
  requestId: string;
  delta: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface ToolResult {
  callId: string;
  name: string;
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
  imageBase64?: string;
  imageMimeType?: string;
  targetPoint?: { x: number; y: number };
  diff?: string;
  command?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  risk?: RiskLevel;
  running?: boolean;
}

export interface AutonomousUpdateChip {
  kind: 'note' | 'action_item' | 'watcher' | 'schedule' | 'automation';
  label: string;
  tab: 'tasks' | 'notes' | 'watch';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  createdAt: number;
  source?: 'user' | 'schedule' | 'proactive';
  sourceLabel?: string;
  replyTo?: { id: string; role: 'user' | 'assistant'; excerpt: string };
  autonomousUpdates?: AutonomousUpdateChip[];
  imageBase64?: string;
  imageMimeType?: string;
  toolCalls?: ToolCall[];
  toolResults?: ToolResult[];
  status?: 'done' | 'streaming' | 'error' | 'stopped';
  errorText?: string;
  thinking?: string;
  thinkingMs?: number;
  stoppedAfterSec?: number;
}

export interface ChatThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  autoApproveSession?: boolean;
  enableTerminal: boolean;
  enableComputerUse: boolean;
  enableWebSearch?: boolean;
  routineId?: string;
}

export interface RoutineSchedule {
  kind: 'once' | 'interval' | 'daily' | 'weekly';
  runAt?: number;
  intervalMinutes?: number;
  dailyTime?: string;
  daysOfWeek?: number[];
}

export interface PokatRoutine {
  id: string;
  name: string;
  prompt: string;
  enabled: boolean;
  schedule: RoutineSchedule;
  createdAt?: number;
  lastRunAt?: number;
  lastStatus?: 'ok' | 'error';
  lastSummary?: string;
  runCount?: number;
  notifyOnComplete?: boolean;
  useScreenCapture?: boolean;
  enableTerminal?: boolean;
  enableComputerUse?: boolean;
}

export interface DotActivityItem {
  id: string;
  kind: 'schedule' | 'reminder' | 'health' | 'briefing' | 'turn';
  title: string;
  summary: string;
  createdAt: number;
  read: boolean;
  status: 'ok' | 'error' | 'info';
  routineId?: string;
}

export interface PokatActionItem {
  id: string;
  title: string;
  detail?: string;
  status: 'open' | 'done';
  priority?: 'normal' | 'high';
  dueAt?: number;
  source: 'pokat' | 'user';
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  lastRemindedAt?: number;
}

export interface PokatNote {
  id: string;
  scope: 'user_note' | 'agent_note';
  title: string;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export type WatcherKind = 'process_exit' | 'folder_change' | 'web_change';

export interface PokatWatcher {
  id: string;
  name: string;
  kind: WatcherKind;
  target: string;
  prompt: string;
  enabled: boolean;
  oneShot?: boolean;
  checkIntervalMinutes?: number;
  statusText?: string;
  seenRunning?: boolean;
  lastCheckedAt?: number;
  lastTriggeredAt?: number;
  triggerCount?: number;
  createdAt: number;
}

export interface HeartbeatRunResult {
  checkedAt: number;
  findings: string[];
  updatedNote: boolean;
  notified: boolean;
  summary: string;
}

export interface PcHistoryEntry {
  id: string;
  appName: string;
  windowTitle: string;
  startedAt: number;
  endedAt: number;
  durationSec: number;
}

export interface PcAppUsage {
  appName: string;
  totalSec: number;
  sessions: number;
}

export interface PcHistoryResult {
  entries: PcHistoryEntry[];
  topApps: PcAppUsage[];
  totalTrackedSec: number;
  enabled: boolean;
}

export interface SystemTelemetry {
  cpuPercent: number;
  memoryLoadPct: number;
  usedRamGb: number;
  totalRamGb: number;
  availRamGb: number;
  freeDiskGb: number;
  totalDiskGb: number;
  diskUsedPct: number;
  hasBattery: boolean;
  batteryPercent?: number | null;
  isCharging: boolean;
  openWindowCount: number;
}

export interface ClipboardHistoryItem {
  id: string;
  text: string;
  preview: string;
  copiedAt: number;
  charCount: number;
}

export interface AttachedFileItem {
  id: string;
  name: string;
  size: number;
  content: string;
}

export type PluginId =
  | 'email'
  | 'outlook'
  | 'imap_mail'
  | 'calendar'
  | 'gdrive'
  | 'weather'
  | 'obsidian'
  | 'rss'
  | 'notion'
  | 'github'
  | 'discord'
  | 'slack'
  | 'telegram'
  | 'todoist'
  | 'webhook';

export type PluginCategory = 'google_workspace' | 'mail_other' | 'instant' | 'mail_calendar' | 'messaging' | 'dev_auto';

export type OAuthProviderId =
  | 'google'
  | 'microsoft'
  | 'github'
  | 'discord'
  | 'notion'
  | 'slack'
  | 'todoist';

export interface OAuthAccountInfo {
  accountId: string;
  provider: OAuthProviderId;
  email: string;
  displayName: string;
  avatarUrl?: string;
  workspaceName?: string;
  scopes?: string;
  connectedAt: number;
  expiresAt?: number | null;
  isDefault: boolean;
}

export interface OAuthBrokerStatus {
  configured: boolean;
  reachable: boolean;
  brokerUrl: string;
  providers: Partial<Record<OAuthProviderId, boolean>>;
  hasLocalGoogleClient: boolean;
}

export interface OAuthLoginResult {
  ok: boolean;
  pluginId: PluginId;
  account: OAuthAccountInfo;
  plugins: PluginInfo[];
}

export interface PluginInfo {
  id: PluginId;
  name: string;
  category: PluginCategory;
  description: string;
  enabled: boolean;
  configured: boolean;
  config: Record<string, unknown>;
  secretStatus: Record<string, boolean>;
  accounts?: OAuthAccountInfo[];
  oauthProviders?: OAuthProviderId[];
  lastSyncAt?: number;
  lastStatus?: string;
  lastError?: string;
  supportsPolling: boolean;
}

export interface PluginTestResult {
  ok: boolean;
  message: string;
  details?: string;
}

export interface PluginActionResult {
  ok: boolean;
  summary: string;
  data?: unknown;
  error?: string;
}

export interface DiscoveredLocalPlugin {
  id: PluginId;
  key: string;
  label: string;
  detail: string;
  payload: Record<string, unknown>;
}

export interface PluginConnectResult {
  ok: boolean;
  pluginId: PluginId;
  pluginName?: string;
  message: string;
  plugins: PluginInfo[];
  extra?: {
    botUsername?: string;
    botUrl?: string;
    detectedChatId?: string;
  };
}

export interface PluginOptionsResult {
  items: Array<{ id: string; label: string }>;
  botUsername?: string;
  botUrl?: string;
}

export interface PokatAutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerSource: string;
  matchKeyword?: string;
  matchSender?: string;
  actionPrompt: string;
  autoExecute: boolean;
  runCount?: number;
  lastTriggeredAt?: number;
  createdAt: number;
}

export interface PokatCalendarEvent {
  id: string;
  title: string;
  startIso: string;
  endIso?: string | null;
  allDay?: boolean;
  location?: string;
  description?: string;
  source: 'local' | 'ics' | 'google' | 'microsoft';
}

export interface PowerStatusPayload {
  focusMode: 'normal' | 'game_fullscreen' | 'presentation' | 'locked';
  foregroundApp: string;
  modelLoaded: boolean;
  idleSec: number;
  deferredCount: number;
  gameModeAutoPause: boolean;
  idleUnloadMinutes: number;
}

export interface AutomationTriggerPayload {
  ruleId: string;
  ruleName: string;
  triggerSource: string;
  eventTitle: string;
  eventDetail: string;
  actionPrompt: string;
}

export interface ProactiveEventPayload {
  kind: 'health' | 'briefing' | 'heartbeat' | 'watcher' | 'catchup' | 'game_summary';
  title: string;
  prompt?: string;
  message: string;
  findings?: string[];
  severity?: 'info' | 'warn';
  createdAt: number;
}

export interface AgentStatusPayload {
  state: AgentStatusState;
  text: string;
  threadId?: string;
  step?: number;
  maxSteps?: number;
}

export interface ScreenCaptureResult {
  imageBase64: string;
  mimeType: string;
  screenWidth: number;
  screenHeight: number;
  imageWidth: number;
  imageHeight: number;
  cursor: {
    x: number;
    y: number;
    normX: number;
    normY: number;
    screenWidth: number;
    screenHeight: number;
  };
  activeWindow: string;
}

export interface WindowInfo {
  hwnd: number;
  title: string;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  normalizedRect: { left: number; top: number; right: number; bottom: number };
  isForeground: boolean;
}

export interface TerminalChunkEvent {
  runId: string;
  stream: 'stdout' | 'stderr';
  chunk: string;
}

export interface TerminalRunResult {
  runId: string;
  command: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  killed: boolean;
  durationMs: number;
  risk: RiskLevel;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
}

export interface FileWriteResult {
  path: string;
  created: boolean;
  diff: string;
  addedLines: number;
  removedLines: number;
}

export interface LLMChatRequest {
  requestId?: string;
  provider: ProviderId;
  config: ProviderConfig;
  systemPrompt: string;
  messages: ChatMessage[];
  tools: ToolSchema[];
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
}

export interface LLMChatResponse {
  content: string;
  toolCalls: ToolCall[];
  modelUsed: string;
  rawFinishReason?: string;
  thinking?: string;
}

export type MemoryCategory = 'preference' | 'fact' | 'skill' | 'correction';

export interface MemoryEntry {
  id: string;
  category: MemoryCategory;
  content: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  hits: number;
}

export interface UiElementInfo {
  name: string;
  controlType: string;
  x: number;
  y: number;
  isAd: boolean;
}

export interface UiInspectResult {
  windowTitle: string;
  elements: UiElementInfo[];
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebFetchResult {
  url: string;
  title: string;
  content: string;
  truncated: boolean;
}

export interface YouTubeVideoResult {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  url: string;
}

export interface PlayYouTubeResult {
  video: YouTubeVideoResult | null;
  results: YouTubeVideoResult[];
  launched: string;
  fallbackSearch: boolean;
}

export interface BrowserSearchResult {
  url: string;
  site: string;
  launched: string;
}

export interface ToolSchema {
  name: string;
  description: string;
  group: 'terminal' | 'computer' | 'files' | 'memory' | 'web' | 'system' | 'dot';
  mutating: boolean;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ApprovalRequest {
  id: string;
  threadId: string;
  toolCall: ToolCall;
  risk: RiskLevel;
  title: string;
  detail: string;
  previewImage?: string;
  previewMimeType?: string;
  targetPoint?: { x: number; y: number };
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseNotes: string;
  publishedAt: string;
  downloadUrl: string;
  assetName: string;
  sha256?: string | null;
  fileSizeBytes?: number | null;
  feedConfigured: boolean;
}

export interface UpdateProgressEvent {
  phase:
    | 'checking'
    | 'downloading'
    | 'verifying'
    | 'installing'
    | 'ready'
    | 'cancelled'
    | 'error';
  percent: number;
  downloadedMb: number;
  totalMb: number;
  speedMbps: number;
  message: string;
}

export interface PokatBridge {
  windowMinimize: () => Promise<void>;
  windowMaximizeToggle: () => Promise<boolean>;
  windowCloseToTray: () => Promise<void>;
  windowQuit: () => Promise<void>;
  windowShowMain: () => Promise<void>;
  windowIsMaximized: () => Promise<boolean>;
  windowIsFocused: () => Promise<boolean>;

  getSettings: () => Promise<PokatSettings>;
  saveSettings: (settings: PokatSettings) => Promise<PokatSettings>;
  getThreads: () => Promise<ChatThread[]>;
  saveThreads: (threads: ChatThread[]) => Promise<void>;
  getRoutines: () => Promise<PokatRoutine[]>;
  saveRoutines: (routines: PokatRoutine[]) => Promise<void>;
  upsertRoutine: (routine: PokatRoutine) => Promise<PokatRoutine[]>;
  toggleRoutine: (
    idOrName: string,
    enabled: boolean,
  ) => Promise<{ ok: boolean; routine?: PokatRoutine; routines: PokatRoutine[] }>;
  deleteRoutine: (
    idOrName: string,
  ) => Promise<{ ok: boolean; deleted?: string; routines: PokatRoutine[] }>;
  getActivity: () => Promise<DotActivityItem[]>;
  getActionItems: () => Promise<PokatActionItem[]>;
  upsertActionItem: (item: Partial<PokatActionItem> & { title: string }) => Promise<PokatActionItem[]>;
  toggleActionItem: (
    idOrTitle: string,
    status: 'open' | 'done',
  ) => Promise<{ ok: boolean; item?: PokatActionItem; items: PokatActionItem[] }>;
  deleteActionItem: (
    idOrTitle: string,
  ) => Promise<{ ok: boolean; deleted?: string; items: PokatActionItem[] }>;
  getNotes: () => Promise<PokatNote[]>;
  upsertNote: (note: Partial<PokatNote> & { scope: 'user_note' | 'agent_note'; title: string; content: string }) => Promise<PokatNote[]>;
  deleteNote: (
    idOrTitle: string,
  ) => Promise<{ ok: boolean; deleted?: string; notes: PokatNote[] }>;
  getWatchers: () => Promise<PokatWatcher[]>;
  upsertWatcher: (watcher: Partial<PokatWatcher> & { name: string; kind: WatcherKind; target: string; prompt: string }) => Promise<PokatWatcher[]>;
  toggleWatcher: (
    idOrName: string,
    enabled: boolean,
  ) => Promise<{ ok: boolean; watcher?: PokatWatcher; watchers: PokatWatcher[] }>;
  deleteWatcher: (
    idOrName: string,
  ) => Promise<{ ok: boolean; deleted?: string; watchers: PokatWatcher[] }>;
  runHeartbeatNow: () => Promise<HeartbeatRunResult>;
  getPlugins: () => Promise<PluginInfo[]>;
  savePluginConfig: (args: {
    pluginId: PluginId;
    enabled: boolean;
    config: Record<string, unknown>;
    secrets?: Record<string, string>;
    clearSecrets?: string[];
  }) => Promise<PluginInfo[]>;
  testPlugin: (pluginId: PluginId) => Promise<PluginTestResult>;
  executePluginAction: (
    pluginId: PluginId,
    action: string,
    params?: Record<string, unknown>,
  ) => Promise<PluginActionResult>;
  syncPluginsNow: (pluginId?: PluginId) => Promise<{ ok: boolean; summary: string; events: number }>;
  discoverLocalPlugins: () => Promise<DiscoveredLocalPlugin[]>;
  connectPlugin: (args: {
    pluginId: PluginId;
    config: Record<string, unknown>;
    secrets?: Record<string, string>;
    clearSecrets?: string[];
    importGhCli?: boolean;
  }) => Promise<PluginConnectResult>;
  quickConnectPlugin: (raw: string) => Promise<PluginConnectResult>;
  fetchPluginOptions: (pluginId: PluginId) => Promise<PluginOptionsResult>;
  oauthGetBrokerStatus: () => Promise<OAuthBrokerStatus>;
  oauthStartLogin: (pluginId: PluginId, provider: OAuthProviderId) => Promise<OAuthLoginResult>;
  oauthCancelLogin: () => Promise<void>;
  oauthDisconnectAccount: (pluginId: PluginId, accountId: string) => Promise<PluginInfo[]>;
  oauthSaveLocalConfig: (args: {
    brokerUrl?: string;
    googleClientId?: string;
    googleClientSecret?: string;
  }) => Promise<{ ok: boolean; brokerUrl: string; hasLocalGoogleClient: boolean }>;
  getAutomationRules: () => Promise<PokatAutomationRule[]>;
  upsertAutomationRule: (
    rule: Partial<PokatAutomationRule> & { name: string; triggerSource: string; actionPrompt: string },
  ) => Promise<PokatAutomationRule[]>;
  toggleAutomationRule: (
    idOrName: string,
    enabled: boolean,
  ) => Promise<{ ok: boolean; rule?: PokatAutomationRule; rules: PokatAutomationRule[] }>;
  deleteAutomationRule: (
    idOrName: string,
  ) => Promise<{ ok: boolean; deleted?: string; rules: PokatAutomationRule[] }>;
  getCalendarEvents: () => Promise<PokatCalendarEvent[]>;
  upsertCalendarEvent: (
    event: Partial<PokatCalendarEvent> & { title: string; startIso: string },
  ) => Promise<PokatCalendarEvent[]>;
  deleteCalendarEvent: (
    idOrTitle: string,
  ) => Promise<{ ok: boolean; deleted?: string; events: PokatCalendarEvent[] }>;
  getPowerStatus: () => Promise<PowerStatusPayload>;
  unloadLocalEngineNow: () => Promise<void>;
  appendActivity: (
    item: Omit<DotActivityItem, 'id' | 'createdAt' | 'read'> & { read?: boolean },
  ) => Promise<DotActivityItem[]>;
  markAllActivityRead: () => Promise<DotActivityItem[]>;
  clearActivity: () => Promise<void>;
  getPcHistory: (opts?: { hours?: number; query?: string }) => Promise<PcHistoryResult>;
  clearPcHistory: () => Promise<void>;
  getSystemTelemetry: () => Promise<SystemTelemetry>;
  getLiveSystemSpecs: () => Promise<Record<string, unknown>>;
  getClipboardHistory: () => Promise<ClipboardHistoryItem[]>;
  clearClipboardHistory: () => Promise<void>;
  pickFolder: () => Promise<string | null>;

  getHardwareProfile: () => Promise<HardwareProfile>;
  ollamaGetStatus: (baseUrl?: string) => Promise<OllamaStatus>;
  ollamaBootstrap: (opts?: {
    targetModel?: string;
    storageDir?: string;
    baseUrl?: string;
  }) => Promise<OllamaStatus>;
  ollamaCancelBootstrap: () => Promise<void>;
  ollamaDeleteModel: (baseUrl: string, model: string) => Promise<void>;

  localEngineGetStatus: () => Promise<LocalEngineStatus>;
  localEngineBootstrap: (opts?: {
    targetModel?: string;
    storageDir?: string;
  }) => Promise<LocalEngineStatus>;
  localEngineCancelBootstrap: () => Promise<void>;
  localEngineStop: () => Promise<void>;
  localEngineDeleteModel: (model: string) => Promise<void>;
  localEngineImportGguf: (storageDir?: string) => Promise<string | null>;

  llmChat: (req: LLMChatRequest) => Promise<LLMChatResponse>;
  llmTest: (provider: ProviderId, config: ProviderConfig) => Promise<{ ok: boolean; message: string; models?: string[] }>;
  llmListModels: (provider: ProviderId, baseUrl: string, apiKey?: string) => Promise<string[]>;

  terminalRun: (args: { runId: string; command: string; cwd: string; timeoutSec?: number }) => Promise<TerminalRunResult>;
  terminalKill: (runId: string) => Promise<boolean>;
  terminalKillAll: () => Promise<void>;
  terminalClassify: (command: string) => Promise<RiskLevel>;

  captureScreen: (opts?: { hidePokat?: boolean; restoreAfter?: boolean; maxWidth?: number; drawGrid?: boolean }) => Promise<ScreenCaptureResult>;
  setComputerControlOverlay: (args: { active: boolean; detail?: string }) => Promise<void>;
  listWindows: () => Promise<WindowInfo[]>;
  focusWindow: (titleContains: string) => Promise<{ ok: boolean; title?: string }>;
  closeWindow: (titleContains: string) => Promise<{ ok: boolean; title?: string }>;
  openApp: (target: string, args?: string) => Promise<string>;
  actOnControl: (opts: {windowTitle: string; label: string; kind: string; checked?: boolean}) => Promise<{state: 'verified' | 'invoked'; detail: string}>;
  inspectUi: (opts?: { windowTitle?: string; filter?: string; maxItems?: number }) => Promise<UiInspectResult>;
  clipboardRead: () => Promise<string>;
  clipboardWrite: (text: string) => Promise<void>;
  getMemories: () => Promise<MemoryEntry[]>;
  saveMemories: (memories: MemoryEntry[]) => Promise<void>;
  upsertMemory: (args: { category: MemoryCategory; content: string; tags?: string[] }) => Promise<MemoryEntry>;
  deleteMemory: (idOrQuery: string) => Promise<{ ok: boolean; deleted?: string; remaining: number }>;
  webSearch: (args: { query: string; maxResults?: number }) => Promise<WebSearchResult[]>;
  webFetch: (args: { url: string; maxChars?: number }) => Promise<WebFetchResult>;
  youtubeSearch: (args: { query: string; maxResults?: number }) => Promise<YouTubeVideoResult[]>;
  playYouTube: (args: { query: string; browser?: string }) => Promise<PlayYouTubeResult>;
  browserSearch: (args: {
    query: string;
    site?: 'google' | 'naver' | 'youtube' | 'youtube_music' | 'namuwiki' | 'github' | string;
    browser?: string;
  }) => Promise<BrowserSearchResult>;
  systemControl: (action: string) => Promise<string>;
  sendNotification: (args: { title: string; message: string }) => Promise<void>;
  getCursorPos: () => Promise<ScreenCaptureResult['cursor']>;
  mouseMove: (args: { x: number; y: number; mode?: 'normalized_1000' | 'pixels' }) => Promise<{ x: number; y: number }>;
  mouseClick: (args: { x: number; y: number; button?: 'left' | 'right' | 'middle'; doubleClick?: boolean; mode?: 'normalized_1000' | 'pixels' }) => Promise<{ x: number; y: number; button: string; doubleClick: boolean }>;
  mouseDrag: (args: { fromX: number; fromY: number; toX: number; toY: number; mode?: 'normalized_1000' | 'pixels' }) => Promise<{ fromX: number; fromY: number; toX: number; toY: number }>;
  mouseScroll: (args: { deltaY: number; x?: number; y?: number; mode?: 'normalized_1000' | 'pixels' }) => Promise<{ deltaY: number }>;
  keyboardType: (args: { text: string; pressEnter?: boolean }) => Promise<{ length: number }>;
  keyboardHotkey: (args: { keys: string[] }) => Promise<{ keys: string[] }>;
  emergencyStop: () => Promise<void>;
  clearEmergencyStop: () => Promise<void>;

  filesList: (dirPath: string) => Promise<FileEntry[]>;
  filesRead: (args: { filePath: string; startLine?: number; endLine?: number }) => Promise<{ content: string; totalLines: number; truncated: boolean }>;
  filesWrite: (args: { filePath: string; content: string }) => Promise<FileWriteResult>;
  filesSearch: (args: { rootDir: string; query: string }) => Promise<Array<{ path: string; line?: number; preview: string }>>;

  onTerminalChunk: (cb: (event: TerminalChunkEvent) => void) => () => void;
  onEmergencyStop: (cb: () => void) => () => void;
  onAgentStatus: (cb: (status: AgentStatusPayload) => void) => () => void;
  onRoutineTrigger: (cb: (routine: PokatRoutine) => void) => () => void;
  onRoutinesUpdated: (cb: (routines: PokatRoutine[]) => void) => () => void;
  onActivityUpdated: (cb: (items: DotActivityItem[]) => void) => () => void;
  onActionItemsUpdated: (cb: (items: PokatActionItem[]) => void) => () => void;
  onNotesUpdated: (cb: (notes: PokatNote[]) => void) => () => void;
  onWatchersUpdated: (cb: (watchers: PokatWatcher[]) => void) => () => void;
  onWatcherTrigger: (cb: (ev: { watcher: PokatWatcher; eventDetail: string }) => void) => () => void;
  onPluginsUpdated: (cb: (plugins: PluginInfo[]) => void) => () => void;
  onAutomationRulesUpdated: (cb: (rules: PokatAutomationRule[]) => void) => () => void;
  onAutomationTrigger: (cb: (ev: AutomationTriggerPayload) => void) => () => void;
  onLocalEngineUnloaded: (cb: (ev: { reason: string; freedAt: number }) => void) => () => void;
  onClipboardUpdated: (cb: (items: ClipboardHistoryItem[]) => void) => () => void;
  onProactiveEvent: (cb: (ev: ProactiveEventPayload) => void) => () => void;
  onDotPauseToggled: (cb: (paused: boolean) => void) => () => void;
  onOpenActivityRequested: (cb: () => void) => () => void;
  onThemeChange: (cb: (theme: ThemeMode) => void) => () => void;
  onMainWindowMaximized: (cb: (isMax: boolean) => void) => () => void;
  onActionLog: (cb: (entry: { time: number; action: string; detail: string }) => void) => () => void;
  onOllamaProgress: (cb: (ev: OllamaProgressEvent) => void) => () => void;
  onLLMDelta: (cb: (ev: LLMDeltaEvent) => void) => () => void;
  onLLMThinking: (cb: (ev: LLMDeltaEvent) => void) => () => void;
  onLLMStage: (cb: (ev: LLMStageEvent) => void) => () => void;
  getInitialTheme: () => Promise<ThemeMode>;
  getAppVersion: () => Promise<string>;
  updateCheck: (feedUrl?: string) => Promise<UpdateCheckResult>;
  updateDownloadAndInstall: (args: {
    downloadUrl: string;
    assetName: string;
    sha256?: string | null;
  }) => Promise<void>;
  remoteGetStatus: () => Promise<RemoteServerStatus>;
  remoteUpdateConfig: (enabled: boolean, allowControl: boolean) => Promise<RemoteServerStatus>;
  remoteRegeneratePin: () => Promise<RemoteServerStatus>;
  updateCancel: () => Promise<void>;
  onUpdateProgress: (cb: (ev: UpdateProgressEvent) => void) => () => void;
  isSmokeMode: () => Promise<boolean>;
  smokeSignalReady: (kind: 'main') => void;
}

declare global {
  interface Window {
    pokat: PokatBridge;
  }
}

export const DEFAULT_PERSONA = '';

export function isLegacyDefaultPersona(raw?: string | null): boolean {
  const t = (raw ?? '').trim();
  if (!t) return false;
  return (
    t.startsWith('당신은 Pokat') &&
    (t.includes('capture_screen') || t.includes('open_app') || t.includes('0~1000'))
  );
}

export const PEBBLE_PRESETS: Array<{
  id: string;
  label: string;
  baseModel: string;
  thinking: boolean;
  subtitle: string;
}> = [
  {
    id: 'pebble-mini',
    label: 'Pebble 1.0 Mini',
    baseModel: 'qwen3.5:0.8b',
    thinking: true,
    subtitle: '저사양 PC와 스마트폰 공통 초경량 모델',
  },
  {
    id: 'pebble-lite',
    label: 'Pebble 1.0 Lite',
    baseModel: 'qwen3.5:2b',
    thinking: true,
    subtitle: '일반 노트북과 중급 스마트폰 공통 경량 모델',
  },
  {
    id: 'pebble-pro',
    label: 'Pebble 1.0 Pro',
    baseModel: 'qwen3.5:4b',
    thinking: true,
    subtitle: 'PC와 스마트폰이 같은 가중치를 공유하는 기본 올라운더',
  },
  {
    id: 'pebble-ultra',
    label: 'Pebble 1.0 Ultra',
    baseModel: 'qwen3.5:9b',
    thinking: true,
    subtitle: '복잡한 추론과 작업에 최적화된 PC 전용 최상위 모델',
  },
];

export function formatModelDisplayName(model: string): string {
  const norm = model.trim().toLowerCase().replace(/:latest$/, '');
  if (norm === 'pebble-trained') return 'Pebble Trained 4B';
  const found = PEBBLE_PRESETS.find((p) => p.id === norm);
  return found ? found.label : model;
}

export function isNonThinkingModel(model: string): boolean {
  const norm = model.trim().toLowerCase().replace(/:latest$/, '');
  const found = PEBBLE_PRESETS.find((p) => p.id === norm);
  if (found) return !found.thinking;
  return norm.includes('instruct') || norm.includes('qwen2.5');
}

export const DEFAULT_SETTINGS: PokatSettings = {
  provider: 'local',
  providers: {
    local: {
      apiKey: '',
      baseUrl: 'http://127.0.0.1:11435',
      model: 'pebble-pro',
    },
    ollama: {
      apiKey: '',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'pebble-pro',
    },
    lmstudio: {
      apiKey: 'lm-studio',
      baseUrl: 'http://127.0.0.1:1234/v1',
      model: 'local-model',
    },
    gemini: {
      apiKey: '',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
    },
    openai: {
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1',
    },
  },
  autoBootstrapOllama: true,
  onboardingCompleted: false,
  launchAtLogin: false,
  autoCheckUpdates: true,
  updateFeedUrl: '',
  dotPaused: false,
  notificationMode: 'background',
  computerHistoryEnabled: true,
  clipboardHistoryEnabled: true,
  proactiveHealthWatch: true,
  proactiveDailyBriefing: false,
  proactiveBriefingTime: '09:00',
  idleUnloadMinutes: 15,
  gameModeAutoPause: true,
  catchupBriefingEnabled: true,
  localStorageDir: '',
  ollamaStorageDir: '',
  approvalMode: 'smart',
  reasoningEffort: 'medium',
  theme: 'light',
  persona: DEFAULT_PERSONA,
  workspaceDir: '',
  hideMainOnCapture: true,
  sendCoordGrid: true,
  maxAgentSteps: 15,
  hotkeyToggleDot: 'Alt+Space',
  hotkeyEmergencyStop: 'Ctrl+Alt+X',
};

export const PROVIDER_META: Record<
  ProviderId,
  { name: string; shortName: string; badge: string; desc: string; needsKey: boolean; local: boolean; placeholderModel: string; defaultUrl: string }
> = {
  local: {
    name: 'Pokat 내장 AI',
    shortName: '내장 AI',
    badge: '설치 불필요',
    desc: 'Ollama 없이 Pokat 자체 내장 엔진(Vulkan/CPU 자동 감지)으로 Pebble 모델을 실행합니다.',
    needsKey: false,
    local: true,
    placeholderModel: 'pebble-pro',
    defaultUrl: 'http://127.0.0.1:11435',
  },
  ollama: {
    name: 'Ollama (기존 연동)',
    shortName: 'Ollama',
    badge: '선택 연동',
    desc: 'PC에 이미 설치된 Ollama(11434 포트)와 충돌 없이 연동합니다.',
    needsKey: false,
    local: true,
    placeholderModel: 'pebble-pro',
    defaultUrl: 'http://127.0.0.1:11434',
  },
  lmstudio: {
    name: 'LM Studio',
    shortName: 'LM Studio',
    badge: '로컬 서버',
    desc: 'LM Studio 로컬 OpenAI 호환 서버(1234 포트)와 연동합니다.',
    needsKey: false,
    local: true,
    placeholderModel: 'local-model',
    defaultUrl: 'http://127.0.0.1:1234/v1',
  },
  gemini: {
    name: 'Google Gemini',
    shortName: 'Gemini',
    badge: '클라우드 API',
    desc: '고해상도 화면 이해와 정교한 마우스 조작을 지원하는 클라우드 모델입니다.',
    needsKey: true,
    local: false,
    placeholderModel: 'gemini-2.5-flash',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  openai: {
    name: 'OpenAI 호환',
    shortName: 'OpenAI',
    badge: '클라우드 API',
    desc: 'OpenAI, OpenRouter, Groq 등 호환 엔드포인트를 연결합니다.',
    needsKey: true,
    local: false,
    placeholderModel: 'gpt-4.1',
    defaultUrl: 'https://api.openai.com/v1',
  },
};
