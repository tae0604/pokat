import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clipboard,
  Copy,
  Cpu,
  FileText,
  Globe,
  MousePointerClick,
  PanelRight,
  Paperclip,
  Plus,
  Reply,
  RotateCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AgentStatusPayload,
  ApprovalMode,
  ApprovalRequest,
  AttachedFileItem,
  AutonomousUpdateChip,
  ChatMessage,
  HardwareProfile,
  LocalEngineStatus,
  OllamaProgressEvent,
  OllamaStatus,
  PokatSettings,
  ProviderId,
  ReasoningEffort,
  ToolResult,
} from '../../shared/types';
import {
  dedupeOllamaModels,
  EFFORT_LABELS,
  formatModelDisplayName,
  normalizeEffort,
  normalizeModelId,
  PROVIDER_META,
} from '../../shared/types';
import { renderSafeMarkdown } from '../utils/markdown';
import { ApprovalCard } from './ApprovalCard';
import { EffortSlider } from './EffortSlider';
import { PokatMascot, type MascotState } from './PokatMascot';
import { TurnActivity, type ActivityStep } from './TurnActivity';

declare global {
  interface Window {
    __pokatSmokeOpenEffort?: (open: boolean) => void;
    __pokatSmokeExpandActivity?: (open: boolean) => void;
    __pokatSmokeOpenCompanion?: (open: boolean) => void;
  }
}

interface ChatAreaProps {
  messages: ChatMessage[];
  status: AgentStatusPayload;
  settings: PokatSettings;
  hardware: HardwareProfile | null;
  localEngineStatus: LocalEngineStatus | null;
  ollamaStatus: OllamaStatus | null;
  ollamaProgress: OllamaProgressEvent | null;
  pendingApproval: ApprovalRequest | null;
  enableTerminal: boolean;
  enableComputerUse: boolean;
  enableWebSearch: boolean;
  dotPaused?: boolean;
  activeScheduleCount?: number;
  unreadActivityCount?: number;
  chatSearchOpen?: boolean;
  onCloseChatSearch?: () => void;
  onOpenCommandPalette?: () => void;
  onToggleDotPaused?: (paused: boolean) => void;
  onOpenDotActivity?: (tab?: 'tasks' | 'notes' | 'watch' | 'history') => void;
  onToggleTerminal: () => void;
  onToggleComputerUse: () => void;
  onToggleWebSearch: () => void;
  onSelectProvider: (provider: ProviderId) => void;
  onSelectLocalModel: (model: string) => void;
  onStartLocalBootstrap: (model?: string) => void;
  onSelectOllamaModel: (model: string) => void;
  onSelectReasoningEffort: (effort: ReasoningEffort) => void;
  onSelectApprovalMode: (mode: ApprovalMode) => void;
  onRegenerateLast: () => void;
  onStartBootstrap: (model?: string) => void;
  onCancelBootstrap: () => void;
  onOpenSettings: () => void;
  onOpenInspector: () => void;
  onSend: (
    text: string,
    attachScreen?: { base64: string; mimeType: string } | null,
    replyTo?: { id: string; role: 'user' | 'assistant'; excerpt: string } | null,
  ) => void;
  onStop: () => void;
  onApprovalDecision: (decision: 'approve' | 'approve_session' | 'deny') => void;
}

const OTHER_PROVIDERS: ProviderId[] = ['lmstudio', 'gemini', 'openai'];
const PRESET_OLLAMA_MODELS = ['pebble-mini', 'pebble-lite', 'pebble-pro', 'pebble-ultra'];

const APPROVAL_ITEMS: Array<{
  mode: ApprovalMode;
  label: string;
  desc: string;
}> = [
  {
    mode: 'ask',
    label: '승인 요청',
    desc: '명령 실행 및 화면 조작 시 항상 확인합니다',
  },
  {
    mode: 'smart',
    label: '나 대신 승인',
    desc: '잠재적으로 위험한 작업에만 승인을 요청합니다',
  },
  {
    mode: 'auto',
    label: '전체 액세스',
    desc: '터미널과 컴퓨터의 모든 파일과 화면에 제한 없이 액세스합니다',
  },
];

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return '좋은 아침이에요';
  if (hour >= 12 && hour < 18) return '무엇을 함께 할까요?';
  return '편안한 저녁이에요';
}

function makeReplyExcerpt(raw: string): string {
  const clean = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[>*_~#|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= 72) return clean;
  return `${clean.slice(0, 71)}…`;
}

function hasRichMarkdownBlock(content: string): boolean {
  if (content.length > 220) return true;
  if (/```/.test(content)) return true;
  if (/^\s*#{1,3}\s/m.test(content)) return true;
  if (/\n\s*\|.+\|/.test(content) || /^\s*\|.+\|/.test(content)) return true;
  return false;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('ko-KR', {
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDateDivider(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('ko-KR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    });
  } catch {
    return '';
  }
}

function isSameCalendarDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

function shortenGpuName(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^NVIDIA\s+GeForce\s+/i, '')
    .replace(/^AMD\s+Radeon\s+/i, '')
    .replace(/^Intel\(R\)\s+/i, '')
    .trim();
}

function renderApprovalIcon(mode: ApprovalMode, size = 14) {
  if (mode === 'ask') return <Shield size={size} aria-hidden="true" />;
  if (mode === 'auto') return <ShieldAlert size={size} aria-hidden="true" />;
  return <ShieldCheck size={size} aria-hidden="true" />;
}

type GroupedTurn =
  | { kind: 'user'; id: string; timestamp: number; message: ChatMessage }
  | {
      kind: 'assistant_turn';
      id: string;
      timestamp: number;
      steps: ActivityStep[];
      content: string;
      finalMessage: ChatMessage | null;
      totalThinkingMs: number;
      isStreaming: boolean;
      activeTool: ToolResult | null;
      source?: 'user' | 'schedule' | 'proactive';
      sourceLabel?: string;
      autonomousUpdates: AutonomousUpdateChip[];
      errorText?: string;
      stoppedAfterSec?: number;
    };

function groupMessagesIntoTurns(messages: ChatMessage[]): GroupedTurn[] {
  const turns: GroupedTurn[] = [];
  let i = 0;
  while (i < messages.length) {
    const m = messages[i];
    if (m.role === 'user') {
      turns.push({ kind: 'user', id: m.id, timestamp: m.createdAt, message: m });
      i += 1;
      continue;
    }

    const startId = m.id;
    const startTs = m.createdAt;
    const steps: ActivityStep[] = [];
    let content = '';
    let finalMessage: ChatMessage | null = null;
    let totalThinkingMs = 0;
    let isStreaming = false;
    let activeTool: ToolResult | null = null;
    let source: 'user' | 'schedule' | 'proactive' | undefined = m.source;
    let sourceLabel: string | undefined = m.sourceLabel;
    const autonomousUpdates: AutonomousUpdateChip[] = [];
    const seenChips = new Set<string>();
    let errorText: string | undefined;
    let stoppedAfterSec: number | undefined;
    let pendingContentMsg: ChatMessage | null = null;

    const startIdx = i;
    while (i < messages.length && messages[i].role !== 'user') {
      const cur = messages[i];
      if (i > startIdx) {
        const curIsStandalone = cur.source === 'proactive' || cur.source === 'schedule';
        const turnIsProactive = source === 'proactive';
        const prevDoneAssistant =
          pendingContentMsg !== null &&
          pendingContentMsg.status === 'done' &&
          cur.role === 'assistant';
        if (curIsStandalone || turnIsProactive || prevDoneAssistant) {
          break;
        }
      }
      if (!source && cur.source) source = cur.source;
      if (!sourceLabel && cur.sourceLabel) sourceLabel = cur.sourceLabel;
      if (cur.autonomousUpdates && cur.autonomousUpdates.length > 0) {
        for (const chip of cur.autonomousUpdates) {
          const k = `${chip.kind}:${chip.label}`;
          if (!seenChips.has(k)) {
            seenChips.add(k);
            autonomousUpdates.push(chip);
          }
        }
      }
      if (cur.role === 'assistant') {
        if (cur.thinking) {
          steps.push({
            kind: 'thinking',
            id: `${cur.id}_th`,
            text: cur.thinking,
            streaming: cur.status === 'streaming' && !cur.content,
          });
        }
        if (cur.thinkingMs) totalThinkingMs += cur.thinkingMs;
        if (cur.status === 'streaming') isStreaming = true;
        if (cur.status === 'error') {
          errorText = cur.errorText || '요청을 처리하는 중 문제가 발생했습니다.';
        }
        if (cur.status === 'stopped' && cur.stoppedAfterSec) {
          stoppedAfterSec = cur.stoppedAfterSec;
        }
        if (cur.content) {
          if (pendingContentMsg && pendingContentMsg.content) {
            steps.push({
              kind: 'thinking',
              id: `${pendingContentMsg.id}_pre`,
              text: pendingContentMsg.content,
            });
          }
          pendingContentMsg = cur;
          content = cur.content;
          finalMessage = cur;
        }
      } else if (cur.role === 'tool' && cur.toolResults) {
        if (pendingContentMsg && pendingContentMsg.content) {
          steps.push({
            kind: 'thinking',
            id: `${pendingContentMsg.id}_pre`,
            text: pendingContentMsg.content,
          });
          pendingContentMsg = null;
          content = '';
          finalMessage = null;
        }
        for (const tr of cur.toolResults) {
          steps.push({ kind: 'tool', id: `${cur.id}_${tr.callId}`, result: tr });
          if (tr.running) activeTool = tr;
        }
      }
      i += 1;
    }

    turns.push({
      kind: 'assistant_turn',
      id: startId,
      timestamp: startTs,
      steps,
      content,
      finalMessage,
      totalThinkingMs,
      isStreaming,
      activeTool,
      source,
      sourceLabel,
      autonomousUpdates,
      errorText,
      stoppedAfterSec,
    });
  }
  return turns;
}

export const ChatArea: React.FC<ChatAreaProps> = ({
  messages,
  status,
  settings,
  hardware,
  localEngineStatus,
  ollamaStatus,
  ollamaProgress,
  pendingApproval,
  enableTerminal,
  enableComputerUse,
  enableWebSearch,
  dotPaused = false,
  activeScheduleCount = 0,
  unreadActivityCount = 0,
  chatSearchOpen = false,
  onCloseChatSearch,
  onOpenCommandPalette,
  onToggleDotPaused,
  onOpenDotActivity,
  onToggleTerminal,
  onToggleComputerUse,
  onToggleWebSearch,
  onSelectProvider,
  onSelectLocalModel,
  onStartLocalBootstrap,
  onSelectOllamaModel,
  onSelectReasoningEffort,
  onSelectApprovalMode,
  onRegenerateLast,
  onStartBootstrap,
  onCancelBootstrap,
  onOpenSettings,
  onOpenInspector,
  onSend,
  onStop,
  onApprovalDecision,
}) => {
  const [text, setText] = useState('');
  const [attached, setAttached] = useState<{ base64: string; mimeType: string } | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFileItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<{
    id: string;
    role: 'user' | 'assistant';
    excerpt: string;
  } | null>(null);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [plusOpen, setPlusOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [effortView, setEffortView] = useState<'slider' | 'models'>('slider');
  const [companionOpen, setCompanionOpen] = useState(false);
  const [companionView, setCompanionView] = useState<'controls' | 'models'>('controls');
  const [effortMenuLayout, setEffortMenuLayout] = useState<{
    openUp: boolean;
    listMaxHeight: number;
  }>({ openUp: false, listMaxHeight: 220 });
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [smokeExpandActivity, setSmokeExpandActivity] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatStickRef = useRef(true);
  const chatDraggingRef = useRef(false);
  const chatProgScrollRef = useRef(false);
  const prevUserCountRef = useRef(0);
  const plusRef = useRef<HTMLDivElement>(null);
  const approvalRef = useRef<HTMLDivElement>(null);
  const effortRef = useRef<HTMLDivElement>(null);
  const companionRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isRunning =
    status.state === 'loading_model' ||
    status.state === 'thinking' ||
    status.state === 'working' ||
    status.state === 'approval';
  const currentModel = settings.providers[settings.provider].model;
  const effort: ReasoningEffort = normalizeEffort(settings.reasoningEffort);
  const approvalMeta =
    APPROVAL_ITEMS.find((x) => x.mode === settings.approvalMode) ?? APPROVAL_ITEMS[1];

  const isBootstrapping = Boolean(
    ollamaProgress &&
      (ollamaProgress.phase === 'checking' ||
        ollamaProgress.phase === 'downloading_engine' ||
        ollamaProgress.phase === 'extracting_engine' ||
        ollamaProgress.phase === 'starting_server' ||
        ollamaProgress.phase === 'pulling_model'),
  );

  const installedLocal = localEngineStatus?.installedModels ?? [];
  const localChoices = dedupeOllamaModels(PRESET_OLLAMA_MODELS, installedLocal);
  const installedOllama = ollamaStatus?.installedModels ?? [];
  const ollamaChoices =
    ollamaStatus?.running || settings.provider === 'ollama'
      ? dedupeOllamaModels([], installedOllama)
      : [];

  const activeModelInstalled =
    settings.provider === 'local'
      ? installedLocal.some((m) => normalizeModelId(m) === normalizeModelId(currentModel))
      : Boolean(
          ollamaStatus?.running &&
            installedOllama.some((m) => {
              const ml = m.toLowerCase();
              const tl = currentModel.toLowerCase();
              return ml === tl || ml === `${tl}:latest` || ml.replace(/:latest$/, '') === tl;
            }),
        );

  const currentModelLabel = formatModelDisplayName(currentModel);

  const backendBadge = useMemo(() => {
    if (settings.provider === 'local') {
      const gpu = shortenGpuName(hardware?.gpuName);
      const bk = localEngineStatus?.backend;
      const bkLabel = bk === 'vulkan' ? 'Vulkan GPU' : bk === 'cpu' ? 'CPU' : '내장 엔진';
      return gpu && bk !== 'cpu' ? `${bkLabel} (${gpu})` : bkLabel;
    }
    if (settings.provider === 'ollama') return 'Ollama 연동';
    return PROVIDER_META[settings.provider].shortName;
  }, [settings.provider, hardware?.gpuName, localEngineStatus?.backend]);

  const turns = useMemo(() => groupMessagesIntoTurns(messages), [messages]);
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!chatSearchOpen || !q) return [] as string[];
    const ids: string[] = [];
    for (const t of turns) {
      if (t.kind === 'user' && t.message.content.toLowerCase().includes(q)) {
        ids.push(t.id);
      } else if (t.kind === 'assistant_turn' && t.content.toLowerCase().includes(q)) {
        ids.push(t.id);
      }
    }
    return ids;
  }, [chatSearchOpen, searchQuery, turns]);

  useEffect(() => {
    setSearchMatchIdx(0);
  }, [searchQuery]);

  useEffect(() => {
    if (chatSearchOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [chatSearchOpen]);

  useEffect(() => {
    if (!chatSearchOpen || searchMatches.length === 0) return;
    const safeIdx = Math.min(searchMatchIdx, searchMatches.length - 1);
    const id = searchMatches[safeIdx];
    const el = chatScrollRef.current?.querySelector(`[data-turn-id="${id}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [chatSearchOpen, searchMatchIdx, searchMatches]);

  const activeSearchId =
    chatSearchOpen && searchMatches.length > 0
      ? searchMatches[Math.min(searchMatchIdx, searchMatches.length - 1)]
      : null;

  const userMsgCount = useMemo(
    () => messages.reduce((acc, m) => acc + (m.role === 'user' ? 1 : 0), 0),
    [messages],
  );

  useEffect(() => {
    const onPointerRelease = () => {
      if (!chatDraggingRef.current) return;
      chatDraggingRef.current = false;
      const el = chatScrollRef.current;
      if (el) {
        const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
        chatStickRef.current = dist <= 24;
        setShowScrollDown(dist > 140);
      }
    };
    window.addEventListener('pointerup', onPointerRelease);
    window.addEventListener('pointercancel', onPointerRelease);
    return () => {
      window.removeEventListener('pointerup', onPointerRelease);
      window.removeEventListener('pointercancel', onPointerRelease);
    };
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    if (userMsgCount > prevUserCountRef.current) {
      chatStickRef.current = true;
    }
    prevUserCountRef.current = userMsgCount;

    if (!chatStickRef.current || chatDraggingRef.current) return;
    chatProgScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    setShowScrollDown(false);
    requestAnimationFrame(() => {
      chatProgScrollRef.current = false;
    });
  }, [messages, pendingApproval, status.state, userMsgCount]);

  useEffect(() => {
    window.__pokatSmokeOpenEffort = (open: boolean) => {
      setPlusOpen(false);
      setApprovalOpen(false);
      setCompanionOpen(false);
      setEffortView('slider');
      setEffortOpen(open);
    };
    window.__pokatSmokeExpandActivity = (open: boolean) => {
      setSmokeExpandActivity(open);
    };
    window.__pokatSmokeOpenCompanion = (open: boolean) => {
      setPlusOpen(false);
      setApprovalOpen(false);
      setEffortOpen(false);
      setCompanionView('controls');
      setCompanionOpen(open);
    };
    return () => {
      delete window.__pokatSmokeOpenEffort;
      delete window.__pokatSmokeExpandActivity;
      delete window.__pokatSmokeOpenCompanion;
    };
  }, []);

  useEffect(() => {
    const closeOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (plusRef.current && !plusRef.current.contains(target)) setPlusOpen(false);
      if (approvalRef.current && !approvalRef.current.contains(target)) setApprovalOpen(false);
      if (effortRef.current && !effortRef.current.contains(target)) {
        setEffortOpen(false);
        setEffortView('slider');
      }
      if (companionRef.current && !companionRef.current.contains(target)) {
        setCompanionOpen(false);
        setCompanionView('controls');
      }
    };
    const closeEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlusOpen(false);
        setApprovalOpen(false);
        setEffortOpen(false);
        setEffortView('slider');
        setCompanionOpen(false);
        setCompanionView('controls');
      }
    };
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeEsc);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('keydown', closeEsc);
    };
  }, []);

  const handleMarkdownClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
    if (anchor) {
      e.preventDefault();
      const href = anchor.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        void window.pokat.openApp(href);
      }
      return;
    }
    const copyBtn = target.closest('button[data-copy-code]') as HTMLButtonElement | null;
    if (copyBtn) {
      const encoded = copyBtn.getAttribute('data-copy-code') || '';
      try {
        void navigator.clipboard.writeText(decodeURIComponent(encoded));
        copyBtn.textContent = '복사됨';
        setTimeout(() => {
          copyBtn.textContent = '복사';
        }, 1400);
      } catch {
        // ignore clipboard error
      }
    }
  };

  const handleCopyMessage = (id: string, content: string) => {
    try {
      void navigator.clipboard.writeText(content);
      setCopiedMsgId(id);
      setTimeout(() => {
        setCopiedMsgId((prev) => (prev === id ? null : prev));
      }, 1400);
    } catch {
      // ignore
    }
  };

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  };

  const showAttachNotice = (msg: string) => {
    setAttachNotice(msg);
    window.setTimeout(() => {
      setAttachNotice((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    Array.from(fileList).forEach((file) => {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const idx = dataUrl.indexOf(',');
          if (idx > 0) {
            setAttached({
              base64: dataUrl.slice(idx + 1),
              mimeType: file.type || 'image/png',
            });
          }
        };
        reader.readAsDataURL(file);
        return;
      }
      if (file.size > 256 * 1024) {
        showAttachNotice(`${file.name}은(는) 256 KB를 초과해 첨부하지 못했습니다.`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const rawContent = typeof reader.result === 'string' ? reader.result : '';
        if (!rawContent) return;
        const content =
          rawContent.length > 48_000
            ? `${rawContent.slice(0, 48_000)}\n\n[이후 내용은 길이 제한으로 생략됨]`
            : rawContent;
        setAttachedFiles((prev) => {
          if (prev.length >= 4) {
            showAttachNotice('텍스트 파일은 한 번에 최대 4개까지 첨부할 수 있습니다.');
            return prev;
          }
          return [
            ...prev,
            {
              id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              size: file.size,
              content,
            },
          ];
        });
      };
      reader.readAsText(file, 'utf-8');
    });
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragOver(false);
    handleFilesSelected(e.dataTransfer.files);
  };

  const handlePasteClipboardText = async () => {
    setPlusOpen(false);
    try {
      const clip = await window.pokat.clipboardRead();
      if (!clip || !clip.trim()) return;
      setText((prev) => (prev ? `${prev}\n${clip}` : clip));
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.style.height = 'auto';
          textareaRef.current.style.height = `${Math.min(160, textareaRef.current.scrollHeight)}px`;
        }
      });
    } catch {
      // ignore clipboard error
    }
  };

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && !attached && attachedFiles.length === 0) || isRunning) return;
    const fileBlock =
      attachedFiles.length > 0
        ? `${attachedFiles
            .map((f) => `[첨부 파일: ${f.name}]\n\`\`\`\n${f.content}\n\`\`\``)
            .join('\n\n')}\n\n`
        : '';
    const prompt = trimmed || (attachedFiles.length > 0 ? '첨부한 파일을 확인하고 설명해줘.' : '첨부된 화면을 확인하고 도와줘.');
    onSend(`${fileBlock}${prompt}`, attached, replyTarget);
    setText('');
    setAttached(null);
    setAttachedFiles([]);
    setReplyTarget(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  useEffect(() => {
    if (!text && textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }, [text, messages.length]);

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (!blob) continue;
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const idx = dataUrl.indexOf(',');
          if (idx > 0) {
            setAttached({
              base64: dataUrl.slice(idx + 1),
              mimeType: blob.type || 'image/png',
            });
          }
        };
        reader.readAsDataURL(blob);
        break;
      }
    }
  };

  const captureAttach = async () => {
    setPlusOpen(false);
    setCapturing(true);
    try {
      const cap = await window.pokat.captureScreen({
        hidePokat: true,
        restoreAfter: true,
        maxWidth: 1280,
      });
      setAttached({ base64: cap.imageBase64, mimeType: cap.mimeType });
    } catch {
      // ignore
    } finally {
      setCapturing(false);
    }
  };

  const scrollToBottom = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    chatStickRef.current = true;
    setShowScrollDown(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  useLayoutEffect(() => {
    if (!effortOpen) return;
    const updateLayout = () => {
      const el = effortRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const isHomeNow = messages.length === 0;
      const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 16);
      const spaceAbove = Math.max(0, rect.top - 52);
      const openUp = !isHomeNow;
      const avail = openUp ? spaceAbove : spaceBelow;
      const overhead = activeModelInstalled ? 96 : 136;
      const listMaxHeight = Math.max(96, Math.min(240, Math.floor(avail - overhead)));
      setEffortMenuLayout({ openUp, listMaxHeight });
    };
    updateLayout();
    window.addEventListener('resize', updateLayout);
    return () => window.removeEventListener('resize', updateLayout);
  }, [effortOpen, effortView, messages.length, activeModelInstalled]);

  const renderModelList = (
    maxHeight: number,
    onDone: () => void,
    onBack: () => void,
  ) => (
    <div key="models" className="anim-tab space-y-0.5">
      <div className="flex items-center gap-1.5 pb-1.5 mb-1 border-b border-base-100 dark:border-base-800">
        <button
          type="button"
          onClick={onBack}
          className="size-6 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-800"
          aria-label="뒤로 가기"
        >
          <ChevronLeft size={14} aria-hidden="true" />
        </button>
        <span className="text-xs font-medium text-base-700 dark:text-base-300">모델 선택</span>
      </div>
      <div style={{ maxHeight }} className="overflow-y-auto space-y-0.5 pr-0.5">
        <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-base-400">
          Pokat 내장 AI
        </div>
        {localChoices.map((m) => {
          const isUltra = normalizeModelId(m) === 'pebble-ultra';
          const selected =
            !isUltra &&
            settings.provider === 'local' &&
            normalizeModelId(currentModel) === normalizeModelId(m);
          return (
            <button
              key={`local_${m}`}
              type="button"
              disabled={isUltra}
              onClick={() => {
                if (isUltra) return;
                onSelectLocalModel(m);
                onDone();
              }}
              className={`w-full px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors text-left ${
                isUltra
                  ? 'text-base-400 dark:text-base-500 opacity-60 cursor-not-allowed'
                  : selected
                    ? 'bg-base-100 dark:bg-base-800 font-medium text-base-900 dark:text-base-0'
                    : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/60'
              }`}
            >
              <span className="truncate">{formatModelDisplayName(m)}</span>
              {isUltra ? (
                <span className="px-1.5 py-0.5 rounded-md bg-base-100 dark:bg-base-800 text-[10px] font-medium text-base-500 dark:text-base-400 shrink-0">
                  준비 중
                </span>
              ) : selected ? (
                <Check size={12} className="text-brand shrink-0" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
        {ollamaChoices.length > 0 && (
          <>
            <div className="my-1 border-t border-base-100 dark:border-base-800" />
            <div className="px-2 pt-0.5 pb-0.5 text-[10.5px] font-medium text-base-400">
              Ollama
            </div>
            {ollamaChoices.map((m) => {
              const isUltra = normalizeModelId(m) === 'pebble-ultra';
              const selected =
                !isUltra &&
                settings.provider === 'ollama' &&
                normalizeModelId(currentModel) === normalizeModelId(m);
              return (
                <button
                  key={`ollama_${m}`}
                  type="button"
                  disabled={isUltra}
                  onClick={() => {
                    if (isUltra) return;
                    onSelectOllamaModel(m);
                    onDone();
                  }}
                  className={`w-full px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors text-left ${
                    isUltra
                      ? 'text-base-400 dark:text-base-500 opacity-60 cursor-not-allowed'
                      : selected
                        ? 'bg-base-100 dark:bg-base-800 font-medium text-base-900 dark:text-base-0'
                        : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/60'
                  }`}
                >
                  <span className="truncate">{formatModelDisplayName(m)}</span>
                  {isUltra ? (
                    <span className="px-1.5 py-0.5 rounded-md bg-base-100 dark:bg-base-800 text-[10px] font-medium text-base-500 dark:text-base-400 shrink-0">
                      준비 중
                    </span>
                  ) : selected ? (
                    <Check size={12} className="text-brand shrink-0" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </>
        )}
        <div className="my-1 border-t border-base-100 dark:border-base-800" />
        {OTHER_PROVIDERS.map((pid) => {
          const selected = settings.provider === pid;
          return (
            <button
              key={pid}
              type="button"
              onClick={() => {
                onSelectProvider(pid);
                onDone();
              }}
              className={`w-full px-2 py-1.5 rounded-xl flex items-center justify-between text-xs transition-colors text-left ${
                selected
                  ? 'bg-base-100 dark:bg-base-800 font-medium text-base-900 dark:text-base-0'
                  : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/60'
              }`}
            >
              <span>{PROVIDER_META[pid].shortName}</span>
              {selected && <Check size={12} className="text-brand shrink-0" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {(settings.provider === 'local' || settings.provider === 'ollama') &&
        normalizeModelId(currentModel) !== 'pebble-ultra' &&
        !activeModelInstalled && (
          <>
            <div className="my-1 border-t border-base-100 dark:border-base-800" />
            <button
              type="button"
              onClick={() => {
                onDone();
                if (settings.provider === 'local') {
                  onStartLocalBootstrap(currentModel);
                } else {
                  onStartBootstrap(currentModel);
                }
              }}
              className="w-full px-2 py-1.5 rounded-xl text-xs font-medium text-brand hover:bg-brand/10 text-left"
            >
              {currentModelLabel} 설치
            </button>
          </>
        )}
      <button
        type="button"
        onClick={() => {
          onDone();
          onOpenSettings();
        }}
        className="w-full px-2 py-1.5 rounded-xl text-xs text-base-500 hover:bg-base-50 dark:hover:bg-base-800/60 text-left"
      >
        설정에서 모델 관리
      </button>
    </div>
  );

  const renderBootstrapBanner = (maxWidthClass: string, glassy: boolean) => {
    if (
      !(settings.provider === 'local' || settings.provider === 'ollama') ||
      !isBootstrapping ||
      !ollamaProgress
    ) {
      return null;
    }
    const progressRatio = Math.max(0.03, Math.min(1, (ollamaProgress.percent ?? 0) / 100));
    return (
      <div
        aria-live="polite"
        className={`relative z-20 w-full ${maxWidthClass} mx-auto rounded-2xl border px-4 py-2.5 space-y-2 shadow-sm ${
          glassy
            ? 'border-white/70 dark:border-base-800 bg-white/80 dark:bg-base-900/80 backdrop-blur-md'
            : 'border-base-200 dark:border-base-800 bg-base-50/95 dark:bg-base-850/95 backdrop-blur-md'
        }`}
      >
        <div className="flex items-center justify-between gap-3 text-xs text-base-700 dark:text-base-300">
          <span className="flex items-center gap-2 min-w-0">
            <Cpu size={13} className="shrink-0 text-brand" aria-hidden="true" />
            <span className="truncate font-medium">{ollamaProgress.message}</span>
          </span>
          <span className="flex items-center gap-2 shrink-0 tabular">
            {ollamaProgress.speedMbps > 0 && (
              <span>
                {ollamaProgress.speedMbps.toFixed(1)}
                {'\u00A0'}MB/s
              </span>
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
            style={{ '--progress': progressRatio } as React.CSSProperties}
          />
        </div>
      </div>
    );
  };

  const renderComposer = (placement: 'home' | 'chat') => {
    const isHome = placement === 'home';
    const posLeft = isHome
      ? 'top-full left-0 mt-2 anim-popover-down'
      : 'bottom-full left-0 mb-2 anim-popover-up';
    const effortPosRight = effortMenuLayout.openUp
      ? 'bottom-full right-0 mb-2 anim-popover-up'
      : 'top-full right-0 mt-2 anim-popover-down';

    return (
      <div
        className={
          isHome
            ? 'relative z-30 max-w-[660px] w-full mx-auto rounded-[24px] border border-black/[0.06] dark:border-white/[0.07] bg-[#f4f5f7] dark:bg-[#1d1e21] px-4.5 pt-3.5 pb-2.5 min-h-[96px] flex flex-col justify-between transition-colors duration-150 focus-within:border-black/[0.12] dark:focus-within:border-white/[0.14]'
            : 'relative z-20 max-w-[740px] w-full mx-auto rounded-[24px] border border-black/[0.06] dark:border-white/[0.07] bg-[#f4f5f7] dark:bg-[#1d1e21] px-4 pt-3 pb-2.5 transition-colors duration-150 focus-within:border-black/[0.12] dark:focus-within:border-white/[0.14]'
        }
      >
        {replyTarget && (
          <div className="mb-2 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] text-[12px] text-base-600 dark:text-base-300">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Reply size={12} className="text-base-400 shrink-0" aria-hidden="true" />
              <span className="text-base-500 dark:text-base-400 shrink-0">
                {replyTarget.role === 'user' ? '내 메시지' : 'Pokat'} 답장:
              </span>
              <span className="truncate">{replyTarget.excerpt}</span>
            </span>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label="답장 취소"
              className="size-4.5 rounded-md flex items-center justify-center text-base-400 hover:text-base-900 dark:hover:text-white shrink-0"
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        )}

        {attachNotice && (
          <div
            role="status"
            aria-live="polite"
            className="mb-2 px-2.5 py-1.5 rounded-xl bg-amber-500/12 text-amber-700 dark:text-amber-300 text-[11.5px]"
          >
            {attachNotice}
          </div>
        )}

        {(attached || attachedFiles.length > 0) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {attached && (
              <span className="inline-flex items-center gap-2 ps-1 pe-2 py-1 rounded-xl bg-base-100 dark:bg-base-800 text-xs text-base-700 dark:text-base-200">
                <img
                  src={`data:${attached.mimeType};base64,${attached.base64}`}
                  alt="첨부된 화면 미리보기"
                  className="w-8 h-6 rounded-lg object-cover"
                />
                <span>화면 첨부됨</span>
                <button
                  type="button"
                  onClick={() => setAttached(null)}
                  className="size-4 rounded flex items-center justify-center text-base-500 hover:text-base-900 dark:hover:text-base-100"
                  aria-label="첨부 화면 제거"
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            )}
            {attachedFiles.map((f) => (
              <span
                key={f.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-base-100 dark:bg-base-800 text-xs text-base-700 dark:text-base-200 max-w-[220px]"
              >
                <FileText size={12.5} className="text-brand shrink-0" aria-hidden="true" />
                <span className="truncate">{f.name}</span>
                <span className="text-[10.5px] text-base-400 shrink-0 tabular">
                  ({formatBytes(f.size)})
                </span>
                <button
                  type="button"
                  onClick={() => setAttachedFiles((prev) => prev.filter((item) => item.id !== f.id))}
                  className="size-4 rounded flex items-center justify-center text-base-500 hover:text-base-900 dark:hover:text-base-100 shrink-0"
                  aria-label={`${f.name} 제거`}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          accept="image/*,.txt,.md,.json,.csv,.log,.ts,.tsx,.js,.jsx,.py,.rs,.toml,.yaml,.yml,.html,.css,.xml,.sql,.ps1,.sh,.bat,.ini"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        <textarea
          ref={textareaRef}
          autoFocus={placement === 'home'}
          name="chatComposer"
          autoComplete="off"
          aria-label="작업 입력"
          rows={1}
          placeholder="메시지를 보내거나 PC 작업을 맡겨보세요"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(160, e.target.scrollHeight)}px`;
          }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          className="no-focus-ring w-full bg-transparent resize-none min-h-[26px] max-h-[160px] text-[14.5px] leading-relaxed text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500 px-1"
        />

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {/* + Attachments & Tools Menu */}
            <div ref={plusRef} className="relative">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setApprovalOpen(false);
                  setEffortOpen(false);
                  setCompanionOpen(false);
                  setPlusOpen((v) => !v);
                }}
                aria-label="화면 첨부 및 도구"
                className="size-8 rounded-full flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-800 dark:hover:text-base-100 transition-colors"
              >
                <Plus size={17} aria-hidden="true" />
              </button>

              {plusOpen && (
                <div
                  className={`absolute ${posLeft} w-60 max-h-[calc(100vh-80px)] overflow-y-auto rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-850 shadow-xl p-1.5 z-50`}
                >
                  <button
                    type="button"
                    onClick={() => void captureAttach()}
                    className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-[13px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors text-left"
                  >
                    <Camera size={14} aria-hidden="true" />
                    <span>{capturing ? '화면 캡처 중…' : '현재 화면 첨부'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-[13px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors text-left"
                  >
                    <Paperclip size={14} aria-hidden="true" />
                    <span>파일 또는 이미지 첨부</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePasteClipboardText()}
                    className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-[13px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors text-left"
                  >
                    <Clipboard size={14} aria-hidden="true" />
                    <span>클립보드 붙여넣기</span>
                  </button>
                  <div className="my-1 border-t border-base-100 dark:border-base-800" />
                  <button
                    type="button"
                    onClick={onToggleWebSearch}
                    className="w-full px-2.5 py-2 rounded-xl flex items-center justify-between text-[13px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5">
                      <Globe size={14} aria-hidden="true" />
                      <span>웹 검색</span>
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        enableWebSearch ? 'text-brand' : 'text-base-400 dark:text-base-500'
                      }`}
                    >
                      {enableWebSearch ? '켜짐' : '꺼짐'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleTerminal}
                    className="w-full px-2.5 py-2 rounded-xl flex items-center justify-between text-[13px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5">
                      <Terminal size={14} aria-hidden="true" />
                      <span>PowerShell 터미널</span>
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        enableTerminal ? 'text-brand' : 'text-base-400 dark:text-base-500'
                      }`}
                    >
                      {enableTerminal ? '켜짐' : '꺼짐'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleComputerUse}
                    className="w-full px-2.5 py-2 rounded-xl flex items-center justify-between text-[13px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5">
                      <MousePointerClick size={14} aria-hidden="true" />
                      <span>마우스 및 화면 제어</span>
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        enableComputerUse ? 'text-brand' : 'text-base-400 dark:text-base-500'
                      }`}
                    >
                      {enableComputerUse ? '켜짐' : '꺼짐'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* 3-Tier Approval Selector */}
            <div ref={approvalRef} className="relative">
              <button
                type="button"
                aria-expanded={approvalOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setPlusOpen(false);
                  setEffortOpen(false);
                  setCompanionOpen(false);
                  setApprovalOpen((v) => !v);
                }}
                className={`h-8 px-2.5 rounded-full flex items-center gap-1.5 text-xs font-medium transition-colors ${
                  settings.approvalMode === 'auto'
                    ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-500/10'
                    : 'text-base-600 dark:text-base-400 hover:bg-base-100 dark:hover:bg-base-800 hover:text-base-900 dark:hover:text-base-100'
                }`}
              >
                {renderApprovalIcon(settings.approvalMode, 13.5)}
                <span>{approvalMeta.label}</span>
              </button>

              {approvalOpen && (
                <div
                  role="menu"
                  className={`absolute ${posLeft} w-72 max-h-[calc(100vh-80px)] overflow-y-auto rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-850 shadow-xl p-1.5 z-50`}
                >
                  <div className="px-2.5 pt-1.5 pb-2 text-xs font-medium text-base-500">
                    Pokat은 어떻게 승인할까요?
                  </div>
                  {APPROVAL_ITEMS.map((item) => {
                    const selected = settings.approvalMode === item.mode;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          onSelectApprovalMode(item.mode);
                          setApprovalOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl flex items-start gap-2.5 text-left transition-colors ${
                          selected
                            ? 'bg-base-100 dark:bg-base-800'
                            : 'hover:bg-base-50 dark:hover:bg-base-800/60'
                        }`}
                      >
                        <span className="mt-0.5 text-base-600 dark:text-base-400 shrink-0">
                          {renderApprovalIcon(item.mode, 14)}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] font-medium text-base-900 dark:text-base-100">
                            {item.label}
                          </span>
                          <span className="block text-[11px] leading-snug text-base-500 dark:text-base-400 mt-0.5">
                            {item.desc}
                          </span>
                        </span>
                        {selected && (
                          <Check size={14} className="mt-0.5 text-brand shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Reasoning Effort Slider Trigger */}
            <div ref={effortRef} className="relative">
              <button
                type="button"
                data-effort-trigger="true"
                aria-expanded={effortOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setPlusOpen(false);
                  setApprovalOpen(false);
                  setCompanionOpen(false);
                  setEffortView('slider');
                  setEffortOpen((v) => !v);
                }}
                className={`h-8 px-2.5 rounded-full flex items-center gap-1.5 text-xs transition-colors ${
                  effortOpen
                    ? 'bg-base-100 dark:bg-base-800'
                    : 'hover:bg-base-100 dark:hover:bg-base-800'
                }`}
              >
                <span className="inline-flex items-baseline gap-1.5 leading-none">
                  <span className="font-medium text-base-800 dark:text-base-200 truncate max-w-[168px] leading-none">
                    {currentModelLabel}
                  </span>
                  <span className="text-xs text-base-400 dark:text-base-500 leading-none">
                    {EFFORT_LABELS[effort]}
                  </span>
                </span>
              </button>

              {effortOpen && (
                <div
                  className={`absolute ${effortPosRight} w-[256px] max-h-[calc(100vh-72px)] overflow-hidden rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-850 shadow-xl p-3 z-50`}
                >
                  {effortView === 'slider' ? (
                    <div key="slider" className="anim-tab flex flex-col items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setEffortView('models')}
                        aria-label="모델 선택 목록 열기"
                        className="group inline-flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl hover:bg-base-100/90 dark:hover:bg-base-800 transition-colors"
                      >
                        <span className="text-[13px] font-semibold text-brand leading-tight">
                          {EFFORT_LABELS[effort]}
                        </span>
                        <span className="inline-flex items-center gap-0.5 text-[11.5px] text-base-500 dark:text-base-400">
                          <span className="truncate max-w-[164px]">{currentModelLabel}</span>
                          <ChevronRight
                            size={11}
                            className="transition-transform group-hover:translate-x-0.5"
                            aria-hidden="true"
                          />
                        </span>
                      </button>

                      <EffortSlider value={effort} onChange={onSelectReasoningEffort} />
                    </div>
                  ) : (
                    renderModelList(
                      effortMenuLayout.listMaxHeight,
                      () => {
                        setEffortView('slider');
                        setEffortOpen(false);
                      },
                      () => setEffortView('slider'),
                    )
                  )}
                </div>
              )}
            </div>

            {/* Circular Send / Stop */}
            {isRunning ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="작업 중단 (Ctrl+Alt+X)"
                className="size-8 rounded-full flex items-center justify-center bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 hover:opacity-90 active:scale-95 transition-[transform,opacity] duration-150 shrink-0"
              >
                <Square size={10} fill="currentColor" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={!text.trim() && !attached && attachedFiles.length === 0}
                aria-label="메시지 전송"
                className="size-8 rounded-full flex items-center justify-center bg-brand text-white hover:bg-[#0066dd] active:scale-95 disabled:bg-brand/45 disabled:text-white/80 transition-[transform,background-color,color,opacity] duration-150 shrink-0"
              >
                <ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ============================
  // EMPTY WELCOME VIEW
  // ============================
  if (messages.length === 0) {
    return (
      <section
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="pokat-home-canvas relative flex-1 min-w-0 flex flex-col items-center justify-center px-6 pt-12 pb-10"
        aria-label="Pokat 시작"
      >
        {isDragOver && (
          <div className="pointer-events-none absolute inset-4 z-50 rounded-3xl border-2 border-dashed border-brand bg-base-0/80 dark:bg-base-900/80 backdrop-blur-sm flex items-center justify-center">
            <span className="text-sm font-medium text-brand">
              파일이나 이미지를 놓아 첨부하세요
            </span>
          </div>
        )}
        <div className="pokat-home-orb" aria-hidden="true" />
        <div className="pokat-home-noise" aria-hidden="true" />

        <div className="relative z-10 w-full flex flex-col items-center">
          <div className="mb-7 anim-msg flex flex-col items-center text-center">
            <PokatMascot
              size={86}
              float
              animateIdle
              trackCursor
              glow
              interactive
              enableSmokeHook
            />
            <h1 className="mt-5 text-[23px] font-medium tracking-[-0.02em] text-base-950 dark:text-base-0">
              {getTimeGreeting()}
            </h1>
          </div>

          {renderComposer('home')}

          <div className="mt-4 w-full">
            {renderBootstrapBanner('max-w-[660px]', true)}
          </div>
        </div>
      </section>
    );
  }

  // ============================
  // SINGLE-STREAM DOT MESSENGER VIEW
  // ============================
  let lastTurnWithContentId: string | null = null;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.kind === 'assistant_turn' && t.content) {
      lastTurnWithContentId = t.id;
      break;
    }
  }
  const lastTurn = turns[turns.length - 1];
  const needsPendingAssistant = isRunning && !pendingApproval && lastTurn?.kind === 'user';

  let headerMascotState: MascotState = 'idle';
  if (status.state === 'error') {
    headerMascotState = 'error';
  } else if (pendingApproval || status.state === 'approval') {
    headerMascotState = 'approval';
  } else if (status.state === 'working') {
    headerMascotState = 'working';
  } else if (status.state === 'loading_model') {
    headerMascotState = 'loading_model';
  } else if (
    lastTurn?.kind === 'assistant_turn' &&
    lastTurn.isStreaming &&
    Boolean(lastTurn.content)
  ) {
    headerMascotState = 'streaming';
  } else if (status.state === 'thinking') {
    headerMascotState = 'thinking';
  }

  return (
    <section
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 flex flex-col bg-base-0 dark:bg-[#131416] overflow-hidden"
      aria-label="대화"
    >
      {isDragOver && (
        <div className="pointer-events-none absolute inset-4 z-50 rounded-3xl border-2 border-dashed border-brand bg-base-0/80 dark:bg-base-900/80 backdrop-blur-sm flex items-center justify-center">
          <span className="text-sm font-medium text-brand">
            파일이나 이미지를 놓아 첨부하세요
          </span>
        </div>
      )}

      {chatSearchOpen && (
        <div className="anim-popover-down absolute top-14 right-4 z-40 w-[284px] rounded-xl border border-base-200 dark:border-base-700 bg-base-0/95 dark:bg-base-850/95 backdrop-blur-md shadow-lg px-2.5 py-1.5 flex items-center gap-1.5">
          <Search size={13} className="text-base-400 shrink-0" aria-hidden="true" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                onCloseChatSearch?.();
              } else if (e.key === 'Enter' && searchMatches.length > 0) {
                e.preventDefault();
                setSearchMatchIdx((prev) =>
                  e.shiftKey
                    ? (prev - 1 + searchMatches.length) % searchMatches.length
                    : (prev + 1) % searchMatches.length,
                );
              }
            }}
            placeholder="대화 내용 검색"
            aria-label="대화 내용 검색"
            className="no-focus-ring flex-1 min-w-0 bg-transparent text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
          />
          {searchQuery.trim() && (
            <span className="text-[11px] text-base-400 tabular shrink-0">
              {searchMatches.length === 0
                ? '0 / 0'
                : `${Math.min(searchMatchIdx, searchMatches.length - 1) + 1} / ${searchMatches.length}`}
            </span>
          )}
          <button
            type="button"
            disabled={searchMatches.length === 0}
            onClick={() =>
              setSearchMatchIdx((prev) => (prev - 1 + searchMatches.length) % searchMatches.length)
            }
            aria-label="이전 검색 결과"
            className="size-6 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-800 disabled:opacity-30"
          >
            <ChevronUp size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={searchMatches.length === 0}
            onClick={() => setSearchMatchIdx((prev) => (prev + 1) % searchMatches.length)}
            aria-label="다음 검색 결과"
            className="size-6 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-800 disabled:opacity-30"
          >
            <ChevronDown size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              onCloseChatSearch?.();
            }}
            aria-label="대화 검색 닫기"
            className="size-6 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-800"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}
      {/* Top fade behind floating mascot */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 inset-x-0 h-[108px] z-20 bg-gradient-to-b from-base-0 from-55% via-base-0/95 via-78% to-transparent dark:from-[#131416] dark:from-55% dark:via-[#131416]/95 dark:via-78% dark:to-transparent"
      />

      {/* Floating top-center interactive 3D mascot + quiet borderless label */}
      <div
        ref={companionRef}
        className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center"
      >
        <div className="pointer-events-auto">
          <PokatMascot
            size={48}
            state={
              dotPaused && headerMascotState === 'idle'
                ? 'loading_model'
                : headerMascotState
            }
            animateIdle
            trackCursor
            glow
            interactive
            enableSmokeHook
          />
        </div>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setPlusOpen(false);
            setApprovalOpen(false);
            setEffortOpen(false);
            setCompanionView('controls');
            setCompanionOpen((v) => !v);
          }}
          aria-expanded={companionOpen}
          aria-label="Pokat 빠른 설정"
          className="pointer-events-auto mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[12px] text-base-600 dark:text-base-400 hover:text-base-950 dark:hover:text-base-100 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] max-w-[280px] transition-colors focus-visible:outline-2 focus-visible:outline-brand"
        >
          {isRunning ? (
            <>
              <span className="size-1.5 rounded-full bg-brand animate-pulse shrink-0" aria-hidden="true" />
              <span className="thinking-shimmer font-medium truncate">{status.text}</span>
            </>
          ) : (
            <>
              <span className="font-medium text-base-900 dark:text-base-100 shrink-0">
                Pokat
              </span>
              {dotPaused && (
                <span className="text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                  일시 중지됨
                </span>
              )}
              <ChevronDown
                size={11.5}
                className={`text-base-400 shrink-0 transition-transform duration-150 ${
                  companionOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </>
          )}
        </button>

        {companionOpen && (
          <div className="pointer-events-auto anim-popover-down absolute top-full left-1/2 -translate-x-1/2 mt-2 w-[272px] rounded-2xl border border-base-200 dark:border-base-700/85 bg-base-0 dark:bg-base-900 shadow-2xl overflow-hidden z-50">
            {companionView === 'controls' ? (
              <div className="anim-tab">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-base-100 dark:border-base-800">
                  <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] text-base-500 dark:text-base-400">
                    <Cpu size={12} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{backendBadge}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCompanionOpen(false);
                      onOpenInspector();
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-base-600 hover:text-base-900 hover:bg-base-100 dark:text-base-300 dark:hover:text-base-100 dark:hover:bg-base-800 shrink-0 transition-colors"
                  >
                    <PanelRight size={12} aria-hidden="true" />
                    <span>PC 패널</span>
                  </button>
                </div>

                <div className="px-2 py-2 border-b border-base-100 dark:border-base-800 space-y-2">
                  <button
                    type="button"
                    onClick={() => setCompanionView('models')}
                    className="w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-base-100 dark:hover:bg-base-800/80 transition-colors text-left"
                  >
                    <span className="text-base-500 dark:text-base-400 shrink-0">모델</span>
                    <span className="inline-flex items-center gap-1 min-w-0">
                      <span className="font-medium text-base-900 dark:text-base-100 truncate">
                        {currentModelLabel}
                      </span>
                      <ChevronRight size={13} className="text-base-400 shrink-0" aria-hidden="true" />
                    </span>
                  </button>

                  <div className="px-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-base-500 dark:text-base-400">
                        Reasoning effort
                      </span>
                      <span className="text-[11px] font-semibold text-brand">
                        {EFFORT_LABELS[effort]}
                      </span>
                    </div>
                    <EffortSlider value={effort} onChange={onSelectReasoningEffort} />
                  </div>
                </div>

                <div className="p-1.5 space-y-0.5">
                  {onToggleDotPaused && (
                    <div className="px-2 py-1.5 rounded-lg flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="block text-xs font-medium text-base-800 dark:text-base-100">
                          백그라운드 실행
                        </span>
                        <span className="block text-[10.5px] text-base-400 dark:text-base-500 tabular">
                          {dotPaused
                            ? '일시 중지됨'
                            : `예약 ${activeScheduleCount}개, 새 알림 ${unreadActivityCount}건`}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!dotPaused}
                        aria-label="백그라운드 실행 전환"
                        onClick={() => onToggleDotPaused(!dotPaused)}
                        className={`relative w-8 h-[18px] rounded-full transition-colors shrink-0 ${
                          dotPaused
                            ? 'bg-base-300 dark:bg-base-700'
                            : 'bg-brand'
                        }`}
                      >
                        <span
                          className={`block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                            dotPaused ? 'translate-x-0.5' : 'translate-x-[16px]'
                          }`}
                        />
                      </button>
                    </div>
                  )}

                  {onOpenDotActivity && (
                    <button
                      type="button"
                      onClick={() => {
                        setCompanionOpen(false);
                        onOpenDotActivity('tasks');
                      }}
                      className="w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800/80 transition-colors text-left"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Bookmark size={13.5} className="text-base-500 shrink-0" aria-hidden="true" />
                        <span>Pokat 허브 열기</span>
                        {unreadActivityCount > 0 && (
                          <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-brand text-white text-[10px] font-semibold inline-flex items-center justify-center tabular">
                            {unreadActivityCount}
                          </span>
                        )}
                      </span>
                      <span className="text-[10.5px] font-mono text-base-400 shrink-0">
                        Ctrl+Alt+U
                      </span>
                    </button>
                  )}

                  {onOpenCommandPalette && (
                    <button
                      type="button"
                      onClick={() => {
                        setCompanionOpen(false);
                        onOpenCommandPalette();
                      }}
                      className="w-full px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800/80 transition-colors text-left"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Search size={13.5} className="text-base-500 shrink-0" aria-hidden="true" />
                        <span>빠른 명령</span>
                      </span>
                      <span className="text-[10.5px] font-mono text-base-400 shrink-0">
                        Ctrl+K
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setCompanionOpen(false);
                      onOpenSettings();
                    }}
                    className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-xs text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800/80 transition-colors text-left"
                  >
                    <Settings size={13.5} className="text-base-500 shrink-0" aria-hidden="true" />
                    <span>설정</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-2.5">
                {renderModelList(
                  240,
                  () => {
                    setCompanionView('controls');
                    setCompanionOpen(false);
                  },
                  () => setCompanionView('controls'),
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Continuous messenger stream */}
      <div
        ref={chatScrollRef}
        onWheel={(e) => {
          if (e.deltaY < 0) chatStickRef.current = false;
        }}
        onPointerDown={() => {
          chatDraggingRef.current = true;
        }}
        onScroll={() => {
          if (chatProgScrollRef.current) return;
          const el = chatScrollRef.current;
          if (!el) return;
          const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
          chatStickRef.current = dist <= 24;
          setShowScrollDown(dist > 140);
        }}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
        onClick={handleMarkdownClick}
      >
        <div className="max-w-[740px] mx-auto w-full min-w-0 px-6 pt-[118px] pb-8 space-y-5">
          {turns.map((turn, idx) => {
            const prevTurn = idx > 0 ? turns[idx - 1] : null;
            const showDateDivider =
              !prevTurn || !isSameCalendarDay(prevTurn.timestamp, turn.timestamp);
            const showTimeDivider =
              Boolean(prevTurn) &&
              !showDateDivider &&
              turn.timestamp - prevTurn!.timestamp >= 5 * 60_000;

            const dividerNode = showDateDivider ? (
              <div className="py-2 flex justify-center">
                <span className="px-3 py-0.5 rounded-full text-[11px] font-medium text-base-500 dark:text-base-400 bg-base-100/80 dark:bg-base-850/80">
                  {formatDateDivider(turn.timestamp)}
                </span>
              </div>
            ) : showTimeDivider ? (
              <div className="py-1 flex justify-center">
                <span className="text-[11px] text-base-400 dark:text-base-500 tabular">
                  {formatTime(turn.timestamp)}
                </span>
              </div>
            ) : null;

            if (turn.kind === 'user') {
              const m = turn.message;
              if (m.source === 'schedule' || m.source === 'proactive') {
                return (
                  <React.Fragment key={turn.id}>
                    {dividerNode}
                    <div className="anim-msg flex flex-col items-start gap-1 py-0.5">
                      <div className="inline-flex items-center gap-1.5 text-[11.5px] text-base-500 dark:text-base-400">
                        <Bell size={12} aria-hidden="true" />
                        <span>
                          {m.source === 'schedule'
                            ? `예약 실행 (${m.sourceLabel || '자동 작업'})`
                            : `자동 알림 (${m.sourceLabel || '정기 점검'})`}
                        </span>
                      </div>
                      <p className="ps-4 text-xs text-base-500 dark:text-base-400">
                        {m.content}
                      </p>
                    </div>
                  </React.Fragment>
                );
              }
              return (
                <React.Fragment key={turn.id}>
                  {dividerNode}
                  <div
                    data-turn-id={turn.id}
                    className="anim-msg group flex flex-col items-end gap-1 w-full min-w-0"
                  >
                    {m.imageBase64 && (
                      <img
                        src={`data:${m.imageMimeType ?? 'image/jpeg'};base64,${m.imageBase64}`}
                        alt="사용자가 첨부한 화면"
                        className="max-w-[240px] max-h-[150px] object-cover rounded-2xl border border-base-200 dark:border-base-800"
                      />
                    )}
                    {m.replyTo && (
                      <div className="max-w-[72%] inline-flex items-center gap-1 pe-1 text-[11px] text-base-500 dark:text-base-400">
                        <Reply size={10.5} className="shrink-0 opacity-75" aria-hidden="true" />
                        <span className="truncate">{m.replyTo.excerpt}</span>
                      </div>
                    )}
                    <div
                      className={`rounded-[20px] rounded-br-[6px] px-4 py-2.5 bg-[#1d64f2] dark:bg-[#1e4fd6] text-white max-w-[78%] text-[14.5px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                        activeSearchId === turn.id ? 'ring-2 ring-brand/60 ring-offset-2 ring-offset-base-0 dark:ring-offset-[#131416]' : ''
                      }`}
                    >
                      {m.content}
                    </div>
                    <div className="hover-reveal pe-1 flex items-center gap-1.5 text-base-400 dark:text-base-500">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTarget({
                            id: m.id,
                            role: 'user',
                            excerpt: makeReplyExcerpt(m.content),
                          });
                          textareaRef.current?.focus();
                        }}
                        aria-label="이 메시지에 답장"
                        className="size-5.5 rounded-md flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-base-900 dark:hover:text-white transition-colors"
                      >
                        <Reply size={11.5} aria-hidden="true" />
                      </button>
                      <span className="text-[10.5px] tabular">
                        {formatTime(m.createdAt)}
                      </span>
                    </div>
                  </div>
                </React.Fragment>
              );
            }

            const isLastTurn = idx === turns.length - 1;
            const turnIsRunning =
              turn.isStreaming ||
              Boolean(turn.activeTool) ||
              (isLastTurn && isRunning && !pendingApproval);
            const showActivity = turn.steps.length > 0 || turnIsRunning;
            const isLatestWithContent = turn.id === lastTurnWithContentId;

            return (
              <React.Fragment key={turn.id}>
                {dividerNode}
                <div data-turn-id={turn.id} className="anim-msg group flex flex-col items-start w-full min-w-0">
                  <div className="flex flex-col items-start w-full min-w-0">
                    {turn.source === 'proactive' && (
                      <div className="mb-1.5 inline-flex items-center gap-1 ps-1 text-[11px] text-base-500 dark:text-base-400">
                        <Bell size={11} aria-hidden="true" />
                        <span>자동 알림 ({turn.sourceLabel || 'PC 상태'})</span>
                      </div>
                    )}
                    {showActivity && (
                      <TurnActivity
                        steps={turn.steps}
                        isRunning={turnIsRunning}
                        loadingModel={isLastTurn && status.state === 'loading_model'}
                        isInstant={effort === 'instant'}
                        activeTool={turn.activeTool}
                        totalThinkingMs={turn.totalThinkingMs}
                        defaultOpen={smokeExpandActivity}
                      />
                    )}

                    {turn.content ? (
                      <div
                        className={`chat-bubble-ai ${
                          hasRichMarkdownBlock(turn.content) ? 'w-full' : 'w-fit max-w-[min(86%,600px)]'
                        } min-w-0 max-w-full rounded-[20px] rounded-bl-[6px] px-4 py-3 text-base-900 dark:text-base-100 ${
                          activeSearchId === turn.id ? 'ring-2 ring-brand/55' : ''
                        }`}
                      >
                        <div className="markdown-prose">
                          <div
                            className="markdown-prose-body min-w-0 w-full"
                            dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(turn.content) }}
                          />
                          {turn.isStreaming && <span className="stream-caret" aria-hidden="true" />}
                        </div>
                      </div>
                    ) : turnIsRunning && !turn.activeTool ? (
                      <div
                        className="inline-flex items-center gap-1.5 rounded-[20px] rounded-bl-[6px] px-4 py-3.5 bg-[#f2f3f5] dark:bg-[#202124]"
                        aria-label="답변 작성 중"
                      >
                        <span className="pokat-typing-dot" />
                        <span className="pokat-typing-dot" />
                        <span className="pokat-typing-dot" />
                      </div>
                    ) : null}

                    {turn.autonomousUpdates.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {turn.autonomousUpdates.map((chip, cIdx) => (
                          <button
                            key={`${chip.kind}_${cIdx}`}
                            type="button"
                            onClick={() => onOpenDotActivity?.(chip.tab)}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] text-base-500 dark:text-base-400 bg-black/[0.035] dark:bg-white/[0.05] hover:bg-black/[0.07] dark:hover:bg-white/[0.09] hover:text-base-900 dark:hover:text-base-100 transition-colors"
                          >
                            <Check size={11} className="shrink-0 opacity-70" aria-hidden="true" />
                            <span>{chip.label}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {turn.errorText && (
                      <div
                        role="alert"
                        className="mt-1.5 rounded-[20px] rounded-bl-[6px] border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/35 px-4 py-2.5 text-sm text-red-700 dark:text-red-300"
                      >
                        {turn.errorText}
                      </div>
                    )}

                    {turn.stoppedAfterSec && (
                      <div className="mt-1 ps-1 text-[11px] text-base-400 tabular">
                        내가 {turn.stoppedAfterSec}초 후에 중지함
                      </div>
                    )}

                    {!turnIsRunning && turn.content && turn.finalMessage && (
                      <div
                        className={`mt-1.5 flex items-center gap-1 text-base-400 transition-opacity ${
                          isLatestWithContent ? 'opacity-100' : 'hover-reveal'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTarget({
                              id: turn.finalMessage!.id,
                              role: 'assistant',
                              excerpt: makeReplyExcerpt(turn.content),
                            });
                            textareaRef.current?.focus();
                          }}
                          aria-label="이 답변에 답장"
                          className="size-6.5 rounded-lg flex items-center justify-center hover:bg-black/[0.05] hover:text-base-900 dark:hover:bg-white/[0.08] dark:hover:text-base-100 transition-colors"
                        >
                          <Reply size={12.5} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(turn.finalMessage!.id, turn.content)}
                          aria-label="응답 복사"
                          className="size-6.5 rounded-lg flex items-center justify-center hover:bg-black/[0.05] hover:text-base-900 dark:hover:bg-white/[0.08] dark:hover:text-base-100 transition-colors"
                        >
                          {copiedMsgId === turn.finalMessage.id ? (
                            <Check size={12.5} aria-hidden="true" />
                          ) : (
                            <Copy size={12.5} aria-hidden="true" />
                          )}
                        </button>
                        {isLatestWithContent && !isRunning && (
                          <button
                            type="button"
                            onClick={onRegenerateLast}
                            aria-label="다시 생성"
                            className="size-6.5 rounded-lg flex items-center justify-center hover:bg-black/[0.05] hover:text-base-900 dark:hover:bg-white/[0.08] dark:hover:text-base-100 transition-colors"
                          >
                            <RotateCw size={12} aria-hidden="true" />
                          </button>
                        )}
                        <span className="ms-0.5 text-[10.5px] text-base-400 dark:text-base-500 tabular">
                          {formatTime(turn.finalMessage.createdAt)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })}

          {needsPendingAssistant && (
            <div className="anim-msg flex flex-col items-start">
              <TurnActivity
                steps={[]}
                isRunning
                loadingModel={status.state === 'loading_model'}
                isInstant={effort === 'instant'}
              />
              <div
                className="inline-flex items-center gap-1.5 rounded-[20px] rounded-bl-[6px] px-4 py-3.5 bg-[#f2f3f5] dark:bg-[#202124]"
                aria-label="답변 작성 중"
              >
                <span className="pokat-typing-dot" />
                <span className="pokat-typing-dot" />
                <span className="pokat-typing-dot" />
              </div>
            </div>
          )}

          {pendingApproval && (
            <div className="max-w-[88%]">
              <ApprovalCard request={pendingApproval} onDecision={onApprovalDecision} />
            </div>
          )}
        </div>
      </div>

      {/* Bottom fade + floating composer */}
      <div className="relative shrink-0 px-4 pb-4 pt-2 bg-gradient-to-t from-base-0 via-base-0/95 to-transparent dark:from-[#131416] dark:via-[#131416]/95 dark:to-transparent space-y-2">
        {showScrollDown && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="맨 아래로 이동"
            className="absolute -top-10 left-1/2 -translate-x-1/2 z-30 size-8 rounded-full flex items-center justify-center border border-base-200 dark:border-base-700 bg-base-0/92 dark:bg-base-850/92 text-base-700 dark:text-base-200 shadow-md backdrop-blur-md hover:bg-base-100 dark:hover:bg-base-800 transition-colors"
          >
            <ArrowDown size={15} aria-hidden="true" />
          </button>
        )}

        {renderBootstrapBanner('max-w-[740px]', false)}
        {renderComposer('chat')}
      </div>
    </section>
  );
};
