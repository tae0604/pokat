import React, { useMemo, useState } from 'react';
import {
  CalendarCheck,
  Folder,
  Moon,
  PanelLeftClose,
  Pencil,
  Search,
  Settings,
  SquarePen,
  Sun,
  Trash2,
} from 'lucide-react';
import type { ChatThread, PokatSettings } from '../../shared/types';
import { PokatSidebarLogo } from './PokatWordmark';

interface SidebarProps {
  threads: ChatThread[];
  activeThreadId: string | null;
  settings: PokatSettings;
  runningThreadId: string | null;
  onNewChat: () => void;
  onSelectThread: (id: string) => void;
  onDeleteThread: (id: string) => void;
  onRenameThread: (id: string, title: string) => void;
  onOpenRoutines: () => void;
  onPickWorkspace: () => void;
  onOpenSettings: () => void;
  availableUpdate?: string | null;
  onOpenUpdate?: () => void;
  onDismissUpdate?: () => void;
  onToggleTheme: () => void;
  onCollapse: () => void;
}

type DateGroup = '오늘' | '어제' | '지난 7일' | '이전';
const GROUP_ORDER: DateGroup[] = ['오늘', '어제', '지난 7일', '이전'];

function getDateGroup(ts: number): DateGroup {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDay = 86_400_000;
  if (ts >= startOfToday) return '오늘';
  if (ts >= startOfToday - oneDay) return '어제';
  if (ts >= startOfToday - oneDay * 7) return '지난 7일';
  return '이전';
}

export const Sidebar: React.FC<SidebarProps> = ({
  threads,
  activeThreadId,
  settings,
  runningThreadId,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onRenameThread,
  onOpenRoutines,
  onPickWorkspace,
  onOpenSettings,
  availableUpdate,
  onOpenUpdate,
  onDismissUpdate,
  onToggleTheme,
  onCollapse,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const groupedThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = [...threads]
      .filter((t) => t.messages.length > 0)
      .filter((t) => (!q ? true : t.title.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const groups: Record<DateGroup, ChatThread[]> = {
      오늘: [],
      어제: [],
      '지난 7일': [],
      이전: [],
    };
    for (const t of visible) {
      groups[getDateGroup(t.updatedAt)].push(t);
    }
    return groups;
  }, [threads, query]);

  const folderName =
    settings.workspaceDir.split(/[\\/]/).filter(Boolean).pop() || settings.workspaceDir || '홈';

  const hasAnyThreads = GROUP_ORDER.some((g) => groupedThreads[g].length > 0);

  return (
    <aside
      className="w-[256px] shrink-0 h-full flex flex-col bg-base-50 dark:bg-base-950 border-e border-base-100 dark:border-base-850/40 select-none"
      aria-label="사이드바"
    >
      {/* Top header */}
      <div
        className="h-12 shrink-0 px-2.5 flex items-center justify-between"
        data-tauri-drag-region
      >
        <button
          type="button"
          onClick={onNewChat}
          className="flex items-center px-1.5 py-1 rounded-lg hover:bg-base-100 dark:hover:bg-base-900 transition-colors"
          aria-label="Pokat 새 채팅"
        >
          <PokatSidebarLogo
            height={20}
            working={Boolean(runningThreadId)}
            className="text-base-1000 dark:text-base-0"
          />
        </button>

        <button
          type="button"
          onClick={onCollapse}
          className="size-7 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-900 dark:hover:text-base-100 transition-colors"
          aria-label="사이드바 접기"
        >
          <PanelLeftClose size={15} aria-hidden="true" />
        </button>
      </div>

      {/* Primary actions */}
      <nav className="px-2 space-y-0.5 shrink-0" aria-label="기본 메뉴">
        <button
          type="button"
          onClick={onNewChat}
          className="w-full h-8 px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] font-medium text-base-800 dark:text-base-200 hover:bg-base-100 dark:hover:bg-base-900 transition-colors text-left"
        >
          <SquarePen size={15} className="shrink-0 text-base-600 dark:text-base-400" aria-hidden="true" />
          <span>새 채팅</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setQuery('');
          }}
          className={`w-full h-8 px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] transition-colors text-left ${
            searchOpen
              ? 'bg-base-200/60 dark:bg-base-850 text-base-900 dark:text-base-50'
              : 'text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900'
          }`}
        >
          <Search size={15} className="shrink-0 text-base-500 dark:text-base-400" aria-hidden="true" />
          <span>검색</span>
        </button>

        {searchOpen && (
          <div className="px-1 py-1">
            <input
              autoFocus
              name="threadSearch"
              autoComplete="off"
              aria-label="대화 검색"
              placeholder="대화 제목 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false);
                  setQuery('');
                }
              }}
              className="w-full h-8 px-2.5 rounded-xl bg-base-0 dark:bg-base-900 border border-base-200/80 dark:border-base-800 text-xs text-base-800 dark:text-base-100 placeholder:text-base-400 dark:placeholder:text-base-600"
            />
          </div>
        )}

        <button
          type="button"
          onClick={onOpenRoutines}
          className="w-full h-8 px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900 transition-colors text-left"
        >
          <CalendarCheck size={15} className="shrink-0 text-base-500 dark:text-base-400" aria-hidden="true" />
          <span>예약</span>
        </button>

        <button
          type="button"
          onClick={onPickWorkspace}
          title={settings.workspaceDir}
          className="w-full h-8 px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900 transition-colors text-left"
        >
          <Folder size={15} className="shrink-0 text-base-500 dark:text-base-400" aria-hidden="true" />
          <span className="truncate">{folderName}</span>
        </button>
      </nav>

      {/* Date-grouped chat history */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 mt-1">
        {!hasAnyThreads ? (
          <div className="px-3 pt-6 text-xs text-base-400 dark:text-base-600">
            {query.trim() ? '검색 결과가 없습니다' : '아직 대화가 없습니다'}
          </div>
        ) : (
          GROUP_ORDER.map((group) => {
            const list = groupedThreads[group];
            if (list.length === 0) return null;
            return (
              <div key={group}>
                <div className="px-2.5 pt-4 pb-1 text-[11px] font-medium text-base-500 dark:text-base-500">
                  {group}
                </div>
                <ul className="space-y-0.5">
                  {list.map((t) => {
                    const selected = t.id === activeThreadId;
                    const isRunning = t.id === runningThreadId;
                    const isConfirming = confirmDeleteId === t.id;

                    if (editingId === t.id) {
                      return (
                        <li
                          key={t.id}
                          className="h-8 px-2 rounded-xl bg-base-200/70 dark:bg-base-850 flex items-center"
                        >
                          <form
                            className="w-full"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (editText.trim()) onRenameThread(t.id, editText.trim());
                              setEditingId(null);
                            }}
                          >
                            <input
                              autoFocus
                              name="threadTitle"
                              autoComplete="off"
                              aria-label="대화 이름 편집"
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              onBlur={() => {
                                if (editText.trim()) onRenameThread(t.id, editText.trim());
                                setEditingId(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              className="no-focus-ring w-full bg-transparent text-[13px] text-base-900 dark:text-base-50"
                            />
                          </form>
                        </li>
                      );
                    }

                    return (
                      <li
                        key={t.id}
                        className={`group relative flex items-center h-8 rounded-xl transition-colors ${
                          selected
                            ? 'bg-base-200/70 dark:bg-base-850 text-base-900 dark:text-base-0 font-medium'
                            : 'text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onSelectThread(t.id);
                          }}
                          className="flex-1 min-w-0 h-full px-2.5 flex items-center text-[13px] text-left"
                        >
                          <span className="truncate">{t.title || '새 채팅'}</span>
                        </button>

                        {isRunning ? (
                          <span className="thread-spinner me-2.5" aria-label="실행 중" />
                        ) : isConfirming ? (
                          <div className="flex items-center gap-0.5 pe-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                onDeleteThread(t.id);
                              }}
                              className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10"
                              aria-label="대화 영구 삭제 확인"
                            >
                              삭제
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 rounded-md text-[11px] text-base-500 hover:bg-base-200/60 dark:hover:bg-base-800"
                              aria-label="삭제 취소"
                            >
                              취소
                            </button>
                          </div>
                        ) : (
                          <div className="hover-reveal flex items-center gap-0.5 pe-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(t.id);
                                setEditText(t.title);
                              }}
                              className="size-6 rounded-md flex items-center justify-center text-base-500 hover:bg-base-200/80 hover:text-base-900 dark:hover:bg-base-800 dark:hover:text-base-100"
                              aria-label="대화 이름 변경"
                            >
                              <Pencil size={12} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(t.id)}
                              className="size-6 rounded-md flex items-center justify-center text-base-500 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                              aria-label="대화 삭제"
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })
        )}
      </div>

      {/* Update notification strip */}
      {availableUpdate && onOpenUpdate && (
        <div className="shrink-0 mx-2 mb-1.5 px-2.5 py-2 rounded-xl bg-base-100 dark:bg-base-800 border border-base-300 dark:border-base-600 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenUpdate}
            className="flex-1 min-w-0 text-left text-[11.5px] font-medium text-base-700 dark:text-base-200 hover:underline truncate"
          >
            v{availableUpdate} 업데이트 가능
          </button>
          {onDismissUpdate && (
            <button
              type="button"
              onClick={onDismissUpdate}
              aria-label="업데이트 알림 닫기"
              className="text-base-700 dark:text-base-200/70 hover:text-brand text-xs leading-none px-1"
            >
              ×
            </button>
          )}
        </div>
      )}

      {/* Minimal footer */}
      <div className="shrink-0 p-2 border-t border-base-100 dark:border-base-850/40 flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex-1 h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] text-base-700 dark:text-base-300 hover:bg-base-100 dark:hover:bg-base-900 transition-colors text-left"
        >
          <Settings size={15} className="shrink-0 text-base-500 dark:text-base-400" aria-hidden="true" />
          <span>설정</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="size-9 rounded-xl flex items-center justify-center text-base-500 hover:bg-base-100 hover:text-base-800 dark:text-base-400 dark:hover:bg-base-900 dark:hover:text-base-100 transition-colors"
          aria-label={settings.theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}
        >
          {settings.theme === 'light' ? (
            <Moon size={15} aria-hidden="true" />
          ) : (
            <Sun size={15} aria-hidden="true" />
          )}
        </button>
      </div>
    </aside>
  );
};
