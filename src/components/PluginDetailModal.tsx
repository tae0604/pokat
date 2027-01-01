import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  OAuthBrokerStatus,
  OAuthProviderId,
  PluginId,
  PluginInfo,
} from '../../shared/types';
import { PluginBrandIcon, ProviderBadgeIcon } from './PluginBrandIcon';

interface PluginDetailModalProps {
  plugin: PluginInfo;
  brokerStatus: OAuthBrokerStatus | null;
  onRefreshBroker: () => Promise<void>;
  onPluginsChange: (next: PluginInfo[]) => void;
  onRunPrompt?: (prompt: string) => void;
  onClose: () => void;
  initialTab?: DetailTab;
  variant?: 'modal' | 'page';
}

export type DetailTab = 'overview' | 'tools' | 'advanced';

const PROVIDER_META: Record<
  OAuthProviderId,
  { name: string }
> = {
  google: { name: 'Google' },
  microsoft: { name: 'Microsoft' },
  github: { name: 'GitHub' },
  discord: { name: 'Discord' },
  notion: { name: 'Notion' },
  slack: { name: 'Slack' },
  todoist: { name: 'Todoist' },
};

const PLUGIN_EXAMPLES: Record<PluginId, string[]> = {
  email: [
    '오늘 안 읽은 Gmail 요약해줘',
    '방금 온 중요 메일에 답장 초안 써줘',
    '최근 영수증이나 결제 메일 찾아줘',
  ],
  outlook: [
    '안 읽은 Outlook 메일 요약해줘',
    '이번 주 Outlook 일정 확인해줘',
    '최근 받은 업무 메일 찾아줘',
  ],
  imap_mail: [
    '네이버 메일에서 안 읽은 메일 보여줘',
    '카카오 메일 최근 내역 요약해줘',
    '특정 보낸 사람 메일 검색해줘',
  ],
  calendar: [
    '오늘이랑 내일 일정 알려줘',
    '내일 오후 3시에 디자인 회의 일정 추가해줘',
    '이번 주 남은 약속 정리해줘',
  ],
  gdrive: [
    '최근 수정한 Google 드라이브 문서 보여줘',
    '드라이브에서 회의록 파일 찾아서 요약해줘',
    '프로젝트 정리 스프레드시트 찾아줘',
  ],
  discord: [
    '디스코드 채널에 작업 완료 알림 보내줘',
    '디스코드 최근 메시지 확인해줘',
    '오늘 브리핑 결과를 디스코드로 공유해줘',
  ],
  slack: [
    '슬랙 채널 목록 불러와줘',
    '팀 채널 최근 대화 요약해줘',
    '슬랙에 오늘 할 일 진행 상황 남겨줘',
  ],
  notion: [
    '노션에서 회의록 페이지 찾아줘',
    '오늘 대화 요약을 노션 새 페이지로 저장해줘',
    '노션 프로젝트 메모 읽어줘',
  ],
  telegram: [
    '텔레그램으로 테스트 알림 보내줘',
    '텔레그램에 새로 온 메시지 확인해줘',
    '중요한 메일 오면 텔레그램으로 알려줘',
  ],
  github: [
    '읽지 않은 GitHub 알림 확인해줘',
    '내 저장소 열린 이슈 목록 보여줘',
    '방금 발견한 버그를 이슈로 등록해줘',
  ],
  todoist: [
    '오늘 마감인 Todoist 할 일 보여줘',
    '내일 오전 장보기 할 일 추가해줘',
    '완료한 항목 정리해서 완료 처리해줘',
  ],
  obsidian: [
    '옵시디언 볼트에서 최근 메모 찾아줘',
    '오늘 데일리 노트에 작업 요약 추가해줘',
    '프로젝트 관련 마크다운 노트 검색해줘',
  ],
  rss: [
    '구독 중인 피드에 새 글 올라왔는지 확인해줘',
    '유튜브 새 영상 소식 요약해줘',
    '최근 올라온 블로그 글 목록 보여줘',
  ],
  weather: [
    '오늘 서울 날씨랑 주간 예보 알려줘',
    '내일 비 오는지 확인해줘',
    '부산 지금 기온 어때?',
  ],
  webhook: [
    '등록된 웹훅 목록 확인해줘',
    '홈 자동화 웹훅 호출해줘',
    '작업 끝나면 외부 자동화 주소로 신호 보내줘',
  ],
};

const PLUGIN_TOOLS_LIST: Record<PluginId, Array<{ name: string; desc: string }>> = {
  email: [
    { name: '메일 목록 및 검색', desc: '안 읽은 Gmail과 키워드 기반 메일 검색' },
    { name: '메일 본문 읽기', desc: '선택한 메일 스레드 내용 확인' },
    { name: '초안 작성 및 발송', desc: 'Gmail 초안 저장 및 승인 후 답장 발송' },
  ],
  outlook: [
    { name: 'Outlook 메일 조회 및 검색', desc: 'Microsoft 계정 받은편지함 조회' },
    { name: '메일 발송', desc: '승인 후 Outlook 메일 발송' },
    { name: 'Outlook 캘린더 조회', desc: '다가오는 Outlook 일정 확인' },
  ],
  imap_mail: [
    { name: 'IMAP 메일 조회 및 검색', desc: '네이버, 카카오, 일반 메일함 확인' },
    { name: 'SMTP 발송', desc: '승인 후 연결된 계정으로 답장 발송' },
  ],
  calendar: [
    { name: '일정 조회', desc: 'Google 캘린더, ICS, 로컬 일정 통합 조회' },
    { name: '일정 추가 및 삭제', desc: '새 일정 등록과 다가오는 일정 알림' },
  ],
  gdrive: [
    { name: '파일 목록 및 검색', desc: '드라이브 파일 이름과 본문 키워드 검색' },
    { name: '문서 읽기', desc: 'Docs, Sheets, Slides, 텍스트 파일 내용 추출' },
  ],
  discord: [
    { name: '메시지 전송', desc: '웹훅 또는 봇으로 채널 알림 발송' },
    { name: '채널 대화 읽기', desc: '봇 토큰 연결 시 최근 메시지 확인' },
  ],
  slack: [
    { name: '채널 조회 및 전송', desc: '워크스페이스 채널 목록과 메시지 전송' },
    { name: '최근 대화 읽기', desc: '지정한 채널의 최근 메시지 요약' },
  ],
  notion: [
    { name: '페이지 검색 및 읽기', desc: '노션 페이지와 데이터베이스 내용 조회' },
    { name: '새 페이지 및 메모 추가', desc: '조사 결과나 회의록 자동 기록' },
  ],
  telegram: [
    { name: '알림 전송', desc: '지정한 텔레그램 채팅방으로 메시지 전송' },
    { name: '메시지 수신 감지', desc: '외부에서 보낸 메시지 주기적 확인' },
  ],
  github: [
    { name: '알림 확인', desc: '읽지 않은 GitHub 알림 실시간 감지' },
    { name: '이슈 관리', desc: '열린 이슈 조회, 생성, 댓글 작성' },
  ],
  todoist: [
    { name: '할 일 조회', desc: '전체 또는 특정 프로젝트 할 일 목록 확인' },
    { name: '추가 및 완료 처리', desc: '대화 중 할 일 등록 및 완료 체크' },
  ],
  obsidian: [
    { name: '볼트 검색 및 읽기', desc: '로컬 마크다운 노트 검색과 내용 확인' },
    { name: '데일리 노트 기록', desc: '오늘 날짜 노트에 시간별 메모 추가' },
  ],
  rss: [
    { name: '피드 목록 조회', desc: '블로그, 뉴스, 유튜브 채널 최신 글 확인' },
    { name: '새 글 자동 감지', desc: '설정한 주기마다 신규 업로드 확인' },
  ],
  weather: [
    { name: '현재 날씨 및 예보', desc: '별도 로그인 없이 실시간 기온과 5일 예보 조회' },
  ],
  webhook: [
    { name: '외부 엔드포인트 호출', desc: 'Home Assistant, n8n, Zapier 등으로 HTTP 전송' },
  ],
};

const MAIL_PRESETS: Record<
  string,
  {
    label: string;
    imapHost: string;
    imapPort: number;
    smtpHost: string;
    smtpPort: number;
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
    guideUrl: 'https://myaccount.google.com/apppasswords',
    guideLabel: '앱 비밀번호 발급',
  },
  naver: {
    label: '네이버',
    imapHost: 'imap.naver.com',
    imapPort: 993,
    smtpHost: 'smtp.naver.com',
    smtpPort: 465,
    guideUrl: 'https://nid.naver.com/user2/help/myInfoV2?m=viewSecurity',
    guideLabel: '앱 비밀번호 발급',
  },
  kakao: {
    label: '카카오',
    imapHost: 'imap.daum.net',
    imapPort: 993,
    smtpHost: 'smtp.daum.net',
    smtpPort: 465,
    guideUrl: 'https://mail.daum.net/hanmail/option/imap',
    guideLabel: 'IMAP 설정 열기',
  },
  outlook: {
    label: 'Outlook',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    guideUrl: 'https://account.live.com/proofs/AppPassword',
    guideLabel: '앱 비밀번호 발급',
  },
  custom: {
    label: '직접 입력',
    imapHost: '',
    imapPort: 993,
    smtpHost: '',
    smtpPort: 465,
  },
};

const PLUGIN_GUIDE_LINKS: Partial<Record<PluginId, { label: string; url: string }>> = {
  slack: { label: 'Slack 앱/토큰 발급', url: 'https://api.slack.com/apps' },
  telegram: { label: 'BotFather 열기', url: 'https://t.me/BotFather' },
  notion: { label: 'Notion 토큰 발급', url: 'https://www.notion.so/profile/integrations' },
  github: {
    label: 'GitHub 토큰 발급',
    url: 'https://github.com/settings/tokens/new?description=Pokat&scopes=notifications,repo',
  },
  todoist: {
    label: 'Todoist 토큰 발급',
    url: 'https://app.todoist.com/app/settings/integrations/developer',
  },
};

const INPUT_CLS = 'field';

const openExternal = (url: string) => {
  void window.pokat.openApp(url).catch(() => {});
};

export const PluginDetailModal: React.FC<PluginDetailModalProps> = ({
  plugin,
  brokerStatus,
  onRefreshBroker,
  onPluginsChange,
  onRunPrompt,
  onClose,
  initialTab = 'overview',
  variant = 'modal',
}) => {
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [cfg, setCfg] = useState<Record<string, unknown>>({ ...(plugin.config ?? {}) });
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [showImapAdv, setShowImapAdv] = useState(false);
  const [showOAuthAdv, setShowOAuthAdv] = useState(false);

  const [loginBusyProvider, setLoginBusyProvider] = useState<OAuthProviderId | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [options, setOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [tgBotUrl, setTgBotUrl] = useState('');
  const [rssInput, setRssInput] = useState('');
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');

  const [brokerUrlInput, setBrokerUrlInput] = useState(brokerStatus?.brokerUrl ?? '');
  const [localGClientId, setLocalGClientId] = useState('');
  const [localGClientSecret, setLocalGClientSecret] = useState('');

  useEffect(() => {
    setCfg({ ...(plugin.config ?? {}) });
  }, [plugin.id, plugin.config]);

  useEffect(() => {
    setBrokerUrlInput(brokerStatus?.brokerUrl ?? '');
  }, [brokerStatus?.brokerUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Close the detail page before the settings window handles Escape.
        e.preventDefault();
        e.stopPropagation();
        if (loginBusyProvider) void window.pokat.oauthCancelLogin();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [loginBusyProvider, onClose]);

  const handleClose = () => {
    if (loginBusyProvider) {
      void window.pokat.oauthCancelLogin();
    }
    onClose();
  };

  const accounts = plugin.accounts ?? [];
  const oauthProviders = plugin.oauthProviders ?? [];
  const hasOAuth = oauthProviders.length > 0;
  const connected = plugin.enabled && plugin.configured;

  const canLoginWith = (prov: OAuthProviderId): boolean => {
    if (prov === 'google' && brokerStatus?.hasLocalGoogleClient) return true;
    if (brokerStatus?.configured && brokerStatus.reachable) {
      return brokerStatus.providers[prov] !== false;
    }
    return false;
  };

  const handleOAuthLogin = async (prov: OAuthProviderId) => {
    setFeedback(null);
    setLoginBusyProvider(prov);
    try {
      const res = await window.pokat.oauthStartLogin(plugin.id, prov);
      if (res.plugins) onPluginsChange(res.plugins);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('OAUTH_NOT_CONFIGURED')) {
        setFeedback({
          ok: false,
          text: 'OAuth 중계 서버가 아직 연결되지 않았습니다. 고급 설정에서 서버 주소를 입력하거나 수동 연결을 사용하세요.',
        });
      } else {
        setFeedback({ ok: false, text: msg });
      }
    } finally {
      setLoginBusyProvider(null);
    }
  };

  const handleDisconnect = async (accountId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = await window.pokat.oauthDisconnectAccount(plugin.id, accountId);
      onPluginsChange(next);
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectManual = async (overrideCfg?: Record<string, unknown>) => {
    setBusy(true);
    setFeedback(null);
    try {
      const nextCfg = overrideCfg ?? cfg;
      const nonEmptySecrets: Record<string, string> = {};
      for (const [k, v] of Object.entries(secrets)) {
        if (v.trim()) nonEmptySecrets[k] = v.trim();
      }
      const res = await window.pokat.connectPlugin({
        pluginId: plugin.id,
        config: nextCfg,
        secrets: Object.keys(nonEmptySecrets).length > 0 ? nonEmptySecrets : undefined,
      });
      onPluginsChange(res.plugins);
      setSecrets({});
      if (res.extra?.botUrl) setTgBotUrl(res.extra.botUrl);
      if (res.extra?.detectedChatId) {
        setCfg((p) => ({ ...p, chatId: res.extra?.detectedChatId }));
      }
      setFeedback({ ok: res.ok, text: res.message });
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.pokat.testPlugin(plugin.id);
      setFeedback({ ok: res.ok, text: res.message });
      onPluginsChange(await window.pokat.getPlugins());
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.pokat.syncPluginsNow(plugin.id);
      setFeedback({ ok: res.ok, text: res.summary });
      onPluginsChange(await window.pokat.getPlugins());
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadOptions = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.pokat.fetchPluginOptions(plugin.id);
      setOptions(res.items ?? []);
      if (res.botUrl) setTgBotUrl(res.botUrl);
      if ((res.items ?? []).length === 0) {
        setFeedback({
          ok: false,
          text:
            plugin.id === 'telegram'
              ? '봇과 대화를 먼저 시작한 뒤 다시 눌러주세요.'
              : '불러올 항목이 없습니다.',
        });
      }
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOAuthServer = async (reset = false) => {
    setBusy(true);
    setFeedback(null);
    try {
      await window.pokat.oauthSaveLocalConfig({
        brokerUrl: reset ? undefined : brokerUrlInput.trim(),
        googleClientId: reset ? '' : localGClientId.trim() || undefined,
        googleClientSecret: reset ? '' : localGClientSecret.trim() || undefined,
      });
      setLocalGClientId('');
      setLocalGClientSecret('');
      await onRefreshBroker();
      setFeedback({ ok: true, text: 'OAuth 서버 설정을 저장했습니다.' });
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnabled = async (next: boolean) => {
    const res = await window.pokat.savePluginConfig({
      pluginId: plugin.id,
      enabled: next,
      config: cfg,
    });
    onPluginsChange(res);
  };

  const renderSecretInput = (field: string, label: string, placeholder: string) => {
    const saved = Boolean(plugin.secretStatus?.[field]);
    const shown = Boolean(showSecrets[field]);
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-base-700 dark:text-base-300">
            {label}
          </label>
          {saved && (
            <span className="text-[11px] text-base-500">저장됨</span>
          )}
        </div>
        <div className="relative">
          <input
            type={shown ? 'text' : 'password'}
            value={secrets[field] ?? ''}
            onChange={(e) => setSecrets((p) => ({ ...p, [field]: e.target.value }))}
            placeholder={saved ? '변경하려면 새 값을 입력' : placeholder}
            className={`${INPUT_CLS} w-full pr-8`}
          />
          <button
            type="button"
            aria-label={shown ? '숨기기' : '보기'}
            onClick={() => setShowSecrets((p) => ({ ...p, [field]: !shown }))}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-base-400 hover:text-base-700 dark:hover:text-base-200"
          >
            {shown ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
      </div>
    );
  };

  const examples = PLUGIN_EXAMPLES[plugin.id] ?? [];
  const toolItems = PLUGIN_TOOLS_LIST[plugin.id] ?? [];
  const mailPreset = String(cfg.preset ?? (plugin.id === 'imap_mail' ? 'naver' : 'gmail'));
  const feedUrls = Array.isArray(cfg.feedUrls) ? (cfg.feedUrls as string[]) : [];
  const webhookEps = Array.isArray(cfg.endpoints)
    ? (cfg.endpoints as Array<{ name: string; url: string }>)
    : [];
  const guide = PLUGIN_GUIDE_LINKS[plugin.id];

  const renderNonOAuthSetup = () => {
    if (plugin.id === 'imap_mail') {
      const imapPresets = ['naver', 'kakao', 'custom'];
      const curKey = imapPresets.includes(mailPreset) ? mailPreset : 'naver';
      return (
        <div className="rounded-lg border hairline p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-base-900 dark:text-base-100">
              이메일 계정 (앱 비밀번호)
            </span>
            {MAIL_PRESETS[curKey]?.guideUrl && (
              <button
                type="button"
                onClick={() => openExternal(MAIL_PRESETS[curKey].guideUrl!)}
                className="inline-flex items-center gap-1 text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100 hover:underline"
              >
                <span>{MAIL_PRESETS[curKey].guideLabel}</span>
                <ExternalLink size={11} />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {imapPresets.map((key) => {
              const p = MAIL_PRESETS[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() =>
                    setCfg((prev) => ({
                      ...prev,
                      preset: key,
                      ...(key !== 'custom'
                        ? {
                            imapHost: p.imapHost,
                            imapPort: p.imapPort,
                            smtpHost: p.smtpHost,
                            smtpPort: p.smtpPort,
                          }
                        : {}),
                    }))
                  }
                  className={`h-7 px-3 rounded-lg text-xs border transition-colors ${
                    curKey === key
                      ? 'bg-base-900 text-white dark:bg-white dark:text-base-900 border-transparent font-medium'
                      : 'hairline text-base-600 dark:text-base-400 hover-fill'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="space-y-2">
            <input
              value={String(cfg.email ?? '')}
              onChange={(e) => setCfg((p) => ({ ...p, email: e.target.value }))}
              placeholder="이메일 주소"
              className={`${INPUT_CLS} w-full`}
            />
            {renderSecretInput('appPassword', '앱 비밀번호', '앱 비밀번호 입력')}
          </div>
          <button
            type="button"
            onClick={() => setShowImapAdv((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100"
          >
            {showImapAdv ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>IMAP / SMTP 서버 설정</span>
          </button>
          {showImapAdv && (
            <div className="grid grid-cols-[1fr_76px] gap-2">
              <input
                value={String(cfg.imapHost ?? '')}
                onChange={(e) => setCfg((p) => ({ ...p, imapHost: e.target.value }))}
                placeholder="IMAP 서버"
                className={INPUT_CLS}
              />
              <input
                type="number"
                value={Number(cfg.imapPort ?? 993)}
                onChange={(e) => setCfg((p) => ({ ...p, imapPort: Number(e.target.value) }))}
                className={INPUT_CLS}
              />
              <input
                value={String(cfg.smtpHost ?? '')}
                onChange={(e) => setCfg((p) => ({ ...p, smtpHost: e.target.value }))}
                placeholder="SMTP 서버"
                className={INPUT_CLS}
              />
              <input
                type="number"
                value={Number(cfg.smtpPort ?? 465)}
                onChange={(e) => setCfg((p) => ({ ...p, smtpPort: Number(e.target.value) }))}
                className={INPUT_CLS}
              />
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConnectManual()}
              className="btn-primary"
            >
              연결하기
            </button>
          </div>
        </div>
      );
    }

    if (plugin.id === 'weather') {
      return (
        <div className="space-y-3 rounded-lg border hairline p-4">
          <div className="text-[13px] font-medium text-base-900 dark:text-base-100">
            기본 도시
          </div>
          <div className="flex gap-2">
            <input
              value={String(cfg.city ?? '서울')}
              onChange={(e) => setCfg((p) => ({ ...p, city: e.target.value }))}
              placeholder="기본 도시 (예: 서울, 부산)"
              className={`${INPUT_CLS} flex-1 min-w-0`}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConnectManual()}
              className="btn-primary"
            >
              저장
            </button>
          </div>
        </div>
      );
    }

    if (plugin.id === 'obsidian') {
      return (
        <div className="space-y-3 rounded-lg border hairline p-4">
          <div className="text-[13px] font-medium text-base-900 dark:text-base-100">
            Obsidian 볼트 폴더
          </div>
          <div className="flex gap-2">
            <input
              value={String(cfg.vaultPath ?? '')}
              onChange={(e) => setCfg((p) => ({ ...p, vaultPath: e.target.value }))}
              placeholder="C:\Users\...\MyVault"
              className={`${INPUT_CLS} flex-1 min-w-0`}
            />
            <button
              type="button"
              onClick={async () => {
                const picked = await window.pokat.pickFolder();
                if (picked) setCfg((p) => ({ ...p, vaultPath: picked }));
              }}
              className="btn-secondary"
            >
              <FolderOpen size={13} />
              <span>선택</span>
            </button>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConnectManual()}
              className="btn-primary"
            >
              연결하기
            </button>
          </div>
        </div>
      );
    }

    if (plugin.id === 'rss') {
      return (
        <div className="space-y-3 rounded-lg border hairline p-4">
          <div className="text-[13px] font-medium text-base-900 dark:text-base-100">
            피드 주소 추가
          </div>
          <div className="flex gap-2">
            <input
              value={rssInput}
              onChange={(e) => setRssInput(e.target.value)}
              placeholder="https://www.youtube.com/@채널명 또는 RSS 주소"
              className={`${INPUT_CLS} flex-1 min-w-0`}
            />
            <button
              type="button"
              disabled={busy || !rssInput.trim()}
              onClick={() => {
                const u = rssInput.trim();
                if (!u) return;
                const nextUrls = feedUrls.includes(u) ? feedUrls : [...feedUrls, u];
                const nextCfg = { ...cfg, feedUrls: nextUrls };
                setCfg(nextCfg);
                setRssInput('');
                void handleConnectManual(nextCfg);
              }}
              className="btn-primary"
            >
              <Plus size={13} />
              <span>추가</span>
            </button>
          </div>
          {feedUrls.length > 0 && (
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06] border-t hairline pt-1">
              {feedUrls.map((u) => (
                <div
                  key={u}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <span className="truncate text-base-700 dark:text-base-300">{u}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextUrls = feedUrls.filter((x) => x !== u);
                      const nextCfg = { ...cfg, feedUrls: nextUrls };
                      setCfg(nextCfg);
                      void handleConnectManual(nextCfg);
                    }}
                    className="text-base-400 hover:text-red-500 shrink-0"
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (plugin.id === 'telegram') {
      return (
        <div className="space-y-3 rounded-lg border hairline p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-base-900 dark:text-base-100">
              Telegram 봇 연결
            </span>
            {guide && (
              <button
                type="button"
                onClick={() => openExternal(guide.url)}
                className="inline-flex items-center gap-1 text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100 hover:underline"
              >
                <span>{guide.label}</span>
                <ExternalLink size={11} />
              </button>
            )}
          </div>
          {renderSecretInput('botToken', '봇 토큰', '123456789:AAH...')}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-base-600 dark:text-base-400">
                Chat ID
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLoadOptions()}
                className="text-xs text-base-600 dark:text-base-400 hover:text-base-900 dark:hover:text-base-100 hover:underline"
              >
                목록에서 찾기
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={String(cfg.chatId ?? '')}
                onChange={(e) => setCfg((p) => ({ ...p, chatId: e.target.value }))}
                placeholder="봇과 대화 시작 후 찾기"
                className={`${INPUT_CLS} flex-1 min-w-0`}
              />
              {tgBotUrl && (
                <button
                  type="button"
                  onClick={() => openExternal(tgBotUrl)}
                  className="btn-secondary text-xs"
                >
                  봇 열기
                </button>
              )}
            </div>
            {options.length > 0 && (
              <div className="relative mt-1">
                <select
                  value={String(cfg.chatId ?? '')}
                  onChange={(e) => setCfg((p) => ({ ...p, chatId: e.target.value }))}
                  className={`${INPUT_CLS} w-full appearance-none pr-8`}
                >
                  <option value="">대화방 선택</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-base-400" />
              </div>
            )}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConnectManual()}
              className="btn-primary"
            >
              연결하기
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-3 rounded-lg border hairline p-4">
        <div className="text-[13px] font-medium text-base-900 dark:text-base-100">
          웹훅 등록
        </div>
        <div className="grid grid-cols-[120px_1fr_auto] gap-2">
          <input
            value={whName}
            onChange={(e) => setWhName(e.target.value)}
            placeholder="이름 (예: 조명)"
            className={INPUT_CLS}
          />
          <input
            value={whUrl}
            onChange={(e) => setWhUrl(e.target.value)}
            placeholder="https://..."
            className={INPUT_CLS}
          />
          <button
            type="button"
            disabled={!whName.trim() || !whUrl.trim()}
            onClick={() => {
              const nextEps = [...webhookEps, { name: whName.trim(), url: whUrl.trim() }];
              const nextCfg = { ...cfg, endpoints: nextEps };
              setCfg(nextCfg);
              setWhName('');
              setWhUrl('');
              void handleConnectManual(nextCfg);
            }}
            className="btn-primary"
          >
            추가
          </button>
        </div>
        {webhookEps.length > 0 && (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06] border-t hairline pt-1">
            {webhookEps.map((ep, i) => (
              <div
                key={`${ep.name}-${i}`}
                className="flex items-center justify-between gap-2 py-2 text-xs"
              >
                <span className="truncate text-base-600 dark:text-base-400">
                  <span className="font-medium text-base-900 dark:text-base-100">{ep.name}</span>{' '}
                  {ep.url}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextEps = webhookEps.filter((_, idx) => idx !== i);
                    const nextCfg = { ...cfg, endpoints: nextEps };
                    setCfg(nextCfg);
                    void handleConnectManual(nextCfg);
                  }}
                  className="text-base-400 hover:text-red-500 shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        {renderSecretInput('authHeader', 'Authorization 헤더 (선택)', 'Bearer ...')}
      </div>
    );
  };

  const isPage = variant === 'page';

  const inner = (
    <div className={isPage ? 'flex flex-col space-y-5' : 'flex flex-col flex-1 min-h-0'}>
      {/* Header */}
      <div className={isPage ? 'space-y-4' : 'px-6 pt-5 pb-4 shrink-0'}>
        {isPage && (
          <button
            type="button"
            onClick={handleClose}
            className="btn-ghost h-7 -ml-2 px-2 text-xs text-base-500"
          >
            <ChevronLeft size={14} strokeWidth={1.75} />
            <span>플러그인</span>
          </button>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <PluginBrandIcon pluginId={plugin.id} size={32} />
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h3 className="text-[15px] font-semibold text-base-950 dark:text-base-0 truncate">
                  {plugin.name}
                </h3>
                <span className="inline-flex items-center gap-1.5 text-xs text-base-500 shrink-0">
                  <span
                    className={`size-1.5 rounded-full ${
                      connected ? 'bg-emerald-500' : 'bg-base-300 dark:bg-white/[0.22]'
                    }`}
                  />
                  <span>{connected ? '연결됨' : '미연결'}</span>
                </span>
              </div>
              <p className="mt-0.5 text-xs text-base-500 truncate">
                {plugin.description}
              </p>
            </div>
          </div>
          {!isPage && (
            <button
              type="button"
              onClick={handleClose}
              aria-label="상세 창 닫기"
              className="btn-ghost size-7 p-0"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Tab Bar */}
      <div
        className={`flex items-center gap-5 border-b hairline shrink-0 ${
          isPage ? '' : 'px-6'
        }`}
      >
        {(
          [
            { id: 'overview', label: '개요' },
            { id: 'tools', label: '도구' },
            { id: 'advanced', label: '고급 설정' },
          ] as Array<{ id: DetailTab; label: string }>
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`relative pb-2.5 text-[13px] transition-colors ${
                active
                  ? 'text-base-950 dark:text-base-0 font-medium'
                  : 'text-base-500 hover:text-base-800 dark:hover:text-base-200'
              }`}
            >
              {t.label}
              {active && (
                <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-base-950 dark:bg-base-0" />
              )}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div
        className={
          isPage
            ? 'space-y-6 pb-2'
            : 'flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5'
        }
      >
        {tab === 'overview' && (
          <>
            {hasOAuth ? (
              <div className="space-y-3">
                {oauthProviders.includes('google') && (
                  <details className="text-xs text-base-600 dark:text-base-400 leading-relaxed">
                    <summary className="cursor-pointer">Google 로그인 문제 해결</summary>
                    <div className="flex gap-2 items-center my-2">
                      <span>{brokerStatus?.hasLocalGoogleClient?'개인 데스크톱 클라이언트':brokerStatus?.providers.google?'Google 중계 서버 사용 가능':'중계 서버 설정 확인 필요'}</span>
                      {accounts.length>0 && <button type="button" className="btn-secondary" disabled={busy} onClick={()=>void handleTest()}>연결 검사</button>}
                    </div>
                    <p className="mt-2">403 access_denied가 뜨면 테스트 사용자 등록 여부를 확인하세요. 테스트 모드에서는 7일 뒤 다시 로그인해야 할 수 있습니다. 공용 앱은 운영자가 게시와 검토를 진행해야 합니다.</p>
                    <p>개인 프로젝트를 쓰려면 고급 설정에서 Google 데스크톱 앱 클라이언트를 저장한 뒤 다시 연결하세요.</p>
                    <button className="mt-1 underline" onClick={() => openExternal('https://console.cloud.google.com/auth/audience')}>Google 인증 플랫폼 열기</button>
                  </details>
                )}
                {oauthProviders.map((prov) => {
                  const pMeta = PROVIDER_META[prov];
                  const provAccounts = accounts.filter((a) => a.provider === prov);
                  const isLoggingIn = loginBusyProvider === prov;
                  const available = canLoginWith(prov);

                  return (
                    <div
                      key={prov}
                      className="rounded-lg border hairline divide-y divide-black/[0.06] dark:divide-white/[0.06]"
                    >
                      {provAccounts.length === 0 ? (
                        <div className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ProviderBadgeIcon provider={prov} size={18} />
                            <span className="text-[13px] font-medium text-base-900 dark:text-base-100">
                              {pMeta.name}
                            </span>
                          </div>
                          {isLoggingIn ? (
                            <button
                              type="button"
                              onClick={() => void window.pokat.oauthCancelLogin()}
                              className="btn-secondary h-7 px-2.5 text-xs"
                            >
                              취소
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy || Boolean(loginBusyProvider)}
                              onClick={() => void handleOAuthLogin(prov)}
                              className="btn-primary h-8 px-3.5 text-xs"
                            >
                              로그인
                            </button>
                          )}
                        </div>
                      ) : (
                        provAccounts.map((acc) => (
                          <div
                            key={acc.accountId}
                            className="flex items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {acc.avatarUrl ? (
                                <img
                                  src={acc.avatarUrl}
                                  alt=""
                                  className="size-5 rounded-full object-cover shrink-0"
                                />
                              ) : (
                                <ProviderBadgeIcon provider={prov} size={16} />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-[13px] font-medium text-base-900 dark:text-base-100 truncate">
                                    {acc.email || acc.displayName}
                                  </span>
                                  {acc.isDefault && (
                                    <span className="text-[11px] text-base-500 shrink-0">
                                      기본
                                    </span>
                                  )}
                                </div>
                                {acc.workspaceName && (
                                  <div className="text-xs text-base-500 truncate">
                                    {acc.workspaceName}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={busy || Boolean(loginBusyProvider)}
                                onClick={() => void handleOAuthLogin(prov)}
                                className="btn-secondary h-7 px-2.5 text-xs"
                              >
                                계정 추가
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDisconnect(acc.accountId)}
                                className="btn-ghost h-7 px-2 text-xs hover:text-red-600 dark:hover:text-red-400"
                              >
                                연결 해제
                              </button>
                            </div>
                          </div>
                        ))
                      )}

                      {isLoggingIn && (
                        <div className="flex items-center gap-2 px-4 py-2.5 text-xs text-base-500">
                          <Loader2 size={13} className="animate-spin shrink-0" />
                          <span>브라우저에서 로그인을 완료해 주세요</span>
                        </div>
                      )}

                      {!available && provAccounts.length === 0 && !isLoggingIn && (
                        <div className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs text-base-500">
                          <span>
                            {brokerStatus?.configured && brokerStatus.reachable
                              ? '서버에 OAuth 앱 키가 등록되지 않았습니다.'
                              : 'OAuth 서버에 연결할 수 없습니다.'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setTab('advanced')}
                            className="text-base-700 dark:text-base-300 hover:underline shrink-0"
                          >
                            고급 설정
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {plugin.id === 'calendar' && (
                  <button
                    type="button"
                    onClick={() => setTab('advanced')}
                    className="text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100 inline-flex items-center gap-1"
                  >
                    <span>ICS 구독 주소, 알림 설정</span>
                    <ChevronRight size={12} />
                  </button>
                )}
              </div>
            ) : (
              renderNonOAuthSetup()
            )}

            {connected && (
              <div className="flex items-center justify-between py-3 border-t hairline text-[13px] text-base-800 dark:text-base-200">
                <span>백그라운드 동기화</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={plugin.enabled}
                  onClick={() => void handleToggleEnabled(!plugin.enabled)}
                  className={`relative inline-flex items-center h-5 w-9 rounded-full transition-colors ${
                    plugin.enabled ? 'bg-brand' : 'bg-black/[0.15] dark:bg-white/[0.18]'
                  }`}
                >
                  <span
                    className={`block size-3.5 rounded-full bg-white transition-transform ${
                      plugin.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </button>
              </div>
            )}

            {examples.length > 0 && (
              <div className="space-y-1 pt-1">
                <h4 className="text-xs font-medium text-base-500 mb-1.5">
                  이렇게 써보세요
                </h4>
                {examples.slice(0, 3).map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => {
                      onRunPrompt?.(ex);
                      handleClose();
                    }}
                    className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left text-[13px] text-base-700 dark:text-base-300 hover-fill transition-colors"
                  >
                    <MessageSquare size={14} strokeWidth={1.75} className="text-base-400 shrink-0" />
                    <span className="truncate">{ex}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'tools' && (
          <div className="space-y-4">
            <div className="rounded-lg border hairline divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {toolItems.map((it) => (
                <div key={it.name} className="px-4 py-3">
                  <div className="text-[13px] font-medium text-base-900 dark:text-base-100">
                    {it.name}
                  </div>
                  <p className="mt-0.5 text-xs text-base-500">
                    {it.desc}
                  </p>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTest()}
                className="btn-secondary text-xs"
              >
                연결 테스트
              </button>
              {plugin.supportsPolling && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSyncNow()}
                  className="btn-secondary text-xs"
                >
                  <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />
                  <span>지금 동기화</span>
                </button>
              )}
            </div>
            {(plugin.lastStatus || plugin.lastError) && (
              <p
                className={`text-xs ${
                  plugin.lastError
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-base-500'
                }`}
              >
                {plugin.lastError ?? plugin.lastStatus}
              </p>
            )}
          </div>
        )}

        {tab === 'advanced' && (
          <div className="space-y-4">
            {plugin.id === 'email' && (
              <div className="rounded-lg border hairline p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-base-900 dark:text-base-100">
                    Gmail 앱 비밀번호 (선택)
                  </span>
                  {MAIL_PRESETS.gmail.guideUrl && (
                    <button
                      type="button"
                      onClick={() => openExternal(MAIL_PRESETS.gmail.guideUrl!)}
                      className="inline-flex items-center gap-1 text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100 hover:underline"
                    >
                      <span>{MAIL_PRESETS.gmail.guideLabel}</span>
                      <ExternalLink size={11} />
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  <input
                    value={String(cfg.email ?? '')}
                    onChange={(e) => setCfg((p) => ({ ...p, email: e.target.value }))}
                    placeholder="Gmail 주소"
                    className={`${INPUT_CLS} w-full`}
                  />
                  {renderSecretInput('appPassword', '앱 비밀번호', '16자리 앱 비밀번호')}
                </div>
                <button
                  type="button"
                  onClick={() => setShowImapAdv((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100"
                >
                  {showImapAdv ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>IMAP / SMTP 서버 설정</span>
                </button>
                {showImapAdv && (
                  <div className="grid grid-cols-[1fr_76px] gap-2">
                    <input
                      value={String(cfg.imapHost ?? '')}
                      onChange={(e) => setCfg((p) => ({ ...p, imapHost: e.target.value }))}
                      placeholder="IMAP 서버"
                      className={INPUT_CLS}
                    />
                    <input
                      type="number"
                      value={Number(cfg.imapPort ?? 993)}
                      onChange={(e) => setCfg((p) => ({ ...p, imapPort: Number(e.target.value) }))}
                      className={INPUT_CLS}
                    />
                    <input
                      value={String(cfg.smtpHost ?? '')}
                      onChange={(e) => setCfg((p) => ({ ...p, smtpHost: e.target.value }))}
                      placeholder="SMTP 서버"
                      className={INPUT_CLS}
                    />
                    <input
                      type="number"
                      value={Number(cfg.smtpPort ?? 465)}
                      onChange={(e) => setCfg((p) => ({ ...p, smtpPort: Number(e.target.value) }))}
                      className={INPUT_CLS}
                    />
                  </div>
                )}
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConnectManual()}
                    className="btn-primary"
                  >
                    연결하기
                  </button>
                </div>
              </div>
            )}

            {plugin.id === 'calendar' && (
              <div className="rounded-lg border hairline p-4 space-y-2.5">
                <div className="text-[13px] font-medium text-base-900 dark:text-base-100">
                  ICS 구독 주소 및 알림
                </div>
                <input
                  value={String(cfg.icsUrl ?? '')}
                  onChange={(e) => setCfg((p) => ({ ...p, icsUrl: e.target.value }))}
                  placeholder="https://.../basic.ics"
                  className={`${INPUT_CLS} w-full`}
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs text-base-500">
                    일정 시작 전 알림 (분)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={Number(cfg.remindMinutes ?? 15)}
                    onChange={(e) =>
                      setCfg((p) => ({ ...p, remindMinutes: Number(e.target.value) }))
                    }
                    className={`${INPUT_CLS} w-20`}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConnectManual()}
                    className="btn-primary"
                  >
                    저장하기
                  </button>
                </div>
              </div>
            )}

            {['discord', 'slack', 'notion', 'github', 'todoist'].includes(plugin.id) && (
              <div className="rounded-lg border hairline p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-base-900 dark:text-base-100">
                    토큰 또는 웹훅 직접 입력
                  </span>
                  {guide && (
                    <button
                      type="button"
                      onClick={() => openExternal(guide.url)}
                      className="inline-flex items-center gap-1 text-xs text-base-500 hover:text-base-900 dark:hover:text-base-100 hover:underline"
                    >
                      <span>{guide.label}</span>
                      <ExternalLink size={11} />
                    </button>
                  )}
                </div>
                {plugin.id === 'discord' && (
                  <>
                    {renderSecretInput('webhookUrl', '웹훅 URL', 'https://discord.com/api/webhooks/...')}
                    {renderSecretInput('botToken', '봇 토큰 (선택)', '채널 대화 읽기용')}
                    <input
                      value={String(cfg.channelId ?? '')}
                      onChange={(e) => setCfg((p) => ({ ...p, channelId: e.target.value }))}
                      placeholder="채널 ID (봇 사용 시)"
                      className={`${INPUT_CLS} w-full`}
                    />
                  </>
                )}
                {plugin.id === 'slack' && (
                  <>
                    {renderSecretInput('webhookUrl', '웹훅 URL', 'https://hooks.slack.com/services/...')}
                    {renderSecretInput('botToken', '봇 토큰', 'xoxb-...')}
                  </>
                )}
                {plugin.id === 'notion' &&
                  renderSecretInput('apiToken', 'Integration 토큰', 'ntn_...')}
                {plugin.id === 'github' && (
                  <>
                    {renderSecretInput('token', '개인 액세스 토큰 (PAT)', 'ghp_...')}
                    <input
                      value={String(cfg.defaultRepo ?? '')}
                      onChange={(e) => setCfg((p) => ({ ...p, defaultRepo: e.target.value }))}
                      placeholder="기본 저장소 (owner/repo)"
                      className={`${INPUT_CLS} w-full`}
                    />
                  </>
                )}
                {plugin.id === 'todoist' &&
                  renderSecretInput('apiToken', 'Todoist API 토큰', '토큰 붙여넣기')}

                {['slack', 'notion', 'todoist'].includes(plugin.id) && (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleLoadOptions()}
                      className="text-xs text-base-600 dark:text-base-400 hover:text-base-900 dark:hover:text-base-100 hover:underline"
                    >
                      {plugin.id === 'slack'
                        ? '채널 목록 불러오기'
                        : plugin.id === 'notion'
                          ? '데이터베이스 목록 불러오기'
                          : '프로젝트 목록 불러오기'}
                    </button>
                    {options.length > 0 && (
                      <div className="relative">
                        <select
                          value={String(
                            plugin.id === 'slack'
                              ? cfg.channelId ?? ''
                              : plugin.id === 'notion'
                                ? cfg.defaultDatabaseId ?? ''
                                : cfg.projectId ?? '',
                          )}
                          onChange={(e) => {
                            const key =
                              plugin.id === 'slack'
                                ? 'channelId'
                                : plugin.id === 'notion'
                                  ? 'defaultDatabaseId'
                                  : 'projectId';
                            setCfg((p) => ({ ...p, [key]: e.target.value }));
                          }}
                          className={`${INPUT_CLS} w-full appearance-none pr-8`}
                        >
                          <option value="">항목 선택</option>
                          {options.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-base-400" />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConnectManual()}
                    className="btn-primary"
                  >
                    연결하기
                  </button>
                </div>
              </div>
            )}

            {hasOAuth && (
              <div className="rounded-lg border hairline p-4 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowOAuthAdv((v) => !v)}
                  className="w-full flex items-center justify-between text-[13px] font-medium text-base-900 dark:text-base-100"
                >
                  <span>OAuth 중계 서버</span>
                  {showOAuthAdv ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {showOAuthAdv && (
                  <div className="space-y-2 pt-1">
                    <input
                      value={brokerUrlInput}
                      onChange={(e) => setBrokerUrlInput(e.target.value)}
                      placeholder="https://pokat-oauth-broker.yourname.workers.dev"
                      className={`${INPUT_CLS} w-full`}
                    />
                    {oauthProviders.includes('google') && (
                      <>
                        <div className="pt-1 text-xs text-base-500">
                          Google 데스크톱 앱 클라이언트
                          <label className="ml-2 underline cursor-pointer">JSON 불러오기
                            <input className="sr-only" type="file" accept=".json,application/json" onChange={async ev=>{
                              const file=ev.target.files?.[0];
                              ev.target.value='';
                              if(!file)return;
                              try {
                                if(file.size>65536) throw Error();
                                const {installed}=JSON.parse(await file.text());
                                if(typeof installed?.client_id!=='string' || !installed.client_id.endsWith('.apps.googleusercontent.com') ||
                                  typeof installed.client_secret!=='string' || !installed.client_secret) throw Error();
                                setLocalGClientId(installed.client_id);
                                setLocalGClientSecret(installed.client_secret);
                                setFeedback({ok:true,text:'불러왔습니다. 저장 후 Google 계정을 다시 연결하세요.'});
                              } catch {setFeedback({ok:false,text:'Google Cloud에서 받은 데스크톱 앱용 JSON 파일을 선택하세요.'})}
                            }}/>
                          </label>
                        </div>
                        <div className="text-xs leading-relaxed text-base-600 dark:text-base-400">
                          {brokerStatus?.hasLocalGoogleClient ? '새 Google 로그인은 개인 클라이언트를 사용합니다.' : '현재 공용 서버를 사용합니다. 개인 클라이언트를 저장하면 다음 로그인부터 적용됩니다.'}
                          {' '}기존 계정은 다시 연결해야 변경됩니다.
                          {brokerStatus?.hasLocalGoogleClient && <button type="button" disabled={busy} className="ml-2 underline" onClick={() => void handleSaveOAuthServer(true)}>개인 키 삭제 및 서버로 전환</button>}
                        </div>
                        <input
                          value={localGClientId}
                          onChange={(e) => setLocalGClientId(e.target.value)}
                          placeholder={
                            brokerStatus?.hasLocalGoogleClient
                              ? '저장됨 (변경 시 새 ID 입력)'
                              : 'Google Client ID'
                          }
                          className={`${INPUT_CLS} w-full`}
                        />
                        <input
                          type="password"
                          value={localGClientSecret}
                          onChange={(e) => setLocalGClientSecret(e.target.value)}
                          placeholder="Google Client Secret (선택)"
                          className={`${INPUT_CLS} w-full`}
                        />
                      </>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveOAuthServer()}
                        className="btn-primary h-7 px-3 text-xs"
                      >
                        저장
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {feedback && !feedback.ok && (
          <p className="text-xs text-red-600 dark:text-red-400">
            {feedback.text}
          </p>
        )}
        {feedback && feedback.ok && (
          <p className="text-xs text-base-500">
            {feedback.text}
          </p>
        )}
      </div>
    </div>
  );

  if (isPage) {
    return <div className="anim-tab">{inner}</div>;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${plugin.name} 플러그인 상세`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className="anim-backdrop fixed inset-0 z-[60] bg-black/40 dark:bg-black/60 flex items-center justify-center p-4"
    >
      <div className="anim-modal surface-raised w-[min(560px,calc(100vw-32px))] max-h-[min(640px,calc(100vh-48px))] rounded-xl flex flex-col overflow-hidden">
        {inner}
      </div>
    </div>
  );
};
