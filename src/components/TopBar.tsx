import React from 'react';
import {
  Bookmark, FolderKanban,
  ListChecks,
  Minus,
  PanelRight,
  Settings,
  Square,
  X,
} from 'lucide-react';
import symbol from '../assets/pokat-symbol.svg';
import { PokatSidebarLogo } from './PokatWordmark';

interface TopBarProps {
  onProjects:()=>void; attention:number;
  onTasks: () => void;
  taskCount: number;
  hubOpen: boolean;
  inspectorOpen: boolean;
  isMaximized: boolean;
  isAgentBusy: boolean;
  unreadActivityCount?: number;
  dotPaused?: boolean;
  availableUpdate?: string | null;
  onToggleHub: () => void;
  onOpenUpdate?: () => void;
  onToggleInspector: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  onTasks, taskCount, onProjects, attention,
  hubOpen,
  inspectorOpen,
  isMaximized,
  isAgentBusy,
  unreadActivityCount = 0,
  dotPaused = false,
  availableUpdate,
  onToggleHub,
  onOpenUpdate,
  onToggleInspector,
  onOpenSettings,
}) => {
  return (
    <header
      className="pointer-events-none absolute top-0 inset-x-0 h-12 shrink-0 px-3 flex items-center justify-between select-none z-30"
      data-tauri-drag-region
    >
      <div className="pointer-events-auto flex items-center gap-2 min-w-0">
        <div className="flex items-center px-1.5 py-1 opacity-85 hover:opacity-100 transition-opacity">
          {isAgentBusy ? (
            <PokatSidebarLogo height={17} working className="text-base-950 dark:text-base-0" />
          ) : (
            <img src={symbol} width={22} height={19} alt="Pokat" />
          )}
        </div>

        <button type="button" className="btn-ghost h-7 px-2 text-xs" onClick={onProjects} aria-label="프로젝트">
          <FolderKanban size={16}/>프로젝트{attention>0&&<span className="rounded-full bg-blue-600 text-white px-1.5">{attention}</span>}
        </button>
        {availableUpdate && onOpenUpdate && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onOpenUpdate}
            className="h-6 px-2 rounded-full bg-base-100 dark:bg-base-800 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] text-base-700 dark:text-base-200 text-[11px] font-medium whitespace-nowrap transition-colors"
          >
            v{availableUpdate} 업데이트
          </button>
        )}
      </div>

      <div className="pointer-events-auto flex-1 h-full" data-tauri-drag-region />

      <div className="pointer-events-auto flex items-center gap-0.5">
        <button type="button" className="btn-ghost h-7 px-2 text-xs" onClick={onTasks} title="작업 관리" aria-label="작업 관리">
          <ListChecks size={16}/>작업{taskCount>0 && <span className="tabular-nums">{taskCount}</span>}
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleHub}
          title={
            dotPaused
              ? 'Pokat 허브 (일시 중지됨, Ctrl+Alt+U)'
              : 'Pokat 허브 (Ctrl+Alt+U)'
          }
          aria-label={
            unreadActivityCount > 0
              ? `Pokat 허브 (새 알림 ${unreadActivityCount}건)`
              : dotPaused
                ? 'Pokat 허브 (일시 중지됨)'
                : 'Pokat 허브'
          }
          className={`relative size-7 rounded-md flex items-center justify-center transition-colors ${
            hubOpen
              ? 'bg-base-100/90 dark:bg-white/[0.09] text-base-950 dark:text-white'
              : 'text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-white/[0.07] dark:hover:text-base-100'
          }`}
        >
          <Bookmark size={15} aria-hidden="true" />
          {dotPaused ? (
            <span
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-amber-500"
              aria-hidden="true"
            />
          ) : unreadActivityCount > 0 ? (
            <span
              className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-base-700 dark:bg-base-200"
              aria-hidden="true"
            />
          ) : null}
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleInspector}
          title="PC 제어 패널"
          aria-label="PC 제어 패널 토글"
          className={`size-7 rounded-md flex items-center justify-center transition-colors ${
            inspectorOpen
              ? 'bg-base-100/90 dark:bg-white/[0.09] text-base-950 dark:text-white'
              : 'text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-white/[0.07] dark:hover:text-base-100'
          }`}
        >
          <PanelRight size={15} aria-hidden="true" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpenSettings}
          title="설정"
          aria-label="설정"
          className="size-7 rounded-md flex items-center justify-center text-base-600 hover:bg-base-100/80 hover:text-base-900 dark:text-base-400 dark:hover:bg-white/[0.07] dark:hover:text-base-100 transition-colors"
        >
          <Settings size={15} aria-hidden="true" />
        </button>

        <div className="flex items-center ms-1.5">
          <button
            type="button"
            onClick={() => void window.pokat.windowMinimize()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100/80 hover:text-base-800 dark:text-base-400 dark:hover:bg-white/[0.08] dark:hover:text-base-100 transition-colors"
            aria-label="창 최소화"
          >
            <Minus size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void window.pokat.windowMaximizeToggle()}
            className="w-8 h-7 rounded-md flex items-center justify-center text-base-500 hover:bg-base-100/80 hover:text-base-800 dark:text-base-400 dark:hover:bg-white/[0.08] dark:hover:text-base-100 transition-colors"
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
