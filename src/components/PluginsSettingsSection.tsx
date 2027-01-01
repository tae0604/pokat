import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clipboard,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type {
  DiscoveredLocalPlugin,
  PluginCategory,
  PluginId,
  PluginInfo,
} from '../../shared/types';

interface PluginsSettingsSectionProps {
  plugins: PluginInfo[];
  onPluginsChange: (next: PluginInfo[]) => void;
}

const CATEGORY_ORDER: Array<{ id: PluginCategory; label: string }> = [
  { id: 'instant', label: '바로 사용' },
  { id: 'mail_calendar', label: '메일 및 일정' },
  { id: 'messaging', label: '메신저 및 협업' },
  { id: 'dev_auto', label: '개발 및 자동화' },
];

const MAIL_PRESETS: Record<
  string,
  {
    label: string;
    imapHost: string;
    imapPort: number;
    smtpHost: string;
    smtpPort: number;
    hint: string;
    guideUrl?: string;
    guideLabel?: string;
  }
> = {
  gmail: {
    label: 'Gmail',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    hint: '2단계 인증 후 발급받은 16자리 앱 비밀번호를 입력하세요.',
    guideUrl: 'https://myaccount.google.com/apppasswords',
    guideLabel: '앱 비밀번호 발급 열기',
  },
  naver: {
    label: '네이버',
    imapHost: 'imap.naver.com',
    imapPort: 993,
    smtpHost: 'smtp.naver.com',
    smtpPort: 465,
    hint: '네이버 보안 설정에서 IMAP 사용과 앱 비밀번호를 켜세요.',
    guideUrl: 'https://nid.naver.com/user2/help/myInfoV2?m=viewSecurity',
    guideLabel: '앱 비밀번호 발급 열기',
  },
  kakao: {
    label: '카카오',
    imapHost: 'imap.daum.net',
    imapPort: 993,
    smtpHost: 'smtp.daum.net',
    smtpPort: 465,
    hint: '다음 메일 설정에서 IMAP/SMTP 사용을 켜고 앱 비밀번호를 입력하세요.',
    guideUrl: 'https://mail.daum.net/hanmail/option/imap',
    guideLabel: 'IMAP 설정 열기',
  },
  outlook: {
    label: 'Outlook',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    hint: 'Microsoft 계정 보안에서 앱 비밀번호를 발급받아 입력하세요.',
    guideUrl: 'https://account.live.com/proofs/AppPassword',
    guideLabel: '앱 비밀번호 발급 열기',
  },
  custom: {
    label: '직접 입력',
    imapHost: '',
    imapPort: 993,
    smtpHost: '',
    smtpPort: 465,
    hint: 'IMAP/SMTP 서버 주소와 포트를 직접 입력하세요.',
  },
};

const PLUGIN_GUIDE_LINKS: Partial<Record<PluginId, { label: string; url: string }>> = {
  calendar: {
    label: 'Google 캘린더 설정 열기',
    url: 'https://calendar.google.com/calendar/u/0/r/settings',
  },
  slack: {
    label: 'Slack 앱/토큰 발급 열기',
    url: 'https://api.slack.com/apps',
  },
  telegram: {
    label: 'BotFather 열기',
    url: 'https://t.me/BotFather',
  },
  notion: {
    label: 'Notion 토큰 발급 열기',
    url: 'https://www.notion.so/profile/integrations',
  },
  github: {
    label: 'GitHub 토큰 발급 열기',
    url: 'https://github.com/settings/tokens/new?description=Pokat&scopes=notifications,repo',
  },
  todoist: {
    label: 'Todoist 토큰 발급 열기',
    url: 'https://app.todoist.com/app/settings/integrations/developer',
  },
};

const SECRET_LABELS: Record<string, Record<string, { label: string; hint?: string }>> = {
  email: {
    appPassword: { label: '앱 비밀번호' },
  },
  calendar: {
    googleToken: { label: 'Google 액세스 토큰 (선택)', hint: '로컬 일정이나 ICS 주소만 쓸 때는 비워 두세요.' },
  },
  discord: {
    webhookUrl: { label: '웹훅 URL', hint: '채널 알림 전송만 쓸 때 가장 간편합니다.' },
    botToken: { label: '봇 토큰 (선택)', hint: '채널 대화 읽기 기능까지 쓸 때 입력하세요.' },
  },
  slack: {
    webhookUrl: { label: '웹훅 URL (전송 전용)' },
    botToken: { label: '봇 토큰 (채널 자동 선택 및 읽기)' },
  },
  telegram: {
    botToken: { label: '봇 토큰 (@BotFather)' },
  },
  notion: {
    apiToken: { label: 'Integration 토큰' },
  },
  github: {
    token: { label: '개인 액세스 토큰 (PAT)' },
  },
  todoist: {
    apiToken: { label: 'Todoist API 토큰' },
  },
  webhook: {
    authHeader: { label: 'Authorization 헤더 (선택)', hint: '예: Bearer ...' },
  },
};

const INPUT_CLS =
  'h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-500';

const PluginSwitch: React.FC<{
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}> = ({ checked, label, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
    className={`relative inline-flex items-center h-4 w-7 shrink-0 rounded-full transition-colors duration-200 ${
      checked ? 'bg-brand' : 'bg-base-300 dark:bg-white/[0.18]'
    }`}
  >
    <span
      className={`pointer-events-none block size-3 rounded-full bg-white shadow-xs transition-transform duration-200 ${
        checked ? 'translate-x-[14px]' : 'translate-x-[2px]'
      }`}
    />
  </button>
);

export const PluginsSettingsSection: React.FC<PluginsSettingsSectionProps> = ({
  plugins,
  onPluginsChange,
}) => {
  const [expandedId, setExpandedId] = useState<PluginId | null>(null);
  const [draftConfig, setDraftConfig] = useState<Record<string, Record<string, unknown>>>({});
  const [draftSecrets, setDraftSecrets] = useState<Record<string, Record<string, string>>>({});
  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<
    Record<string, { ok: boolean; text: string; actionUrl?: string; actionLabel?: string }>
  >({});
  const [feedUrlsText, setFeedUrlsText] = useState('');
  const [vipText, setVipText] = useState('');
  const [webhookEndpointsText, setWebhookEndpointsText] = useState('');
  const [emailAdvancedOpen, setEmailAdvancedOpen] = useState(false);

  // Quick Connect & Auto-Discovery state
  const [quickInput, setQuickInput] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState<{
    ok: boolean;
    text: string;
    actionUrl?: string;
    actionLabel?: string;
  } | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredLocalPlugin[]>([]);
  const [discoverBusyKey, setDiscoverBusyKey] = useState<string | null>(null);

  // Auto-Pick dropdown options state (Telegram/Slack/Notion/Todoist)
  const [optionLists, setOptionLists] = useState<
    Record<string, Array<{ id: string; label: string }>>
  >({});
  const [botLinks, setBotLinks] = useState<Record<string, { username: string; url: string }>>({});
  const [optionsBusyId, setOptionsBusyId] = useState<string | null>(null);

  const refreshDiscovered = () => {
    void window.pokat
      .discoverLocalPlugins()
      .then((list) => setDiscovered(Array.isArray(list) ? list : []))
      .catch(() => {});
  };

  useEffect(() => {
    refreshDiscovered();
  }, []);

  useEffect(() => {
    if (!expandedId) return;
    const p = plugins.find((x) => x.id === expandedId);
    if (!p) return;
    setDraftConfig((prev) => (prev[p.id] ? prev : { ...prev, [p.id]: { ...p.config } }));
    if (p.id === 'rss') {
      const arr = Array.isArray(p.config.feedUrls) ? (p.config.feedUrls as string[]) : [];
      setFeedUrlsText(arr.join('\n'));
    } else if (p.id === 'email') {
      const arr = Array.isArray(p.config.vipSenders) ? (p.config.vipSenders as string[]) : [];
      setVipText(arr.join(', '));
      setEmailAdvancedOpen(String(p.config.preset ?? 'gmail') === 'custom');
    } else if (p.id === 'webhook') {
      const arr = Array.isArray(p.config.endpoints)
        ? (p.config.endpoints as Array<{ name: string; url: string }>)
        : [];
      setWebhookEndpointsText(arr.map((e) => `${e.name}|${e.url}`).join('\n'));
    }
  }, [expandedId, plugins]);

  const setCfg = (pid: string, patch: Record<string, unknown>) => {
    setDraftConfig((prev) => ({
      ...prev,
      [pid]: { ...(prev[pid] ?? {}), ...patch },
    }));
  };

  const setSec = (pid: string, field: string, value: string) => {
    setDraftSecrets((prev) => ({
      ...prev,
      [pid]: { ...(prev[pid] ?? {}), [field]: value },
    }));
  };

  const openExternal = (url: string) => {
    void window.pokat.openApp(url).catch(() => {});
  };

  const buildFinalConfig = (p: PluginInfo): Record<string, unknown> => {
    const base = { ...p.config, ...(draftConfig[p.id] ?? {}) };
    if (p.id === 'rss') {
      base.feedUrls = feedUrlsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (p.id === 'email') {
      base.vipSenders = vipText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (p.id === 'webhook') {
      base.endpoints = webhookEndpointsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [name, ...rest] = line.split('|');
          const url = rest.join('|').trim();
          return url ? { name: name.trim(), url } : { name: '기본 웹훅', url: line };
        });
    }
    return base;
  };

  const handleQuickPaste = async () => {
    try {
      const clip = await window.pokat.clipboardRead();
      if (clip && clip.trim()) {
        setQuickInput(clip.trim());
        setQuickFeedback(null);
      }
    } catch {
      // ignore clipboard error
    }
  };

  const handleQuickConnect = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const raw = quickInput.trim();
    if (!raw || quickBusy) return;
    setQuickBusy(true);
    setQuickFeedback({ ok: true, text: '연결 확인 중…' });
    try {
      const res = await window.pokat.quickConnectPlugin(raw);
      if (Array.isArray(res.plugins)) onPluginsChange(res.plugins);
      if (res.ok) {
        setQuickInput('');
        refreshDiscovered();
      }
      setQuickFeedback({
        ok: res.ok,
        text: `${res.pluginName ? `${res.pluginName}: ` : ''}${res.message}`,
        actionUrl: res.extra?.botUrl,
        actionLabel: res.extra?.botUsername ? `@${res.extra.botUsername} 열기` : '봇 열기',
      });
    } catch (err) {
      setQuickFeedback({
        ok: false,
        text: err instanceof Error ? err.message : '자동 연결에 실패했습니다.',
      });
    } finally {
      setQuickBusy(false);
    }
  };

  const handleDiscoveredConnect = async (item: DiscoveredLocalPlugin) => {
    setDiscoverBusyKey(item.key);
    try {
      const isGh = Boolean(item.payload.importGhCli);
      const res = await window.pokat.connectPlugin({
        pluginId: item.id,
        config: isGh ? {} : item.payload,
        importGhCli: isGh,
      });
      if (Array.isArray(res.plugins)) onPluginsChange(res.plugins);
      setQuickFeedback({
        ok: res.ok,
        text: `${item.label}: ${res.message}`,
      });
      refreshDiscovered();
    } catch (err) {
      setQuickFeedback({
        ok: false,
        text: err instanceof Error ? err.message : '연결 실패',
      });
    } finally {
      setDiscoverBusyKey(null);
    }
  };

  const handleToggle = async (p: PluginInfo, nextEnabled: boolean) => {
    setBusyId(p.id);
    try {
      const next = await window.pokat.savePluginConfig({
        pluginId: p.id,
        enabled: nextEnabled,
        config: p.config,
      });
      onPluginsChange(next);
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '상태 변경 실패' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleConnect = async (p: PluginInfo) => {
    setBusyId(p.id);
    setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '연결 확인 중…' } }));
    try {
      const config = buildFinalConfig(p);
      const secObj = draftSecrets[p.id] ?? {};
      const res = await window.pokat.connectPlugin({
        pluginId: p.id,
        config,
        secrets: Object.keys(secObj).length > 0 ? secObj : undefined,
      });
      if (Array.isArray(res.plugins)) onPluginsChange(res.plugins);
      setDraftSecrets((prev) => ({ ...prev, [p.id]: {} }));
      if (res.extra?.detectedChatId) {
        setCfg('telegram', { chatId: res.extra.detectedChatId });
      }
      if (res.extra?.botUrl && res.extra?.botUsername) {
        setBotLinks((prev) => ({
          ...prev,
          telegram: { username: res.extra!.botUsername!, url: res.extra!.botUrl! },
        }));
      }
      setFeedback((prev) => ({
        ...prev,
        [p.id]: {
          ok: res.ok,
          text: res.message,
          actionUrl: res.extra?.botUrl,
          actionLabel: res.extra?.botUsername ? `@${res.extra.botUsername} 열기` : undefined,
        },
      }));
      refreshDiscovered();
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '연결 실패' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (p: PluginInfo) => {
    setBusyId(p.id);
    try {
      const clearSecrets = Object.keys(p.secretStatus);
      const next = await window.pokat.savePluginConfig({
        pluginId: p.id,
        enabled: false,
        config: p.id === 'obsidian' ? { ...p.config, vaultPath: '' } : p.config,
        clearSecrets: clearSecrets.length > 0 ? clearSecrets : undefined,
      });
      onPluginsChange(next);
      setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '연결 해제됨' } }));
      refreshDiscovered();
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '해제 실패' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleSync = async (p: PluginInfo) => {
    setBusyId(p.id);
    setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '동기화 중…' } }));
    try {
      const res = await window.pokat.syncPluginsNow(p.id);
      setFeedback((prev) => ({ ...prev, [p.id]: { ok: res.ok, text: res.summary } }));
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '동기화 실패' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadOptions = async (p: PluginInfo, targetField: string) => {
    setOptionsBusyId(p.id);
    setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '목록 불러오는 중…' } }));
    try {
      const secObj = draftSecrets[p.id] ?? {};
      if (Object.keys(secObj).length > 0) {
        const next = await window.pokat.savePluginConfig({
          pluginId: p.id,
          enabled: p.enabled,
          config: buildFinalConfig(p),
          secrets: secObj,
        });
        onPluginsChange(next);
        setDraftSecrets((prev) => ({ ...prev, [p.id]: {} }));
      }
      const res = await window.pokat.fetchPluginOptions(p.id);
      setOptionLists((prev) => ({ ...prev, [p.id]: res.items }));
      if (res.botUrl && res.botUsername) {
        setBotLinks((prev) => ({
          ...prev,
          [p.id]: { username: res.botUsername!, url: res.botUrl! },
        }));
      }
      if (res.items.length === 1) {
        setCfg(p.id, { [targetField]: res.items[0].id });
        setFeedback((prev) => ({
          ...prev,
          [p.id]: { ok: true, text: `자동 선택됨: ${res.items[0].label}` },
        }));
      } else if (res.items.length > 1) {
        setFeedback((prev) => ({
          ...prev,
          [p.id]: { ok: true, text: `${res.items.length}개 항목을 불러왔습니다.` },
        }));
      } else {
        setFeedback((prev) => ({
          ...prev,
          [p.id]: {
            ok: false,
            text:
              p.id === 'telegram'
                ? '텔레그램에서 봇을 열고 시작(/start)을 한 번 눌러주세요.'
                : '불러온 항목이 없습니다.',
            actionUrl: res.botUrl,
            actionLabel: res.botUsername ? `@${res.botUsername} 열기` : undefined,
          },
        }));
      }
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '목록 조회 실패' },
      }));
    } finally {
      setOptionsBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Smart-Paste 1-Line Quick Connect */}
      <section className="space-y-2">
        <h3 className="text-[13px] font-medium text-base-900 dark:text-base-100">
          간편 연결
        </h3>
        <form onSubmit={(e) => void handleQuickConnect(e)} className="flex items-center gap-1.5">
          <input
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
            placeholder="웹훅, 토큰, ICS, 유튜브/블로그 URL 붙여넣기"
            aria-label="간편 연결 입력"
            className={`${INPUT_CLS} flex-1 min-w-0`}
          />
          <button
            type="button"
            onClick={() => void handleQuickPaste()}
            aria-label="클립보드 붙여넣기"
            title="클립보드 붙여넣기"
            className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 inline-flex items-center gap-1 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 shrink-0"
          >
            <Clipboard size={12} aria-hidden="true" />
            <span>붙여넣기</span>
          </button>
          <button
            type="submit"
            disabled={!quickInput.trim() || quickBusy}
            className="h-8 px-3 rounded-lg bg-brand text-white text-[11.5px] font-medium hover:bg-[#0066dd] disabled:opacity-45 shrink-0 transition-colors"
          >
            {quickBusy ? '연결 중…' : '바로 연결'}
          </button>
        </form>
        {quickFeedback && (
          <div
            className={`flex flex-wrap items-center gap-2 text-[11px] ${
              quickFeedback.ok
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-500 dark:text-red-400'
            }`}
          >
            {quickFeedback.ok ? (
              <CheckCircle2 size={12.5} aria-hidden="true" />
            ) : (
              <XCircle size={12.5} aria-hidden="true" />
            )}
            <span>{quickFeedback.text}</span>
            {quickFeedback.actionUrl && (
              <button
                type="button"
                onClick={() => openExternal(quickFeedback.actionUrl!)}
                className="inline-flex items-center gap-0.5 underline text-brand"
              >
                <span>{quickFeedback.actionLabel ?? '열기'}</span>
                <ExternalLink size={10.5} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <p className="text-[11px] text-base-400 dark:text-base-500">
          입력한 토큰과 앱 비밀번호는 Windows DPAPI로 암호화되어 이 PC에만 저장됩니다.
        </p>
      </section>

      {/* Zero-Click Local PC Auto-Discovery Strip */}
      {discovered.length > 0 && (
        <section className="space-y-1.5">
          <h4 className="text-[11.5px] font-medium text-base-400 dark:text-base-500">
            내 PC에서 바로 연결 가능
          </h4>
          <div className="divide-y divide-base-100 dark:divide-white/[0.07] border-y border-base-100 dark:border-white/[0.07]">
            {discovered.map((item) => (
              <div key={item.key} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <span className="block text-[12px] font-medium text-base-900 dark:text-base-100 truncate">
                    {item.label}
                  </span>
                  <span className="block text-[11px] text-base-500 dark:text-base-400 truncate">
                    {item.detail}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={discoverBusyKey === item.key}
                  onClick={() => void handleDiscoveredConnect(item)}
                  className="h-7 px-3 rounded-full bg-base-900 text-white dark:bg-white dark:text-base-950 text-[11px] font-medium hover:opacity-90 disabled:opacity-45 shrink-0"
                >
                  {discoverBusyKey === item.key ? '연결 중…' : '바로 연결'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Categorized 12 Plugins */}
      {CATEGORY_ORDER.map((cat) => {
        const items = plugins.filter((p) => p.category === cat.id);
        if (items.length === 0) return null;
        return (
          <section key={cat.id} className="space-y-1.5">
            <h4 className="text-[11.5px] font-medium text-base-400 dark:text-base-500">
              {cat.label}
            </h4>
            <div className="divide-y divide-base-100 dark:divide-white/[0.07] border-y border-base-100 dark:border-white/[0.07]">
              {items.map((p) => {
                const isOpen = expandedId === p.id;
                const cfg = { ...p.config, ...(draftConfig[p.id] ?? {}) };
                const fb = feedback[p.id];
                const secretDefs = SECRET_LABELS[p.id] ?? {};
                const presetKey = String(cfg.preset ?? 'gmail');
                const presetInfo = MAIL_PRESETS[presetKey] ?? MAIL_PRESETS.gmail;
                const guideLink = PLUGIN_GUIDE_LINKS[p.id];
                const loadedOpts = optionLists[p.id] ?? [];

                return (
                  <div key={p.id} className="py-2.5">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setExpandedId(isOpen ? null : p.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedId(isOpen ? null : p.id);
                        }
                      }}
                      className="flex items-center justify-between gap-3 cursor-pointer select-none"
                    >
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <span className="mt-1 text-base-400 shrink-0">
                          {isOpen ? (
                            <ChevronDown size={13} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={13} aria-hidden="true" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[12.5px] font-medium text-base-900 dark:text-base-100 truncate">
                              {p.name}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10.5px] text-base-400 dark:text-base-500 shrink-0">
                              <span
                                className={`size-1.5 rounded-full ${
                                  p.configured
                                    ? p.enabled
                                      ? 'bg-emerald-500'
                                      : 'bg-base-400'
                                    : 'bg-base-300 dark:bg-base-700'
                                }`}
                              />
                              {p.configured ? (p.enabled ? '연결됨' : '비활성') : '미설정'}
                            </span>
                          </div>
                          <p className="text-[11px] text-base-500 dark:text-base-400 mt-0.5 truncate">
                            {p.description}
                          </p>
                        </div>
                      </div>
                      <PluginSwitch
                        checked={p.enabled}
                        label={`${p.name} 활성화`}
                        onChange={(v) => void handleToggle(p, v)}
                      />
                    </div>

                    {isOpen && (
                      <div className="mt-3 ps-5 pe-1 space-y-2.5">
                        {guideLink && (
                          <button
                            type="button"
                            onClick={() => openExternal(guideLink.url)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline"
                          >
                            <span>{guideLink.label}</span>
                            <ExternalLink size={11} aria-hidden="true" />
                          </button>
                        )}

                        {p.id === 'weather' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 도시
                            </label>
                            <input
                              value={String(cfg.city ?? '서울')}
                              onChange={(e) => setCfg(p.id, { city: e.target.value })}
                              placeholder="서울"
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'obsidian' && (
                          <>
                            <div className="space-y-1">
                              <label className="block text-[11px] text-base-600 dark:text-base-400">
                                볼트 폴더 경로
                              </label>
                              <div className="flex gap-1.5">
                                <input
                                  value={String(cfg.vaultPath ?? '')}
                                  onChange={(e) => setCfg(p.id, { vaultPath: e.target.value })}
                                  placeholder="C:\Users\name\Documents\MyVault"
                                  className={`${INPUT_CLS} flex-1 min-w-0`}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    void window.pokat.discoverLocalPlugins().then((list) => {
                                      const obs = list.find((x) => x.id === 'obsidian');
                                      if (obs && typeof obs.payload.vaultPath === 'string') {
                                        setCfg(p.id, { vaultPath: obs.payload.vaultPath });
                                        setFeedback((prev) => ({
                                          ...prev,
                                          obsidian: { ok: true, text: `자동 감지됨: ${obs.label}` },
                                        }));
                                      } else {
                                        setFeedback((prev) => ({
                                          ...prev,
                                          obsidian: { ok: false, text: '감지된 볼트가 없습니다. 폴더를 직접 선택하세요.' },
                                        }));
                                      }
                                    });
                                  }}
                                  className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 whitespace-nowrap shrink-0"
                                >
                                  내 PC 볼트 자동 찾기
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void window.pokat.pickFolder().then((picked) => {
                                      if (picked) setCfg(p.id, { vaultPath: picked });
                                    });
                                  }}
                                  className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 inline-flex items-center gap-1 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 shrink-0"
                                >
                                  <FolderOpen size={12} aria-hidden="true" />
                                  선택
                                </button>
                              </div>
                            </div>
                          </>
                        )}

                        {p.id === 'rss' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              피드 또는 채널 URL (한 줄에 하나)
                            </label>
                            <textarea
                              rows={3}
                              value={feedUrlsText}
                              onChange={(e) => setFeedUrlsText(e.target.value)}
                              placeholder="블로그나 유튜브 채널 주소를 그대로 넣으면 RSS를 자동 변환합니다"
                              className="w-full px-2.5 py-2 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 resize-y"
                            />
                          </div>
                        )}

                        {p.id === 'calendar' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              ICS 구독 URL (선택)
                            </label>
                            <input
                              value={String(cfg.icsUrl ?? '')}
                              onChange={(e) => setCfg(p.id, { icsUrl: e.target.value })}
                              placeholder="https://calendar.google.com/calendar/ical/..."
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'email' && (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1">
                                {Object.entries(MAIL_PRESETS).map(([k, v]) => {
                                  const active = presetKey === k;
                                  return (
                                    <button
                                      key={k}
                                      type="button"
                                      onClick={() => {
                                        setCfg(p.id, {
                                          preset: k,
                                          imapHost: v.imapHost || String(cfg.imapHost ?? ''),
                                          imapPort: v.imapPort,
                                          smtpHost: v.smtpHost || String(cfg.smtpHost ?? ''),
                                          smtpPort: v.smtpPort,
                                        });
                                        if (k === 'custom') setEmailAdvancedOpen(true);
                                      }}
                                      className={`h-7 px-2.5 rounded-full text-[11px] font-medium transition-colors ${
                                        active
                                          ? 'bg-base-900 text-white dark:bg-white dark:text-base-950'
                                          : 'border border-base-200 dark:border-base-700 text-base-600 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-800'
                                      }`}
                                    >
                                      {v.label}
                                    </button>
                                  );
                                })}
                              </div>
                              {presetInfo.guideUrl && (
                                <button
                                  type="button"
                                  onClick={() => openExternal(presetInfo.guideUrl!)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:underline shrink-0"
                                >
                                  <span>{presetInfo.guideLabel}</span>
                                  <ExternalLink size={11} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                            <p className="text-[11px] text-base-500 dark:text-base-400">
                              {presetInfo.hint}
                            </p>
                            <div className="space-y-1">
                              <label className="block text-[11px] text-base-600 dark:text-base-400">
                                이메일 주소
                              </label>
                              <input
                                type="email"
                                value={String(cfg.email ?? '')}
                                onChange={(e) => setCfg(p.id, { email: e.target.value })}
                                placeholder="name@example.com"
                                className={`${INPUT_CLS} w-full`}
                              />
                            </div>
                          </>
                        )}

                        {p.id === 'discord' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              채널 ID (봇 토큰 사용 시)
                            </label>
                            <input
                              value={String(cfg.channelId ?? '')}
                              onChange={(e) => setCfg(p.id, { channelId: e.target.value })}
                              placeholder="비워 두어도 웹훅 URL로 바로 전송 가능"
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'slack' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 채널 ID (봇 토큰 사용 시)
                            </label>
                            <div className="flex gap-1.5">
                              {loadedOpts.length > 0 ? (
                                <span className="relative inline-flex items-center flex-1 min-w-0">
                                  <select
                                    value={String(cfg.channelId ?? '')}
                                    onChange={(e) => setCfg(p.id, { channelId: e.target.value })}
                                    className={`${INPUT_CLS} appearance-none pe-7 w-full cursor-pointer`}
                                  >
                                    <option value="">채널 선택</option>
                                    {loadedOpts.map((opt) => (
                                      <option key={opt.id} value={opt.id}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown
                                    size={13}
                                    className="pointer-events-none absolute right-2 text-base-400"
                                    aria-hidden="true"
                                  />
                                </span>
                              ) : (
                                <input
                                  value={String(cfg.channelId ?? '')}
                                  onChange={(e) => setCfg(p.id, { channelId: e.target.value })}
                                  placeholder="채널 ID"
                                  className={`${INPUT_CLS} flex-1 min-w-0`}
                                />
                              )}
                              <button
                                type="button"
                                disabled={optionsBusyId === p.id}
                                onClick={() => void handleLoadOptions(p, 'channelId')}
                                className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 whitespace-nowrap shrink-0"
                              >
                                {optionsBusyId === p.id ? '조회 중…' : '목록 불러오기'}
                              </button>
                            </div>
                          </div>
                        )}

                        {p.id === 'telegram' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 Chat ID
                            </label>
                            <div className="flex gap-1.5">
                              {loadedOpts.length > 1 ? (
                                <span className="relative inline-flex items-center flex-1 min-w-0">
                                  <select
                                    value={String(cfg.chatId ?? '')}
                                    onChange={(e) => setCfg(p.id, { chatId: e.target.value })}
                                    className={`${INPUT_CLS} appearance-none pe-7 w-full cursor-pointer`}
                                  >
                                    {loadedOpts.map((opt) => (
                                      <option key={opt.id} value={opt.id}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown
                                    size={13}
                                    className="pointer-events-none absolute right-2 text-base-400"
                                    aria-hidden="true"
                                  />
                                </span>
                              ) : (
                                <input
                                  value={String(cfg.chatId ?? '')}
                                  onChange={(e) => setCfg(p.id, { chatId: e.target.value })}
                                  placeholder="비워 두고 자동 찾기를 누르세요"
                                  className={`${INPUT_CLS} flex-1 min-w-0`}
                                />
                              )}
                              <button
                                type="button"
                                disabled={optionsBusyId === p.id}
                                onClick={() => void handleLoadOptions(p, 'chatId')}
                                className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 whitespace-nowrap shrink-0"
                              >
                                {optionsBusyId === p.id ? '찾는 중…' : 'Chat ID 자동 찾기'}
                              </button>
                            </div>
                            {botLinks.telegram && (
                              <button
                                type="button"
                                onClick={() => openExternal(botLinks.telegram.url)}
                                className="inline-flex items-center gap-1 text-[11px] text-brand hover:underline"
                              >
                                <span>텔레그램에서 @{botLinks.telegram.username} 열기</span>
                                <ExternalLink size={10.5} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}

                        {p.id === 'notion' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 데이터베이스
                            </label>
                            <div className="flex gap-1.5">
                              {loadedOpts.length > 0 ? (
                                <span className="relative inline-flex items-center flex-1 min-w-0">
                                  <select
                                    value={String(cfg.defaultDatabaseId ?? '')}
                                    onChange={(e) => setCfg(p.id, { defaultDatabaseId: e.target.value })}
                                    className={`${INPUT_CLS} appearance-none pe-7 w-full cursor-pointer`}
                                  >
                                    <option value="">데이터베이스 선택</option>
                                    {loadedOpts.map((opt) => (
                                      <option key={opt.id} value={opt.id}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown
                                    size={13}
                                    className="pointer-events-none absolute right-2 text-base-400"
                                    aria-hidden="true"
                                  />
                                </span>
                              ) : (
                                <input
                                  value={String(cfg.defaultDatabaseId ?? '')}
                                  onChange={(e) => setCfg(p.id, { defaultDatabaseId: e.target.value })}
                                  placeholder="목록 불러오기로 자동 선택 가능"
                                  className={`${INPUT_CLS} flex-1 min-w-0`}
                                />
                              )}
                              <button
                                type="button"
                                disabled={optionsBusyId === p.id}
                                onClick={() => void handleLoadOptions(p, 'defaultDatabaseId')}
                                className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 whitespace-nowrap shrink-0"
                              >
                                {optionsBusyId === p.id ? '조회 중…' : '목록 불러오기'}
                              </button>
                            </div>
                          </div>
                        )}

                        {p.id === 'github' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 저장소 (선택, owner/repo)
                            </label>
                            <input
                              value={String(cfg.defaultRepo ?? '')}
                              onChange={(e) => setCfg(p.id, { defaultRepo: e.target.value })}
                              placeholder="tae0604/pokat"
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'todoist' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 프로젝트 (선택)
                            </label>
                            <div className="flex gap-1.5">
                              {loadedOpts.length > 0 ? (
                                <span className="relative inline-flex items-center flex-1 min-w-0">
                                  <select
                                    value={String(cfg.projectId ?? '')}
                                    onChange={(e) => setCfg(p.id, { projectId: e.target.value })}
                                    className={`${INPUT_CLS} appearance-none pe-7 w-full cursor-pointer`}
                                  >
                                    <option value="">전체 프로젝트</option>
                                    {loadedOpts.map((opt) => (
                                      <option key={opt.id} value={opt.id}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown
                                    size={13}
                                    className="pointer-events-none absolute right-2 text-base-400"
                                    aria-hidden="true"
                                  />
                                </span>
                              ) : (
                                <input
                                  value={String(cfg.projectId ?? '')}
                                  onChange={(e) => setCfg(p.id, { projectId: e.target.value })}
                                  placeholder="비워 두면 전체 할 일 조회"
                                  className={`${INPUT_CLS} flex-1 min-w-0`}
                                />
                              )}
                              <button
                                type="button"
                                disabled={optionsBusyId === p.id}
                                onClick={() => void handleLoadOptions(p, 'projectId')}
                                className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-[11px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 whitespace-nowrap shrink-0"
                              >
                                {optionsBusyId === p.id ? '조회 중…' : '목록 불러오기'}
                              </button>
                            </div>
                          </div>
                        )}

                        {p.id === 'webhook' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              엔드포인트 목록 (이름|URL, 한 줄에 하나)
                            </label>
                            <textarea
                              rows={3}
                              value={webhookEndpointsText}
                              onChange={(e) => setWebhookEndpointsText(e.target.value)}
                              placeholder="조명켜기|https://example.com/webhook/lights-on"
                              className="w-full px-2.5 py-2 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 resize-y"
                            />
                          </div>
                        )}

                        {Object.entries(secretDefs).map(([field, meta]) => {
                          const visKey = `${p.id}:${field}`;
                          const visible = Boolean(showSecret[visKey]);
                          const saved = Boolean(p.secretStatus[field]);
                          return (
                            <div key={field} className="space-y-1">
                              <label className="block text-[11px] text-base-600 dark:text-base-400">
                                {meta.label}
                              </label>
                              <div className="flex gap-1.5">
                                <input
                                  type={visible ? 'text' : 'password'}
                                  autoComplete="new-password"
                                  value={draftSecrets[p.id]?.[field] ?? ''}
                                  onChange={(e) => setSec(p.id, field, e.target.value)}
                                  placeholder={saved ? '저장됨 (변경 시 입력)' : '값 입력'}
                                  className={`${INPUT_CLS} flex-1 min-w-0`}
                                />
                                <button
                                  type="button"
                                  aria-label={visible ? '비밀 값 숨기기' : '비밀 값 표시'}
                                  onClick={() =>
                                    setShowSecret((prev) => ({ ...prev, [visKey]: !visible }))
                                  }
                                  className="size-8 rounded-lg border border-base-200 dark:border-base-700 flex items-center justify-center text-base-500 hover:bg-base-100 dark:hover:bg-base-800 shrink-0"
                                >
                                  {visible ? (
                                    <EyeOff size={13} aria-hidden="true" />
                                  ) : (
                                    <Eye size={13} aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                              {meta.hint && (
                                <p className="text-[10.5px] text-base-400 dark:text-base-500">
                                  {meta.hint}
                                </p>
                              )}
                            </div>
                          );
                        })}

                        {p.id === 'email' && (
                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={() => setEmailAdvancedOpen((v) => !v)}
                              className="inline-flex items-center gap-1 text-[11px] text-base-500 hover:text-base-800 dark:text-base-400 dark:hover:text-base-200"
                            >
                              <span>고급 설정</span>
                              <ChevronDown
                                size={12}
                                className={`transition-transform duration-150 ${
                                  emailAdvancedOpen ? 'rotate-180' : ''
                                }`}
                                aria-hidden="true"
                              />
                            </button>
                            {emailAdvancedOpen && (
                              <div className="mt-2 space-y-2 pt-2 border-t border-base-100 dark:border-white/[0.06]">
                                <div className="grid grid-cols-2 gap-2">
                                  <div className="space-y-1">
                                    <label className="block text-[11px] text-base-600 dark:text-base-400">
                                      IMAP 서버 / 포트
                                    </label>
                                    <div className="flex gap-1">
                                      <input
                                        value={String(cfg.imapHost ?? presetInfo.imapHost)}
                                        onChange={(e) => setCfg(p.id, { imapHost: e.target.value })}
                                        className={`${INPUT_CLS} flex-1 min-w-0`}
                                      />
                                      <input
                                        type="number"
                                        value={Number(cfg.imapPort ?? presetInfo.imapPort)}
                                        onChange={(e) =>
                                          setCfg(p.id, { imapPort: Number(e.target.value) || 993 })
                                        }
                                        className={`${INPUT_CLS} w-16 tabular`}
                                      />
                                    </div>
                                  </div>
                                  <div className="space-y-1">
                                    <label className="block text-[11px] text-base-600 dark:text-base-400">
                                      SMTP 서버 / 포트
                                    </label>
                                    <div className="flex gap-1">
                                      <input
                                        value={String(cfg.smtpHost ?? presetInfo.smtpHost)}
                                        onChange={(e) => setCfg(p.id, { smtpHost: e.target.value })}
                                        className={`${INPUT_CLS} flex-1 min-w-0`}
                                      />
                                      <input
                                        type="number"
                                        value={Number(cfg.smtpPort ?? presetInfo.smtpPort)}
                                        onChange={(e) =>
                                          setCfg(p.id, { smtpPort: Number(e.target.value) || 465 })
                                        }
                                        className={`${INPUT_CLS} w-16 tabular`}
                                      />
                                    </div>
                                  </div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div className="space-y-1">
                                    <label className="block text-[11px] text-base-600 dark:text-base-400">
                                      확인 주기 (분)
                                    </label>
                                    <input
                                      type="number"
                                      min={1}
                                      max={60}
                                      value={Number(cfg.pollMinutes ?? 5)}
                                      onChange={(e) =>
                                        setCfg(p.id, { pollMinutes: Number(e.target.value) || 5 })
                                      }
                                      className={`${INPUT_CLS} w-full tabular`}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <label className="block text-[11px] text-base-600 dark:text-base-400">
                                      VIP 발신자 (쉼표 구분)
                                    </label>
                                    <input
                                      value={vipText}
                                      onChange={(e) => setVipText(e.target.value)}
                                      placeholder="boss@company.com"
                                      className={`${INPUT_CLS} w-full`}
                                    />
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="pt-1 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleConnect(p)}
                            className="h-7.5 px-3.5 rounded-full bg-base-900 text-white dark:bg-white dark:text-base-950 text-[11.5px] font-medium hover:opacity-90 disabled:opacity-50"
                          >
                            {busyId === p.id ? '확인 중…' : '연결하기'}
                          </button>
                          {p.configured && p.supportsPolling && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => void handleSync(p)}
                              className="h-7.5 px-3 rounded-full border border-base-200 dark:border-base-700 text-[11.5px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <RefreshCw size={11} aria-hidden="true" />
                              동기화
                            </button>
                          )}
                          {p.configured && p.id !== 'weather' && p.id !== 'calendar' && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => void handleDisconnect(p)}
                              className="h-7.5 px-2 text-[11px] text-base-400 hover:text-red-500 transition-colors"
                            >
                              연결 해제
                            </button>
                          )}
                          {fb && (
                            <span
                              className={`inline-flex flex-wrap items-center gap-1.5 text-[11px] ${
                                fb.ok
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-red-500 dark:text-red-400'
                              }`}
                            >
                              {fb.ok ? (
                                <CheckCircle2 size={12.5} aria-hidden="true" />
                              ) : (
                                <XCircle size={12.5} aria-hidden="true" />
                              )}
                              <span>{fb.text}</span>
                              {fb.actionUrl && (
                                <button
                                  type="button"
                                  onClick={() => openExternal(fb.actionUrl!)}
                                  className="inline-flex items-center gap-0.5 underline text-brand"
                                >
                                  <span>{fb.actionLabel ?? '열기'}</span>
                                  <ExternalLink size={10.5} aria-hidden="true" />
                                </button>
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
};
