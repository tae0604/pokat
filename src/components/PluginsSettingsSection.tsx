import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Clipboard,
  Search,
  XCircle,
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
  categories: PluginCategory[];
}> = [
  {
    id: 'google_workspace',
    label: 'Google Workspace',
    categories: ['google_workspace'],
  },
  {
    id: 'mail_other',
    label: '기타 메일',
    categories: ['mail_other'],
  },
  {
    id: 'messaging',
    label: '메신저 및 협업',
    categories: ['messaging'],
  },
  {
    id: 'dev_productivity',
    label: '개발 및 생산성',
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

  if (selectedPlugin) {
    return (
      <PluginDetailModal
        variant="page"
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
    );
  }

  return (
    <div className="space-y-6">
      {/* Search + Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            size={14}
            strokeWidth={1.75}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-base-400"
            aria-hidden="true"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="플러그인 검색"
            aria-label="플러그인 검색"
            className="field w-full pl-8 pr-3"
          />
        </div>
        <div className="flex items-center gap-0.5 rounded-lg border hairline p-0.5">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`h-7 px-2.5 rounded-md text-xs transition-colors ${
              filter === 'all'
                ? 'bg-black/[0.06] dark:bg-white/[0.08] text-base-950 dark:text-base-0 font-medium'
                : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
            }`}
          >
            전체 {plugins.length}
          </button>
          <button
            type="button"
            onClick={() => setFilter('connected')}
            className={`h-7 px-2.5 rounded-md text-xs transition-colors ${
              filter === 'connected'
                ? 'bg-black/[0.06] dark:bg-white/[0.08] text-base-950 dark:text-base-0 font-medium'
                : 'text-base-500 dark:text-base-400 hover:text-base-800 dark:hover:text-base-200'
            }`}
          >
            연결됨 {connectedCount}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowQuickPaste((v) => !v)}
          className={`h-8 px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 transition-colors ${
            showQuickPaste
              ? 'hairline bg-black/[0.05] dark:bg-white/[0.07] text-base-900 dark:text-base-100 font-medium'
              : 'hairline text-base-600 dark:text-base-400 hover-fill'
          }`}
        >
          <Clipboard size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>주소로 연결</span>
        </button>
      </div>

      {/* Expandable Smart Paste */}
      {showQuickPaste && (
        <div className="rounded-lg border hairline p-3 space-y-2">
          <div className="flex gap-2">
            <input
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleQuickConnect();
              }}
              placeholder="웹훅, 토큰, ICS, 유튜브/블로그 URL"
              className="field flex-1 min-w-0"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  const text = await window.pokat.clipboardRead();
                  if (text.trim()) setQuickInput(text.trim());
                } catch {}
              }}
              className="btn-secondary text-xs"
            >
              붙여넣기
            </button>
            <button
              type="button"
              disabled={quickBusy || !quickInput.trim()}
              onClick={() => void handleQuickConnect()}
              className="btn-primary text-xs"
            >
              연결
            </button>
          </div>
          {quickMsg && (
            <div
              className={`flex items-center gap-1.5 text-xs ${
                quickMsg.ok
                  ? 'text-base-600 dark:text-base-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {quickMsg.ok ? <Check size={13} /> : <XCircle size={13} />}
              <span>{quickMsg.text}</span>
            </div>
          )}
        </div>
      )}

      {/* Local PC Auto-Discovery */}
      {discovered.length > 0 && filter === 'all' && !queryLow && (
        <div className="rounded-lg border hairline divide-y divide-black/[0.06] dark:divide-white/[0.06]">
          {discovered.map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <PluginBrandIcon pluginId={item.id} size={18} />
                <span className="text-[13px] text-base-900 dark:text-base-100 truncate">
                  {item.label}
                </span>
                <span className="text-xs text-base-500 shrink-0">PC에서 감지됨</span>
              </div>
              <button
                type="button"
                disabled={quickBusy}
                onClick={() => void handleDiscoveredConnect(item)}
                className="btn-secondary h-7 px-2.5 text-xs"
              >
                연결
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Grouped Catalog */}
      <div className="space-y-6">
        {GROUP_SECTIONS.map((group) => {
          const items = plugins.filter(
            (p) => group.categories.includes(p.category) && matches(p),
          );
          if (items.length === 0) return null;

          return (
            <section key={group.id} className="space-y-2">
              <h3 className="text-[13px] font-medium text-base-900 dark:text-base-100">
                {group.label}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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
                      className="group w-full flex items-center gap-3 rounded-lg border hairline bg-transparent hover-fill px-3 py-2.5 text-left transition-colors"
                    >
                      <PluginBrandIcon pluginId={p.id} size={28} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-base-900 dark:text-base-100 truncate">
                            {p.name}
                          </span>
                          {isConnected ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-base-500 dark:text-base-400 shrink-0">
                              <span className="size-1.5 rounded-full bg-emerald-500" />
                              <span className="max-w-[100px] truncate" title={sub ?? undefined}>연결됨</span>
                            </span>
                          ) : (
                            <span className="text-xs text-base-500 dark:text-base-400 group-hover:text-base-900 dark:group-hover:text-base-100 shrink-0">
                              연결
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-base-600 dark:text-base-400 truncate">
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
          <div className="py-10 text-center text-[13px] text-base-500">
            일치하는 플러그인이 없습니다.
          </div>
        )}
      </div>
    </div>
  );
};
