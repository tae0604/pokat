import React, { useEffect, useState } from 'react';
import {
  CalendarCheck,
  Check,
  Folder,
  Minus,
  Moon,
  PanelRight,
  Search,
  Settings,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { PokatSettings } from '../../shared/types';
import { PokatSidebarLogo } from './PokatWordmark';

interface TopBarProps {
  settings: PokatSettings;
  inspectorOpen: boolean;
  isMaximized: boolean;
  isAgentBusy: boolean;
  hasMessages: boolean;
  unreadActivityCount?: number;
  dotPaused?: boolean;
  availableUpdate?: string | null;
  onOpenRoutines: () => void;
  onPickWorkspace: () => void;
  onClearTimeline: () => void;
  onOpenUpdate?: () => void;
  onOpenCommandPalette?: () => void;
  onToggleInspector: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  settings,
  inspectorOpen,
  isMaximized,
  isAgentBusy,
  hasMessages,
  unreadActivityCount = 0,
  dotPaused = false,
  availableUpdate,
  onOpenRoutines,
  onPickWorkspace,
  onClearTimeline,
  onOpenUpdate,
  onOpenCommandPalette,
  onToggleInspector,
  onToggleTheme,
  onOpenSettings,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!hasMessages && confirmClear) {
      setConfirmClear(false);
    }
  }, [hasMessages, confirmClear]);

  useEffect(() => {
    if (!confirmClear) return undefined;
    const timer = window.setTimeout(() => setConfirmClear(false), 3800);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  const folderName =
    settings.workspaceDir.split(/[\\/]/).filter(Boolean).pop() || settings.workspaceDir || '홈';

  return (
    <header
      className="pointer-events-none absolute top-0 inset-x-0 h-12 shrink-0 px-3 flex items-center justify-between select-none z-30"
      data-tauri-drag-region
    >
      <div className="pointer-events-auto flex items-center gap-0.5 min-w-0">
        <div className="flex items-center px-1.5 py-1 mr-1 rounded-lg">
          <PokatSidebarLogo
            height={19}
            working={isAgentBusy}
            className="text-base-950 dark:text-base-0"
          />
        </div>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpenRoutines}
          title={
            dotPaused
              ? '백그라운드 일시 중지됨 (Ctrl+Alt+U)'
              : '활동 및 예약 (Ctrl+Alt+U)'
          }
          aria-label={
            unreadActivityCount > 0
              ? `활동 및 예약 (새 알림 ${unreadActivityCount}건)`
              : dotPaused
                ? '활동 및 예약 (일시 중지됨)'
                : '활동 및 예약'
          }
          className="relative size-8 rounded-lg flex items-center justify-center text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
        >
          <CalendarCheck size={15.5} aria-hidden="true" />
          {dotPaused ? (
            <span
              className="absolute top-1.5 right-1.5 size-2 rounded-full bg-amber-500 ring-2 ring-base-0 dark:ring-base-900"
              aria-hidden="true"
            />
          ) : unreadActivityCount > 0 ? (
            <span
              className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-brand text-white text-[9px] font-semibold inline-flex items-center justify-center ring-2 ring-base-0 dark:ring-base-900 tabular"
              aria-hidden="true"
            >
              {unreadActivityCount > 9 ? '9+' : unreadActivityCount}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onPickWorkspace}
          title={`작업 폴더: ${folderName}`}
          aria-label={`작업 폴더 변경 (${folderName})`}
          className="size-8 rounded-lg flex items-center justify-center text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
        >
          <Folder size={15.5} aria-hidden="true" />
        </button>

        {hasMessages &&
          (confirmClear ? (
            <div className="inline-flex items-center gap-0.5 ms-0.5 px-1.5 h-7 rounded-lg bg-red-50/95 dark:bg-red-950/70 border border-red-200/80 dark:border-red-900/60">
              <span className="text-[11px] font-medium text-red-600 dark:text-red-300 px-1 whitespace-nowrap">
                대화 비우기
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setConfirmClear(false);
                  onClearTimeline();
                }}
                aria-label="대화 비우기 확인"
                className="size-5 rounded flex items-center justify-center text-red-600 hover:bg-red-100 dark:text-red-300 dark:hover:bg-red-900/60"
              >
                <Check size={12.5} aria-hidden="true" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setConfirmClear(false)}
                aria-label="대화 비우기 취소"
                className="size-5 rounded flex items-center justify-center text-base-500 hover:bg-base-200/70 dark:text-base-400 dark:hover:bg-base-800"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setConfirmClear(true)}
              title="대화 비우기"
              aria-label="대화 비우기"
              className="size-8 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100/80 hover:text-red-600 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-red-400 transition-colors"
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
          ))}
      </div>

      <div className="pointer-events-auto flex-1 h-full" data-tauri-drag-region />

      <div className="pointer-events-auto flex items-center gap-0.5">
        {availableUpdate && onOpenUpdate && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onOpenUpdate}
            className="me-1 h-6.5 px-2.5 rounded-full bg-brand/10 hover:bg-brand/18 text-brand text-[11px] font-medium whitespace-nowrap transition-colors"
          >
            v{availableUpdate} 업데이트
          </button>
        )}

        {onOpenCommandPalette && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onOpenCommandPalette}
            title="빠른 명령 (Ctrl+K)"
            aria-label="빠른 명령 열기"
            className="size-8 rounded-lg flex items-center justify-center text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
          >
            <Search size={15} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleInspector}
          title="PC 제어 패널"
          aria-label="PC 제어 패널 토글"
          className={`size-8 rounded-lg flex items-center justify-center transition-colors ${
            inspectorOpen
              ? 'bg-base-100/90 dark:bg-base-850/90 text-base-900 dark:text-base-50'
              : 'text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100'
          }`}
        >
          <PanelRight size={15.5} aria-hidden="true" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleTheme}
          title={settings.theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}
          aria-label={settings.theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}
          className="size-8 rounded-lg flex items-center justify-center text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
        >
          {settings.theme === 'light' ? (
            <Moon size={15} aria-hidden="true" />
          ) : (
            <Sun size={15} aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpenSettings}
          title="설정"
          aria-label="설정"
          className="size-8 rounded-lg flex items-center justify-center text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
        >
          <Settings size={15} aria-hidden="true" />
        </button>

        <div className="flex items-center ms-1">
          <button
            type="button"
            onClick={() => void window.pokat.windowMinimize()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100/80 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
            aria-label="창 최소화"
          >
            <Minus size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void window.pokat.windowMaximizeToggle()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100/80 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-850/80 dark:hover:text-base-100 transition-colors"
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
