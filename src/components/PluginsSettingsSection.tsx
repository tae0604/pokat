import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clipboard,
  Search,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  DiscoveredLocalPlugin,
  OAuthBrokerStatus,
  PluginCategory,
  PluginId,
  PluginInfo,
} from '../../shared/types';
import { PluginBrandIcon } from './PluginBrandIcon';
import { PluginDetailModal } from './PluginDetailModal';

interface PluginsSettingsSectionProps {
  plugins: PluginInfo[];
  onPluginsChange: (next: PluginInfo[]) => void;
  onRunPrompt?: (prompt: string) => void;
}

const GROUP_SECTIONS: Array<{
  id: string;
  label: string;
  subtitle: string;
  categories: PluginCategory[];
}> = [
  {
    id: 'google_workspace',
    label: 'Google Workspace',
    subtitle: 'Gmail, 캘린더, 드라이브를 Google 계정으로 한 번에 연결하세요.',
    categories: ['google_workspace'],
  },
  {
    id: 'mail_other',
    label: '기타 메일',
    subtitle: 'Microsoft Outlook과 네이버, 카카오 등 일반 이메일을 따로 연결합니다.',
    categories: ['mail_other'],
  },
  {
    id: 'messaging',
    label: '메신저 및 협업',
    subtitle: '자주 쓰는 메신저와 노션 문서 도구와 연결합니다.',
    categories: ['messaging'],
  },
  {
    id: 'dev_productivity',
    label: '개발 및 생산성',
    subtitle: 'GitHub, 할 일, 로컬 노트, 피드, 날씨, 자동화 웹훅.',
    categories: ['dev_auto', 'instant'],
  },
];

declare global {
  interface Window {
    __pokatSmokeOpenPluginDetail?: (pluginId: PluginId | null, tab?: 'overview' | 'tools' | 'advanced') => void;
  }
}

export const PluginsSettingsSection: React.FC<PluginsSettingsSectionProps> = ({
  plugins,
  onPluginsChange,
  onRunPrompt,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'connected'>('all');
  const [showQuickPaste, setShowQuickPaste] = useState(false);
  const [quickInput, setQuickInput] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickMsg, setQuickMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [discovered, setDiscovered] = useState<DiscoveredLocalPlugin[]>([]);
  const [brokerStatus, setBrokerStatus] = useState<OAuthBrokerStatus | null>(null);
  const [selectedId, setSelectedId] = useState<PluginId | null>(null);
  const [selectedTab, setSelectedTab] = useState<'overview' | 'tools' | 'advanced'>('overview');

  const refreshBroker = useCallback(async () => {
    try {
      setBrokerStatus(await window.pokat.oauthGetBrokerStatus());
    } catch {
      setBrokerStatus(null);
    }
  }, []);

  const refreshDiscovered = useCallback(async () => {
    try {
      setDiscovered(await window.pokat.discoverLocalPlugins());
    } catch {
      setDiscovered([]);
    }
  }, []);

  useEffect(() => {
    void refreshBroker();
    void refreshDiscovered();
  }, [refreshBroker, refreshDiscovered]);

  useEffect(() => {
    window.__pokatSmokeOpenPluginDetail = (pluginId, tab = 'overview') => {
      setSelectedTab(tab);
      setSelectedId(pluginId);
    };
    return () => {
      delete window.__pokatSmokeOpenPluginDetail;
    };
  }, []);

  const connectedCount = plugins.filter((p) => p.enabled && p.configured).length;
  const queryLow = search.trim().toLowerCase();

  const matches = (p: PluginInfo): boolean => {
    if (filter === 'connected' && !(p.enabled && p.configured)) return false;
    if (!queryLow) return true;
    return (
      p.name.toLowerCase().includes(queryLow) ||
      p.description.toLowerCase().includes(queryLow) ||
      p.id.toLowerCase().includes(queryLow)
    );
  };

  const handleQuickConnect = async () => {
    const raw = quickInput.trim();
    if (!raw) return;
    setQuickBusy(true);
    setQuickMsg(null);
    try {
      const res = await window.pokat.quickConnectPlugin(raw);
      onPluginsChange(res.plugins);
      setQuickMsg({ ok: res.ok, text: res.message });
      if (res.ok) setQuickInput('');
      void refreshDiscovered();
    } catch (e) {
      setQuickMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setQuickBusy(false);
    }
  };

  const handleDiscoveredConnect = async (item: DiscoveredLocalPlugin) => {
    setQuickBusy(true);
    setQuickMsg(null);
    try {
      const res = await window.pokat.connectPlugin({
        pluginId: item.id,
        config: item.id === 'obsidian' ? item.payload : {},
        importGhCli: Boolean(item.payload.importGhCli),
      });
      onPluginsChange(res.plugins);
      setQuickMsg({ ok: res.ok, text: `${item.label}: ${res.message}` });
      void refreshDiscovered();
    } catch (e) {
      setQuickMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setQuickBusy(false);
    }
  };

  const selectedPlugin = selectedId ? plugins.find((p) => p.id === selectedId) ?? null : null;

  const accountSubtitle = (p: PluginInfo): string | null => {
    const primary = p.accounts?.find((a) => a.isDefault) ?? p.accounts?.[0];
    if (primary) return primary.email || primary.displayName;
    if (p.enabled && p.configured) return '연결됨';
    return null;
  };

  return (
    <div className="space-y-5">
      {/* Search + Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base-400"
            aria-hidden="true"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="플러그인 검색"
            aria-label="플러그인 검색"
            className="w-full h-9 pl-9 pr-3 rounded-xl border border-base-200 dark:border-base-700 bg-base-50/70 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
          />
        </div>
        <div className="flex items-center gap-1 bg-base-100/80 dark:bg-base-850 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`h-7 px-3 rounded-lg text-[11px] font-medium transition-colors ${
              filter === 'all'
                ? 'bg-base-0 dark:bg-base-900 text-base-950 dark:text-base-0 shadow-xs'
                : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
            }`}
          >
            전체 ({plugins.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('connected')}
            className={`h-7 px-3 rounded-lg text-[11px] font-medium transition-colors ${
              filter === 'connected'
                ? 'bg-base-0 dark:bg-base-900 text-base-950 dark:text-base-0 shadow-xs'
                : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
            }`}
          >
            연결됨 ({connectedCount})
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowQuickPaste((v) => !v)}
          className={`h-9 px-3 rounded-xl border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${
            showQuickPaste
              ? 'border-brand/40 bg-brand/8 text-brand'
              : 'border-base-200 dark:border-base-700 text-base-600 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-850'
          }`}
        >
          <Zap size={12} aria-hidden="true" />
          <span>빠른 붙여넣기</span>
        </button>
      </div>

      {/* Expandable Smart Paste Drawer */}
      {showQuickPaste && (
        <div className="rounded-xl border border-base-200 dark:border-base-800 bg-base-50/70 dark:bg-base-950/60 p-3 space-y-2">
          <div className="flex gap-2">
            <input
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleQuickConnect();
              }}
              placeholder="웹훅, 토큰, ICS, 유튜브/블로그 URL 붙여넣기"
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-850 text-xs text-base-900 dark:text-base-100 placeholder:text-base-400"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  const text = await window.pokat.clipboardRead();
                  if (text.trim()) setQuickInput(text.trim());
                } catch {}
              }}
              className="h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 text-xs text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-850 inline-flex items-center gap-1"
            >
              <Clipboard size={12} />
              <span>붙여넣기</span>
            </button>
            <button
              type="button"
              disabled={quickBusy || !quickInput.trim()}
              onClick={() => void handleQuickConnect()}
              className="h-8 px-3.5 rounded-lg bg-brand text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
            >
              연결
            </button>
          </div>
          {quickMsg && (
            <div
              className={`flex items-center gap-1.5 text-[11px] ${
                quickMsg.ok
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {quickMsg.ok ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
              <span>{quickMsg.text}</span>
            </div>
          )}
        </div>
      )}

      {/* Local PC Auto-Discovery Strip */}
      {discovered.length > 0 && filter === 'all' && !queryLow && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-base-200 dark:border-base-800 bg-base-50/50 dark:bg-base-950/40 px-3.5 py-2.5">
          <span className="text-[11px] font-medium text-base-600 dark:text-base-400 mr-1">
            내 PC에서 바로 연결 가능
          </span>
          {discovered.map((item) => (
            <button
              key={item.key}
              type="button"
              disabled={quickBusy}
              onClick={() => void handleDiscoveredConnect(item)}
              className="h-7 px-2.5 rounded-full border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-900 text-[11px] text-base-800 dark:text-base-200 hover:border-brand/50 hover:text-brand inline-flex items-center gap-1.5 transition-colors"
            >
              <PluginBrandIcon pluginId={item.id} size={14} />
              <span>{item.label}</span>
              <span className="text-[10px] text-brand font-medium">바로 연결</span>
            </button>
          ))}
        </div>
      )}

      {/* Grouped 2-Column Catalog */}
      <div className="space-y-6">
        {GROUP_SECTIONS.map((group) => {
          const items = plugins.filter(
            (p) => group.categories.includes(p.category) && matches(p),
          );
          if (items.length === 0) return null;

          return (
            <section key={group.id} className="space-y-2.5">
              <div>
                <h3 className="text-[13px] font-semibold text-base-950 dark:text-base-0">
                  {group.label}
                </h3>
                <p className="text-[11px] text-base-500 dark:text-base-400">
                  {group.subtitle}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {items.map((p) => {
                  const sub = accountSubtitle(p);
                  const isConnected = p.enabled && p.configured;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedTab('overview');
                        setSelectedId(p.id);
                      }}
                      className="group w-full flex items-center gap-3 rounded-xl border border-base-200/80 dark:border-base-800 bg-base-0 dark:bg-base-900/70 hover:bg-base-50 dark:hover:bg-base-850/80 hover:border-base-300 dark:hover:border-base-700 px-3.5 py-3 text-left transition-all"
                    >
                      <div className="size-9 rounded-xl bg-base-50/80 dark:bg-white/[0.04] ring-1 ring-black/[0.04] dark:ring-white/[0.06] flex items-center justify-center shrink-0 overflow-hidden">
                        <PluginBrandIcon pluginId={p.id} size={30} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-base-900 dark:text-base-100 truncate">
                            {p.name}
                          </span>
                          {isConnected ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                              <span className="size-1.5 rounded-full bg-emerald-500" />
                              <span className="max-w-[110px] truncate">{sub}</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-base-100 dark:bg-base-800 text-[10px] font-medium text-base-500 dark:text-base-400 group-hover:bg-brand/12 group-hover:text-brand shrink-0 transition-colors">
                              연결
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-base-500 dark:text-base-400 truncate">
                          {p.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}

        {plugins.filter(matches).length === 0 && (
          <div className="py-10 text-center text-xs text-base-400">
            일치하는 플러그인이 없습니다.
          </div>
        )}
      </div>

      {selectedPlugin && (
        <PluginDetailModal
          plugin={selectedPlugin}
          brokerStatus={brokerStatus}
          onRefreshBroker={refreshBroker}
          onPluginsChange={onPluginsChange}
          onRunPrompt={onRunPrompt}
          initialTab={selectedTab}
          onClose={() => {
            setSelectedId(null);
            void refreshDiscovered();
          }}
        />
      )}
    </div>
  );
};
