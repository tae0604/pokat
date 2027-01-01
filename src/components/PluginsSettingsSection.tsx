import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FolderOpen,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { PluginCategory, PluginId, PluginInfo } from '../../shared/types';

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
  { label: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; hint: string }
> = {
  gmail: {
    label: 'Gmail',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    hint: 'Google 계정 2단계 인증 후 앱 비밀번호(16자리)를 입력하세요.',
  },
  naver: {
    label: '네이버 메일',
    imapHost: 'imap.naver.com',
    imapPort: 993,
    smtpHost: 'smtp.naver.com',
    smtpPort: 465,
    hint: '네이버 메일 환경설정에서 IMAP 사용을 켜고 애플리케이션 비밀번호를 입력하세요.',
  },
  kakao: {
    label: '카카오 / 다음',
    imapHost: 'imap.daum.net',
    imapPort: 993,
    smtpHost: 'smtp.daum.net',
    smtpPort: 465,
    hint: '다음 메일 설정에서 IMAP/SMTP 사용을 켜고 앱 비밀번호를 입력하세요.',
  },
  outlook: {
    label: 'Outlook',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    hint: 'Microsoft 계정 앱 비밀번호를 입력하세요 (SMTP STARTTLS 587).',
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

const SECRET_LABELS: Record<string, Record<string, { label: string; hint?: string }>> = {
  email: {
    appPassword: { label: '앱 비밀번호' },
  },
  calendar: {
    googleToken: { label: 'Google 액세스 토큰 (선택)', hint: '로컬 일정이나 ICS URL만 쓸 경우 비워 두세요.' },
  },
  discord: {
    webhookUrl: { label: '웹훅 URL', hint: '채널 알림 전송용 (읽기 없이 발송만 쓸 때 권장).' },
    botToken: { label: '봇 토큰 (선택)', hint: '채널 대화 읽기 기능 사용 시 입력하세요.' },
  },
  slack: {
    webhookUrl: { label: '웹훅 URL' },
    botToken: { label: '봇 토큰 (선택)' },
  },
  telegram: {
    botToken: { label: '봇 토큰 (@BotFather)' },
  },
  notion: {
    apiToken: { label: 'Internal Integration 토큰' },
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

export const PluginsSettingsSection: React.FC<PluginsSettingsSectionProps> = ({
  plugins,
  onPluginsChange,
}) => {
  const [expandedId, setExpandedId] = useState<PluginId | null>(null);
  const [draftConfig, setDraftConfig] = useState<Record<string, Record<string, unknown>>>({});
  const [draftSecrets, setDraftSecrets] = useState<Record<string, Record<string, string>>>({});
  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [feedUrlsText, setFeedUrlsText] = useState('');
  const [vipText, setVipText] = useState('');
  const [webhookEndpointsText, setWebhookEndpointsText] = useState('');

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

  const handleSave = async (p: PluginInfo) => {
    setBusyId(p.id);
    setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '저장 중…' } }));
    try {
      const config = buildFinalConfig(p);
      const secObj = draftSecrets[p.id] ?? {};
      const next = await window.pokat.savePluginConfig({
        pluginId: p.id,
        enabled: p.enabled,
        config,
        secrets: Object.keys(secObj).length > 0 ? secObj : undefined,
      });
      onPluginsChange(next);
      setDraftSecrets((prev) => ({ ...prev, [p.id]: {} }));
      setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '저장되었습니다.' } }));
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '저장 실패' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (p: PluginInfo) => {
    setBusyId(p.id);
    setFeedback((prev) => ({ ...prev, [p.id]: { ok: true, text: '연결 확인 중…' } }));
    try {
      const res = await window.pokat.testPlugin(p.id);
      setFeedback((prev) => ({ ...prev, [p.id]: { ok: res.ok, text: res.message } }));
      const refreshed = await window.pokat.getPlugins().catch(() => null);
      if (refreshed) onPluginsChange(refreshed);
    } catch (e) {
      setFeedback((prev) => ({
        ...prev,
        [p.id]: { ok: false, text: e instanceof Error ? e.message : '연결 확인 실패' },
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

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="text-[13px] font-medium text-base-900 dark:text-base-100">
          외부 서비스 플러그인
        </h3>
        <p className="text-[11.5px] leading-relaxed text-base-500 dark:text-base-400">
          모든 API 키와 앱 비밀번호는 Windows DPAPI로 암호화되어 이 PC에만 저장됩니다.
          백그라운드 감지는 GPU를 쓰지 않으며, 조건에 맞는 항목만 AI에게 전달됩니다.
        </p>
      </div>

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
                            <div className="space-y-1">
                              <label className="block text-[11px] text-base-600 dark:text-base-400">
                                데일리 노트 하위 폴더
                              </label>
                              <input
                                value={String(cfg.dailyNoteFolder ?? 'Daily')}
                                onChange={(e) => setCfg(p.id, { dailyNoteFolder: e.target.value })}
                                placeholder="Daily"
                                className={`${INPUT_CLS} w-full`}
                              />
                            </div>
                          </>
                        )}

                        {p.id === 'rss' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              피드 URL 목록 (한 줄에 하나)
                            </label>
                            <textarea
                              rows={3}
                              value={feedUrlsText}
                              onChange={(e) => setFeedUrlsText(e.target.value)}
                              placeholder="https://example.com/rss.xml"
                              className="w-full px-2.5 py-2 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400 resize-y"
                            />
                          </div>
                        )}

                        {p.id === 'calendar' && (
                          <>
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
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label className="block text-[11px] text-base-600 dark:text-base-400">
                                  사전 알림 (분)
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={120}
                                  value={Number(cfg.remindMinutes ?? 15)}
                                  onChange={(e) =>
                                    setCfg(p.id, { remindMinutes: Number(e.target.value) || 15 })
                                  }
                                  className={`${INPUT_CLS} w-full tabular`}
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="block text-[11px] text-base-600 dark:text-base-400">
                                  Google 캘린더 ID
                                </label>
                                <input
                                  value={String(cfg.googleCalendarId ?? 'primary')}
                                  onChange={(e) => setCfg(p.id, { googleCalendarId: e.target.value })}
                                  className={`${INPUT_CLS} w-full`}
                                />
                              </div>
                            </div>
                          </>
                        )}

                        {p.id === 'email' && (
                          <>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label className="block text-[11px] text-base-600 dark:text-base-400">
                                  메일 서비스
                                </label>
                                <span className="relative inline-flex items-center w-full">
                                  <select
                                    aria-label="메일 서비스"
                                    value={presetKey}
                                    onChange={(e) => {
                                      const nextP = e.target.value;
                                      const info = MAIL_PRESETS[nextP] ?? MAIL_PRESETS.gmail;
                                      setCfg(p.id, {
                                        preset: nextP,
                                        imapHost: info.imapHost || String(cfg.imapHost ?? ''),
                                        imapPort: info.imapPort,
                                        smtpHost: info.smtpHost || String(cfg.smtpHost ?? ''),
                                        smtpPort: info.smtpPort,
                                      });
                                    }}
                                    className={`${INPUT_CLS} appearance-none pe-7 w-full cursor-pointer`}
                                  >
                                    {Object.entries(MAIL_PRESETS).map(([k, v]) => (
                                      <option key={k} value={k}>
                                        {v.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown
                                    size={13}
                                    className="pointer-events-none absolute right-2 text-base-400"
                                    aria-hidden="true"
                                  />
                                </span>
                              </div>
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
                                    onChange={(e) => setCfg(p.id, { imapPort: Number(e.target.value) || 993 })}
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
                                    onChange={(e) => setCfg(p.id, { smtpPort: Number(e.target.value) || 465 })}
                                    className={`${INPUT_CLS} w-16 tabular`}
                                  />
                                </div>
                              </div>
                            </div>
                            <div className="space-y-1">
                              <label className="block text-[11px] text-base-600 dark:text-base-400">
                                예외 VIP 발신자 (쉼표 구분)
                              </label>
                              <input
                                value={vipText}
                                onChange={(e) => setVipText(e.target.value)}
                                placeholder="boss@company.com, bank.co.kr"
                                className={`${INPUT_CLS} w-full`}
                              />
                            </div>
                          </>
                        )}

                        {(p.id === 'discord' || p.id === 'slack') && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 채널 ID (봇 사용 시 선택)
                            </label>
                            <input
                              value={String(cfg.channelId ?? '')}
                              onChange={(e) => setCfg(p.id, { channelId: e.target.value })}
                              placeholder="채널 ID"
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'telegram' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 Chat ID
                            </label>
                            <input
                              value={String(cfg.chatId ?? '')}
                              onChange={(e) => setCfg(p.id, { chatId: e.target.value })}
                              placeholder="123456789"
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'notion' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 데이터베이스 ID (페이지 생성용)
                            </label>
                            <input
                              value={String(cfg.defaultDatabaseId ?? '')}
                              onChange={(e) => setCfg(p.id, { defaultDatabaseId: e.target.value })}
                              placeholder="32자리 데이터베이스 ID"
                              className={`${INPUT_CLS} w-full`}
                            />
                          </div>
                        )}

                        {p.id === 'github' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] text-base-600 dark:text-base-400">
                              기본 저장소 (owner/repo)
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
                              기본 프로젝트 ID (선택)
                            </label>
                            <input
                              value={String(cfg.projectId ?? '')}
                              onChange={(e) => setCfg(p.id, { projectId: e.target.value })}
                              placeholder="비워 두면 전체 할 일 조회"
                              className={`${INPUT_CLS} w-full`}
                            />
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

                        <div className="pt-1 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleSave(p)}
                            className="h-7.5 px-3 rounded-full bg-base-900 text-white dark:bg-white dark:text-base-950 text-[11.5px] font-medium hover:opacity-90 disabled:opacity-50"
                          >
                            저장
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleTest(p)}
                            className="h-7.5 px-3 rounded-full border border-base-200 dark:border-base-700 text-[11.5px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 disabled:opacity-50"
                          >
                            연결 테스트
                          </button>
                          {p.supportsPolling && (
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => void handleSync(p)}
                              className="h-7.5 px-3 rounded-full border border-base-200 dark:border-base-700 text-[11.5px] text-base-700 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-800 inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <RefreshCw size={11} aria-hidden="true" />
                              지금 동기화
                            </button>
                          )}
                          {fb && (
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] ${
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
