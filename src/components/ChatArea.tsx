import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Cpu,
  Globe,
  MousePointerClick,
  Plus,
  RotateCw,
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
  onSend: (text: string, attachScreen?: { base64: string; mimeType: string } | null) => void;
  onStop: () => void;
  onApprovalDecision: (decision: 'approve' | 'approve_session' | 'deny') => void;
}

const OTHER_PROVIDERS: ProviderId[] = ['lmstudio', 'gemini', 'openai'];
const PRESET_OLLAMA_MODELS = ['pebble-mini', 'pebble-lite', 'pebble-pro', 'pebble-ultra'];

const PokatHomeLogo: React.FC = () => (
  <svg
    viewBox="0 0 418 116"
    width={166}
    height={46}
    fill="none"
    aria-label="Pokat"
    className="pokat-home-lockup select-none overflow-visible"
  >
    <defs>
      <mask id="pokat-home-eyes-cutout">
        <rect x="0" y="0" width="133" height="116" fill="white" />
        <path
          d="M53.2357 51.4191C51.4677 51.5907 50.1733 53.1627 50.3447 54.9307L51.2486 64.2443C51.4203 66.0125 52.993 67.3069 54.7612 67.1353C56.5292 66.9636 57.8238 65.3909 57.6521 63.6228L56.7482 54.3091C56.5763 52.5413 55.0037 51.2476 53.2357 51.4191Z"
          fill="black"
          className="pokat-mascot-eye-l pokat-e-blink"
          style={{ transformOrigin: '54px 59px' }}
        />
        <path
          d="M78.2656 48.9897C76.4978 49.1616 75.2041 50.7333 75.3755 52.5012L76.2795 61.8148C76.4511 63.5828 78.023 64.8773 79.791 64.7059C81.5591 64.5343 82.8536 62.9616 82.682 61.1934L81.778 51.8798C81.6062 50.1118 80.0336 48.8181 78.2656 48.9897Z"
          fill="black"
          className="pokat-mascot-eye-r pokat-e-blink"
          style={{ transformOrigin: '79px 57px' }}
        />
      </mask>
    </defs>
    <g
      className="pokat-mascot-body pokat-m-float"
      style={{ transformOrigin: '66.5px 60px' }}
    >
      <path
        d="M61.4573 5.96501C89.9798 3.19681 110.002 21.8188 115.811 45.3456C124.056 51.5963 130.199 60.4012 129.357 69.8842C129.097 79.3105 121.455 85.34 113.492 81.9998C109.779 98.2247 98.4597 108.725 84.9022 108.278C78.4428 108.318 75.2494 105.69 71.1749 106.085C67.1003 106.481 64.472 109.674 58.1256 110.877C44.9069 113.923 31.7789 105.796 25.0146 90.5874C17.8429 95.3965 9.18534 90.949 7.11704 81.7487C4.46682 72.6048 8.80137 62.7828 15.6905 55.0633C16.8667 30.8584 32.9346 8.73341 61.4573 5.96501Z"
        fill="#FFFFFF"
        mask="url(#pokat-home-eyes-cutout)"
      />
    </g>
    <g transform="translate(146, 15.5)">
      <path d="M53.9368 28.5981C53.9368 32.6079 53.012 36.3907 51.1623 39.9466C49.3126 43.5024 46.3531 46.4152 42.2838 48.6849C38.2145 50.879 32.9984 51.976 26.6355 51.976H12.6518V83.9786H0V5.1068H26.6355C32.5545 5.1068 37.5486 6.16599 41.6179 8.28437C45.7612 10.3271 48.8317 13.1264 50.8294 16.6822C52.901 20.2381 53.9368 24.2101 53.9368 28.5981ZM26.6355 41.4219C31.4447 41.4219 35.033 40.3249 37.4006 38.1308C39.7682 35.8611 40.952 32.6836 40.952 28.5981C40.952 19.9733 36.1799 15.6609 26.6355 15.6609H12.6518V41.4219H26.6355Z" fill="#FFFFFF" />
      <path d="M84.7592 85C78.9882 85 73.7721 83.676 69.1109 81.028C64.4497 78.3044 60.7873 74.5216 58.1238 69.6796C55.4602 64.7619 54.1284 59.0877 54.1284 52.6569C54.1284 46.3017 55.4972 40.6653 58.2347 35.7477C60.9723 30.83 64.7086 27.0472 69.4438 24.3992C74.179 21.7512 79.4691 20.4272 85.3141 20.4272C91.1591 20.4272 96.4492 21.7512 101.184 24.3992C105.92 27.0472 109.656 30.83 112.394 35.7477C115.131 40.6653 116.5 46.3017 116.5 52.6569C116.5 59.012 115.094 64.6484 112.283 69.5661C109.471 74.4838 105.624 78.3044 100.741 81.028C95.9313 83.676 90.6042 85 84.7592 85ZM84.7592 73.765C88.0147 73.765 91.0482 72.9706 93.8597 71.3818C96.7452 69.7931 99.0758 67.4099 100.852 64.2323C102.627 61.0547 103.515 57.1963 103.515 52.6569C103.515 48.1175 102.664 44.2968 100.962 41.1949C99.2608 38.0174 97.0042 35.6342 94.1926 34.0454C91.3811 32.4566 88.3476 31.6622 85.0922 31.6622C81.8367 31.6622 78.8032 32.4566 75.9917 34.0454C73.2542 35.6342 71.0716 38.0174 69.4438 41.1949C67.8161 44.2968 67.0023 48.1175 67.0023 52.6569C67.0023 59.3903 68.667 64.6106 71.9964 68.3178C75.3998 71.9493 79.6541 73.765 84.7592 73.765Z" fill="#FFFFFF" />
      <path d="M145.432 52.7704L173.621 83.9786H156.53L133.89 57.0828V83.9786H121.238V0H133.89V48.7984L156.086 21.4486H173.621L145.432 52.7704Z" fill="#FFFFFF" />
      <path d="M170.704 52.4299C170.704 46.1504 171.962 40.5897 174.477 35.7477C177.067 30.9057 180.544 27.1607 184.909 24.5127C189.349 21.7891 194.232 20.4272 199.559 20.4272C204.368 20.4272 208.548 21.4108 212.1 23.3778C215.725 25.2692 218.611 27.6524 220.756 30.5274V21.4486H233.519V83.9786H220.756V74.6729C218.611 77.6235 215.688 80.0823 211.989 82.0494C208.289 84.0165 204.072 85 199.337 85C194.084 85 189.275 83.6382 184.909 80.9146C180.544 78.1153 177.067 74.2568 174.477 69.3391C171.962 64.3458 170.704 58.7094 170.704 52.4299ZM220.756 52.6569C220.756 48.3445 219.868 44.5995 218.093 41.4219C216.391 38.2443 214.134 35.8233 211.323 34.1589C208.511 32.4944 205.478 31.6622 202.222 31.6622C198.967 31.6622 195.933 32.4944 193.122 34.1589C190.31 35.7477 188.017 38.1308 186.241 41.3084C184.539 44.4103 183.689 48.1175 183.689 52.4299C183.689 56.7423 184.539 60.5251 186.241 63.7784C188.017 67.0316 190.31 69.5283 193.122 71.2684C196.007 72.9328 199.041 73.765 202.222 73.765C205.478 73.765 208.511 72.9328 211.323 71.2684C214.134 69.6039 216.391 67.1829 218.093 64.0053C219.868 60.7521 220.756 56.9693 220.756 52.6569Z" fill="#FFFFFF" />
      <path d="M257.129 32.0027V66.6155C257.129 68.9608 257.646 70.6631 258.682 71.7223C259.792 72.7058 261.642 73.1976 264.231 73.1976H272V83.9786H262.012C256.315 83.9786 251.949 82.6168 248.916 79.8932C245.882 77.1696 244.366 72.7437 244.366 66.6155V32.0027H237.152V21.4486H244.366V5.9012H257.129V21.4486H272V32.0027H257.129Z" fill="#FFFFFF" />
    </g>
  </svg>
);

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

function renderApprovalIcon(mode: ApprovalMode, size = 14) {
  if (mode === 'ask') return <Shield size={size} aria-hidden="true" />;
  if (mode === 'auto') return <ShieldAlert size={size} aria-hidden="true" />;
  return <ShieldCheck size={size} aria-hidden="true" />;
}

type GroupedTurn =
  | { kind: 'user'; id: string; message: ChatMessage }
  | {
      kind: 'assistant_turn';
      id: string;
      steps: ActivityStep[];
      content: string;
      finalMessage: ChatMessage | null;
      totalThinkingMs: number;
      isStreaming: boolean;
      activeTool: ToolResult | null;
      errorText?: string;
      stoppedAfterSec?: number;
    };

function groupMessagesIntoTurns(messages: ChatMessage[]): GroupedTurn[] {
  const turns: GroupedTurn[] = [];
  let i = 0;
  while (i < messages.length) {
    const m = messages[i];
    if (m.role === 'user') {
      turns.push({ kind: 'user', id: m.id, message: m });
      i += 1;
      continue;
    }

    const startId = m.id;
    const steps: ActivityStep[] = [];
    let content = '';
    let finalMessage: ChatMessage | null = null;
    let totalThinkingMs = 0;
    let isStreaming = false;
    let activeTool: ToolResult | null = null;
    let errorText: string | undefined;
    let stoppedAfterSec: number | undefined;
    let pendingContentMsg: ChatMessage | null = null;

    while (i < messages.length && messages[i].role !== 'user') {
      const cur = messages[i];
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
      steps,
      content,
      finalMessage,
      totalThinkingMs,
      isStreaming,
      activeTool,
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
  localEngineStatus,
  ollamaStatus,
  ollamaProgress,
  pendingApproval,
  enableTerminal,
  enableComputerUse,
  enableWebSearch,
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
  onSend,
  onStop,
  onApprovalDecision,
}) => {
  const [text, setText] = useState('');
  const [attached, setAttached] = useState<{ base64: string; mimeType: string } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [effortView, setEffortView] = useState<'slider' | 'models'>('slider');
  const [effortMenuLayout, setEffortMenuLayout] = useState<{
    openUp: boolean;
    listMaxHeight: number;
  }>({ openUp: false, listMaxHeight: 220 });
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [smokeExpandActivity, setSmokeExpandActivity] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatStickRef = useRef(true);
  const chatDraggingRef = useRef(false);
  const chatProgScrollRef = useRef(false);
  const prevUserCountRef = useRef(0);
  const plusRef = useRef<HTMLDivElement>(null);
  const approvalRef = useRef<HTMLDivElement>(null);
  const effortRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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
      ? installedLocal.some(
          (m) => normalizeModelId(m) === normalizeModelId(currentModel),
        )
      : Boolean(
          ollamaStatus?.running &&
            installedOllama.some((m) => {
              const ml = m.toLowerCase();
              const tl = currentModel.toLowerCase();
              return ml === tl || ml === `${tl}:latest` || ml.replace(/:latest$/, '') === tl;
            }),
        );

  const currentModelLabel = formatModelDisplayName(currentModel);

  const turns = useMemo(() => groupMessagesIntoTurns(messages), [messages]);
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
        chatStickRef.current = dist <= 20;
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
    requestAnimationFrame(() => {
      chatProgScrollRef.current = false;
    });
  }, [messages, pendingApproval, status.state, userMsgCount]);

  useEffect(() => {
    window.__pokatSmokeOpenEffort = (open: boolean) => {
      setPlusOpen(false);
      setApprovalOpen(false);
      setEffortView('slider');
      setEffortOpen(open);
    };
    window.__pokatSmokeExpandActivity = (open: boolean) => {
      setSmokeExpandActivity(open);
    };
    return () => {
      delete window.__pokatSmokeOpenEffort;
      delete window.__pokatSmokeExpandActivity;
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
    };
    const closeEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlusOpen(false);
        setApprovalOpen(false);
        setEffortOpen(false);
        setEffortView('slider');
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

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && !attached) || isRunning) return;
    onSend(trimmed || '첨부된 화면을 확인하고 도와줘.', attached);
    setText('');
    setAttached(null);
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

  const renderComposer = (placement: 'home' | 'chat') => {
    const isHome = placement === 'home';
    const posLeft = isHome ? 'top-full left-0 mt-2 anim-popover-down' : 'bottom-full left-0 mb-2 anim-popover-up';
    const effortPosRight = effortMenuLayout.openUp
      ? 'bottom-full right-0 mb-2 anim-popover-up'
      : 'top-full right-0 mt-2 anim-popover-down';

    return (
      <div
        className={
          isHome
            ? 'relative z-30 max-w-[660px] w-full mx-auto rounded-[28px] border border-white/85 dark:border-white/10 bg-white/88 dark:bg-base-900/82 backdrop-blur-xl shadow-[0_14px_42px_-12px_rgba(0,90,210,0.18)] dark:shadow-[0_14px_42px_-10px_rgba(0,0,0,0.5)] px-5 pt-4 pb-3 min-h-[104px] flex flex-col justify-between transition-[border-color,box-shadow] duration-150 focus-within:bg-white/95 dark:focus-within:bg-base-900/90'
            : 'relative z-20 max-w-[740px] w-full mx-auto rounded-3xl border border-base-200/85 dark:border-base-800/80 bg-base-0 dark:bg-base-850/65 shadow-[0_2px_10px_rgba(0,0,0,0.03),0_8px_28px_-8px_rgba(0,0,0,0.07)] dark:shadow-[0_8px_28px_-6px_rgba(0,0,0,0.4)] px-3.5 pt-3 pb-2 transition-[border-color,box-shadow] duration-150 focus-within:border-base-300 dark:focus-within:border-base-700'
        }
      >
        {attached && (
          <div className="mb-2 flex items-center gap-2">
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
          </div>
        )}

        <textarea
          ref={textareaRef}
          autoFocus={placement === 'home'}
          name="chatComposer"
          autoComplete="off"
          aria-label="작업 입력"
          rows={1}
          placeholder="무엇이든 물어보거나 Windows 작업을 시켜보세요"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(160, e.target.scrollHeight)}px`;
          }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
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
                  <span className="font-medium text-base-800 dark:text-base-200 truncate max-w-[180px] leading-none">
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
                          <ChevronRight size={11} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </span>
                      </button>

                      <EffortSlider value={effort} onChange={onSelectReasoningEffort} />
                    </div>
                  ) : (
                    <div key="models" className="anim-tab space-y-0.5">
                      <div className="flex items-center gap-1.5 pb-1.5 mb-1 border-b border-base-100 dark:border-base-800">
                        <button
                          type="button"
                          onClick={() => setEffortView('slider')}
                          className="size-6 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-800"
                          aria-label="추론 강도로 돌아가기"
                        >
                          <ChevronLeft size={14} aria-hidden="true" />
                        </button>
                        <span className="text-xs font-medium text-base-700 dark:text-base-300">
                          모델 선택
                        </span>
                      </div>
                      <div
                        style={{ maxHeight: effortMenuLayout.listMaxHeight }}
                        className="overflow-y-auto space-y-0.5 pr-0.5"
                      >
                        <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-base-400">
                          Pokat 내장 AI
                        </div>
                        {localChoices.map((m) => {
                          const selected =
                            settings.provider === 'local' &&
                            normalizeModelId(currentModel) === normalizeModelId(m);
                          return (
                            <button
                              key={`local_${m}`}
                              type="button"
                              onClick={() => {
                                onSelectLocalModel(m);
                                setEffortView('slider');
                                setEffortOpen(false);
                              }}
                              className={`w-full px-2 py-1.5 rounded-xl flex items-center justify-between text-xs transition-colors text-left ${
                                selected
                                  ? 'bg-base-100 dark:bg-base-800 font-medium text-base-900 dark:text-base-0'
                                  : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/60'
                              }`}
                            >
                              <span className="truncate">{formatModelDisplayName(m)}</span>
                              {selected && <Check size={12} className="text-brand shrink-0" aria-hidden="true" />}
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
                              const selected =
                                settings.provider === 'ollama' &&
                                normalizeModelId(currentModel) === normalizeModelId(m);
                              return (
                                <button
                                  key={`ollama_${m}`}
                                  type="button"
                                  onClick={() => {
                                    onSelectOllamaModel(m);
                                    setEffortView('slider');
                                    setEffortOpen(false);
                                  }}
                                  className={`w-full px-2 py-1.5 rounded-xl flex items-center justify-between text-xs transition-colors text-left ${
                                    selected
                                      ? 'bg-base-100 dark:bg-base-800 font-medium text-base-900 dark:text-base-0'
                                      : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/60'
                                  }`}
                                >
                                  <span className="truncate">{formatModelDisplayName(m)}</span>
                                  {selected && <Check size={12} className="text-brand shrink-0" aria-hidden="true" />}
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
                                setEffortView('slider');
                                setEffortOpen(false);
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
                        !activeModelInstalled && (
                          <>
                            <div className="my-1 border-t border-base-100 dark:border-base-800" />
                            <button
                              type="button"
                              onClick={() => {
                                setEffortOpen(false);
                                setEffortView('slider');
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
                          setEffortOpen(false);
                          setEffortView('slider');
                          onOpenSettings();
                        }}
                        className="w-full px-2 py-1.5 rounded-xl text-xs text-base-500 hover:bg-base-50 dark:hover:bg-base-800/60 text-left"
                      >
                        설정에서 모델 관리
                      </button>
                    </div>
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
                disabled={!text.trim() && !attached}
                aria-label="메시지 전송"
                className={
                  isHome
                    ? 'size-8 rounded-full flex items-center justify-center bg-[#5BA4FF] text-white hover:bg-[#0077FF] active:scale-95 disabled:bg-[#5BA4FF]/70 disabled:text-white/80 transition-[transform,background-color,color,opacity] duration-150 shrink-0'
                    : 'size-8 rounded-full flex items-center justify-center bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 hover:opacity-90 active:scale-95 disabled:bg-base-100 disabled:text-base-400 dark:disabled:bg-base-800 dark:disabled:text-base-600 transition-[transform,background-color,color,opacity] duration-150 shrink-0'
                }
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
  // FIGMA HOME / EMPTY VIEW
  // ============================
  if (messages.length === 0) {
    const progressRatio = Math.max(0.03, Math.min(1, (ollamaProgress?.percent ?? 0) / 100));

    return (
      <section
        className="pokat-home-canvas flex-1 min-w-0 flex flex-col items-center justify-center px-6 pb-8"
        aria-label="새 채팅"
      >
        <div className="pokat-home-orb" aria-hidden="true" />
        <div className="pokat-home-noise" aria-hidden="true" />

        <div className="relative z-10 w-full flex flex-col items-center">
          <div className="mb-7 anim-msg">
            <PokatHomeLogo />
          </div>

          {renderComposer('home')}

          {(settings.provider === 'local' || settings.provider === 'ollama') &&
            isBootstrapping &&
            ollamaProgress && (
            <div
              aria-live="polite"
              className="relative z-10 mt-4 w-full max-w-[660px] rounded-2xl border border-white/70 dark:border-base-800 bg-white/80 dark:bg-base-900/80 backdrop-blur-md px-4 py-2.5 space-y-2 shadow-sm"
            >
              <div className="flex items-center justify-between gap-3 text-xs text-base-700 dark:text-base-300">
                <span className="flex items-center gap-2 min-w-0">
                  <Cpu size={13} className="shrink-0 text-brand" aria-hidden="true" />
                  <span className="truncate font-medium">{ollamaProgress.message}</span>
                </span>
                <span className="flex items-center gap-2 shrink-0 tabular">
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
                  style={{ '--progress': progressRatio } as React.CSSProperties}
                />
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  // ============================
  // OPEN WEBUI ACTIVE CHAT VIEW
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
  const needsPendingAssistant =
    isRunning && !pendingApproval && lastTurn?.kind === 'user';

  return (
    <section
      className="flex-1 min-w-0 flex flex-col bg-base-0 dark:bg-base-900"
      aria-label="대화"
    >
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
          chatStickRef.current = dist <= 20;
        }}
        className="flex-1 min-h-0 overflow-y-auto"
        onClick={handleMarkdownClick}
      >
        <div className="max-w-3xl mx-auto w-full px-5 py-6 space-y-6">
          {turns.map((turn, idx) => {
            if (turn.kind === 'user') {
              const m = turn.message;
              return (
                <div key={turn.id} className="anim-msg group flex flex-col items-end gap-1">
                  {m.imageBase64 && (
                    <img
                      src={`data:${m.imageMimeType ?? 'image/jpeg'};base64,${m.imageBase64}`}
                      alt="사용자가 첨부한 화면"
                      className="max-w-[220px] max-h-[140px] object-cover rounded-2xl border border-base-200 dark:border-base-800"
                    />
                  )}
                  <div className="rounded-3xl px-4 py-2.5 bg-base-50 dark:bg-base-850 text-base-900 dark:text-base-100 max-w-[82%] text-[14.5px] leading-relaxed whitespace-pre-wrap break-words">
                    {m.content}
                  </div>
                  <span className="hover-reveal pe-2 text-[11px] text-base-400 tabular">
                    {formatTime(m.createdAt)}
                  </span>
                </div>
              );
            }

            const isLastTurn = idx === turns.length - 1;
            const turnIsRunning =
              turn.isStreaming ||
              Boolean(turn.activeTool) ||
              (isLastTurn && isRunning && !pendingApproval);
            const showActivity = turn.steps.length > 0 || turnIsRunning;
            const isLatestWithContent = turn.id === lastTurnWithContentId;
            const mascotState: MascotState = turn.errorText
              ? 'error'
              : isLastTurn && pendingApproval
                ? 'approval'
                : turn.activeTool
                  ? 'working'
                  : turn.isStreaming && turn.content
                    ? 'streaming'
                    : turnIsRunning
                      ? 'thinking'
                      : 'idle';

            return (
              <div key={turn.id} className="anim-msg group flex items-start gap-3">
                <PokatMascot
                  size={28}
                  state={mascotState}
                  animateIdle={isLastTurn}
                  className="mt-0.5"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 mb-1">
                    <span className="text-[13px] font-semibold text-base-900 dark:text-base-100">
                      Pokat
                    </span>
                    <span className="text-[11.5px] text-base-400">{currentModelLabel}</span>
                  </div>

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

                  {turn.content && (
                    <div className="markdown-prose text-base-900 dark:text-base-100">
                      <span
                        dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(turn.content) }}
                      />
                      {turn.isStreaming && <span className="stream-caret" aria-hidden="true" />}
                    </div>
                  )}

                  {turn.errorText && (
                    <div
                      role="alert"
                      className="mt-2 rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-sm text-red-700 dark:text-red-300"
                    >
                      {turn.errorText}
                    </div>
                  )}

                  {turn.stoppedAfterSec && (
                    <div className="mt-1.5 text-xs text-base-400 tabular">
                      내가 {turn.stoppedAfterSec}초 후에 중지함
                    </div>
                  )}

                  {!turnIsRunning && turn.content && turn.finalMessage && (
                    <div className="mt-1.5 flex items-center gap-0.5 text-base-400">
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(turn.finalMessage!.id, turn.content)}
                        aria-label="응답 복사"
                        className="size-7 rounded-lg flex items-center justify-center hover:bg-base-100 hover:text-base-800 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
                      >
                        {copiedMsgId === turn.finalMessage.id ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                      </button>
                      {isLatestWithContent && !isRunning && (
                        <button
                          type="button"
                          onClick={onRegenerateLast}
                          aria-label="다시 생성"
                          className="size-7 rounded-lg flex items-center justify-center hover:bg-base-100 hover:text-base-800 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
                        >
                          <RotateCw size={12.5} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {needsPendingAssistant && (
            <div className="anim-msg flex items-start gap-3">
              <PokatMascot size={28} state="thinking" className="mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-[13px] font-semibold text-base-900 dark:text-base-100">
                    Pokat
                  </span>
                  <span className="text-[11.5px] text-base-400">{currentModelLabel}</span>
                </div>
                <TurnActivity
                  steps={[]}
                  isRunning={true}
                  loadingModel={status.state === 'loading_model'}
                  isInstant={effort === 'instant'}
                />
              </div>
            </div>
          )}

          {pendingApproval && (
            <div className="ps-9">
              <ApprovalCard request={pendingApproval} onDecision={onApprovalDecision} />
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 px-4 pb-4 pt-1 bg-base-0 dark:bg-base-900">
        {renderComposer('chat')}
      </div>
    </section>
  );
};
