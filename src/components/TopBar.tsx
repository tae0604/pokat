import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Minus,
  PanelLeftOpen,
  PanelRight,
  Search,
  Square,
  X,
} from 'lucide-react';
import type { LocalEngineStatus, OllamaStatus, PokatSettings, ProviderId } from '../../shared/types';
import {
  dedupeOllamaModels,
  formatModelDisplayName,
  normalizeModelId,
  PROVIDER_META,
} from '../../shared/types';

interface TopBarProps {
  settings: PokatSettings;
  localEngineStatus: LocalEngineStatus | null;
  ollamaStatus: OllamaStatus | null;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  isMaximized: boolean;
  isHomeView?: boolean;
  onExpandSidebar: () => void;
  onToggleInspector: () => void;
  onSelectLocalModel: (model: string) => void;
  onStartLocalBootstrap: (model?: string) => void;
  onSelectOllamaModel: (model: string) => void;
  onSelectProvider: (provider: ProviderId) => void;
  onStartBootstrap: (model?: string) => void;
  onOpenSettings: () => void;
}

const PRESET_LOCAL_MODELS = ['pebble-mini', 'pebble-lite', 'pebble-pro', 'pebble-ultra'];
const OTHER_PROVIDERS: ProviderId[] = ['lmstudio', 'gemini', 'openai'];

function matchesInstalled(installed: string[], id: string): boolean {
  const t = id.toLowerCase();
  return installed.some((m) => {
    const ml = m.toLowerCase();
    return ml === t || ml === `${t}:latest` || ml.replace(/:latest$/, '') === t;
  });
}

export const TopBar: React.FC<TopBarProps> = ({
  settings,
  localEngineStatus,
  ollamaStatus,
  sidebarOpen,
  inspectorOpen,
  isMaximized,
  isHomeView = false,
  onExpandSidebar,
  onToggleInspector,
  onSelectLocalModel,
  onStartLocalBootstrap,
  onSelectOllamaModel,
  onSelectProvider,
  onStartBootstrap,
  onOpenSettings,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  const currentModel = settings.providers[settings.provider].model;
  const installedLocal = localEngineStatus?.installedModels ?? [];
  const localList = dedupeOllamaModels(PRESET_LOCAL_MODELS, installedLocal);
  const installedOllama = ollamaStatus?.installedModels ?? [];
  const showOllamaSection = Boolean(ollamaStatus?.running || settings.provider === 'ollama');
  const ollamaList = showOllamaSection ? dedupeOllamaModels([], installedOllama) : [];
  const q = search.trim().toLowerCase();
  const filteredLocal = q
    ? localList.filter(
        (m) =>
          m.toLowerCase().includes(q) ||
          formatModelDisplayName(m).toLowerCase().includes(q),
      )
    : localList;
  const filteredOllama = q
    ? ollamaList.filter(
        (m) =>
          m.toLowerCase().includes(q) ||
          formatModelDisplayName(m).toLowerCase().includes(q),
      )
    : ollamaList;
  const filteredProviders = q
    ? OTHER_PROVIDERS.filter((pid) => PROVIDER_META[pid].name.toLowerCase().includes(q))
    : OTHER_PROVIDERS;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <header
      className={`h-12 shrink-0 px-3 flex items-center justify-between select-none z-30 ${
        isHomeView
          ? 'absolute top-0 inset-x-0 bg-transparent'
          : 'relative bg-base-0 dark:bg-base-900'
      }`}
      data-tauri-drag-region
    >
      <div className="flex items-center gap-1 min-w-0">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onExpandSidebar}
            className="size-8 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
            aria-label="사이드바 열기"
          >
            <PanelLeftOpen size={16} aria-hidden="true" />
          </button>
        )}

        {/* Open WebUI Top-Left Model Selector */}
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label="AI 모델 선택"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[15px] font-medium text-base-800 dark:text-base-100 hover:bg-base-100 dark:hover:bg-base-850 transition-colors max-w-[280px]"
          >
            <span className="truncate">{formatModelDisplayName(currentModel)}</span>
            <ChevronDown
              size={14}
              className={`shrink-0 text-base-400 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {open && (
            <div className="anim-popover-down absolute top-full left-0 mt-1.5 w-72 rounded-2xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-850 shadow-xl p-1.5 z-50">
              <div className="flex items-center gap-2 px-2.5 h-8 mb-1 rounded-xl bg-base-50 dark:bg-base-900 border border-base-200/70 dark:border-base-800">
                <Search size={13} className="text-base-400 shrink-0" aria-hidden="true" />
                <input
                  autoFocus
                  name="modelSearch"
                  autoComplete="off"
                  placeholder="모델 검색"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="no-focus-ring w-full bg-transparent text-xs text-base-800 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-600"
                />
              </div>

              <div className="max-h-[min(300px,calc(100vh-140px))] overflow-y-auto space-y-0.5">
                {filteredLocal.length > 0 && (
                  <>
                    <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-base-500">
                      Pokat 내장 AI
                    </div>
                    {filteredLocal.map((m) => {
                      const isSelected =
                        settings.provider === 'local' &&
                        normalizeModelId(currentModel) === normalizeModelId(m);
                      const isReady = matchesInstalled(installedLocal, m);
                      return (
                        <div
                          key={`local_${m}`}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-[13px] transition-colors ${
                            isSelected
                              ? 'bg-base-100 dark:bg-base-800 text-base-900 dark:text-base-0 font-medium'
                              : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/70'
                          }`}
                        >
                          <button
                            type="button"
                            className="flex-1 min-w-0 text-left flex items-center gap-2"
                            onClick={() => {
                              onSelectLocalModel(m);
                              setOpen(false);
                              setSearch('');
                            }}
                          >
                            <span
                              className={`size-1.5 rounded-full shrink-0 ${
                                isReady ? 'bg-emerald-500' : 'bg-base-300 dark:bg-base-600'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{formatModelDisplayName(m)}</span>
                          </button>

                          {!isReady ? (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectLocalModel(m);
                                onStartLocalBootstrap(m);
                                setOpen(false);
                                setSearch('');
                              }}
                              className="px-2 py-0.5 rounded-md text-[11px] font-medium text-brand hover:bg-brand/10 shrink-0"
                            >
                              설치
                            </button>
                          ) : isSelected ? (
                            <Check size={13} className="text-brand shrink-0" aria-hidden="true" />
                          ) : null}
                        </div>
                      );
                    })}
                  </>
                )}

                {filteredOllama.length > 0 && (
                  <>
                    <div className="my-1 border-t border-base-100 dark:border-base-800" />
                    <div className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-base-500">
                      Ollama (기존 연동)
                    </div>
                    {filteredOllama.map((m) => {
                      const isSelected =
                        settings.provider === 'ollama' &&
                        normalizeModelId(currentModel) === normalizeModelId(m);
                      const isReady = Boolean(ollamaStatus?.running && matchesInstalled(installedOllama, m));
                      return (
                        <div
                          key={`ollama_${m}`}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-[13px] transition-colors ${
                            isSelected
                              ? 'bg-base-100 dark:bg-base-800 text-base-900 dark:text-base-0 font-medium'
                              : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/70'
                          }`}
                        >
                          <button
                            type="button"
                            className="flex-1 min-w-0 text-left flex items-center gap-2"
                            onClick={() => {
                              onSelectOllamaModel(m);
                              setOpen(false);
                              setSearch('');
                            }}
                          >
                            <span
                              className={`size-1.5 rounded-full shrink-0 ${
                                isReady ? 'bg-emerald-500' : 'bg-base-300 dark:bg-base-600'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{formatModelDisplayName(m)}</span>
                          </button>

                          {!isReady ? (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectOllamaModel(m);
                                onStartBootstrap(m);
                                setOpen(false);
                                setSearch('');
                              }}
                              className="px-2 py-0.5 rounded-md text-[11px] font-medium text-brand hover:bg-brand/10 shrink-0"
                            >
                              설치
                            </button>
                          ) : isSelected ? (
                            <Check size={13} className="text-brand shrink-0" aria-hidden="true" />
                          ) : null}
                        </div>
                      );
                    })}
                  </>
                )}

                {filteredProviders.length > 0 && (
                  <>
                    <div className="my-1 border-t border-base-100 dark:border-base-800" />
                    <div className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-base-500">
                      외부 연결
                    </div>
                    {filteredProviders.map((pid) => {
                      const isSelected = settings.provider === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => {
                            onSelectProvider(pid);
                            setOpen(false);
                            setSearch('');
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-[13px] transition-colors text-left ${
                            isSelected
                              ? 'bg-base-100 dark:bg-base-800 text-base-900 dark:text-base-0 font-medium'
                              : 'text-base-700 dark:text-base-300 hover:bg-base-50 dark:hover:bg-base-800/70'
                          }`}
                        >
                          <span className="truncate">{PROVIDER_META[pid].name}</span>
                          {isSelected && (
                            <Check size={13} className="text-brand shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </>
                )}
              </div>

              <div className="mt-1 pt-1 border-t border-base-100 dark:border-base-800">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setSearch('');
                    onOpenSettings();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl text-xs text-base-600 dark:text-base-400 hover:bg-base-50 dark:hover:bg-base-800/70 text-left transition-colors"
                >
                  설정에서 모델 관리
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 h-full" data-tauri-drag-region />

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={onToggleInspector}
          className={`size-8 rounded-lg flex items-center justify-center transition-colors ${
            inspectorOpen
              ? 'bg-base-100 dark:bg-base-850 text-base-900 dark:text-base-50'
              : 'text-base-500 hover:bg-base-100 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100'
          }`}
          aria-label="보조 작업 패널 토글"
        >
          <PanelRight size={16} aria-hidden="true" />
        </button>

        <div className="flex items-center ms-1">
          <button
            type="button"
            onClick={() => void window.pokat.windowMinimize()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
            aria-label="창 최소화"
          >
            <Minus size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void window.pokat.windowMaximizeToggle()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-850 dark:hover:text-base-100 transition-colors"
            aria-label={isMaximized ? '창 이전 크기로 복원' : '창 최대화'}
          >
            {isMaximized ? (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d="M2.5 2.5V1H9V7.5H7.5" stroke="currentColor" strokeWidth="1" />
                <rect x="1" y="2.5" width="6.5" height="6.5" stroke="currentColor" strokeWidth="1" />
              </svg>
            ) : (
              <Square size={10} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void window.pokat.windowCloseToTray()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-red-500 hover:text-white dark:text-base-400 transition-colors"
            aria-label="시스템 트레이로 닫기"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
};
