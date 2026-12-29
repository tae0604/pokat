import React, { useEffect, useState } from 'react';
import { ArrowUp, FileText, Folder, Grid3X3, Play, RefreshCw, Square, X } from 'lucide-react';
import type { FileEntry, WindowInfo } from '../../shared/types';

interface InspectorDrawerProps {
  open: boolean;
  initialTab?: 'terminal' | 'screen' | 'files';
  workspaceDir: string;
  terminalLog: string;
  activeRunId: string | null;
  isAgentBusy: boolean;
  actionLogs: Array<{ time: number; action: string; detail: string }>;
  onRunCommand: (cmd: string) => void;
  onKillTerminal: () => void;
  onEmergencyStop: () => void;
  onClose: () => void;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  open,
  initialTab = 'screen',
  workspaceDir,
  terminalLog,
  activeRunId,
  isAgentBusy,
  actionLogs,
  onRunCommand,
  onKillTerminal,
  onEmergencyStop,
  onClose,
}) => {
  const [tab, setTab] = useState<'terminal' | 'screen' | 'files'>(initialTab);
  const [cmd, setCmd] = useState('');

  const [preview, setPreview] = useState<{ base64: string; mime: string } | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [cursor, setCursor] = useState<{ x: number; y: number; normX: number; normY: number } | null>(null);
  const [loadingScreen, setLoadingScreen] = useState(false);

  const [currentDir, setCurrentDir] = useState(workspaceDir);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ path: string; content: string } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setCurrentDir(workspaceDir);
  }, [workspaceDir]);

  const refreshScreen = async () => {
    setLoadingScreen(true);
    try {
      const cap = await window.pokat.captureScreen({
        hidePokat: true,
        restoreAfter: true,
        maxWidth: 800,
      });
      setPreview({ base64: cap.imageBase64, mime: cap.mimeType });
      setCursor(cap.cursor);
      const wins = await window.pokat.listWindows();
      setWindows(wins.slice(0, 10));
    } catch {
      // ignore
    } finally {
      setLoadingScreen(false);
    }
  };

  const refreshFiles = async (dir: string) => {
    try {
      const list = await window.pokat.filesList(dir);
      setEntries(list);
      setCurrentDir(dir);
    } catch {
      setEntries([]);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (tab === 'screen' && !preview) void refreshScreen();
    if (tab === 'files') void refreshFiles(currentDir);
  }, [open, tab]);

  useEffect(() => {
    if (!open || tab !== 'screen') return;
    const t = setInterval(async () => {
      try {
        setCursor(await window.pokat.getCursorPos());
      } catch {
        // ignore
      }
    }, 700);
    return () => clearInterval(t);
  }, [open, tab]);

  return (
    <aside
      aria-label="보조 작업 패널"
      className="w-[300px] shrink-0 h-full flex flex-col border-s border-base-100 dark:border-base-850/50 bg-base-50/70 dark:bg-base-950"
    >
      <div className="h-12 shrink-0 px-2.5 flex items-center justify-between border-b border-base-100 dark:border-base-850/50">
        <div className="flex items-center gap-0.5" role="tablist">
          {(['screen', 'terminal', 'files'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                tab === id
                  ? 'bg-base-200/80 dark:bg-base-850 text-base-900 dark:text-base-50'
                  : 'text-base-500 hover:text-base-800 dark:hover:text-base-200'
              }`}
            >
              {id === 'screen' ? '화면' : id === 'terminal' ? '터미널' : '파일'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {(isAgentBusy || activeRunId) && (
            <button
              type="button"
              onClick={onEmergencyStop}
              aria-label="실행 중인 작업 즉시 중단"
              className="px-2 py-1 rounded-lg bg-red-600 text-white text-[11px] font-medium inline-flex items-center gap-1"
            >
              <Square size={9} fill="currentColor" aria-hidden="true" />
              <span>중단</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="보조 패널 닫기"
            className="size-7 rounded-lg flex items-center justify-center text-base-500 hover:bg-base-200/60 dark:hover:bg-base-850"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-base-100 dark:divide-base-850/50">
        {tab === 'terminal' && (
          <div className="p-3 flex flex-col gap-2.5 h-full">
            <div className="flex items-center justify-between text-xs text-base-500">
              <span>PowerShell 출력</span>
              {activeRunId && (
                <button
                  type="button"
                  onClick={onKillTerminal}
                  className="text-brand hover:underline"
                >
                  프로세스 종료
                </button>
              )}
            </div>
            <pre className="flex-1 min-h-[200px] p-3 rounded-xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-900 font-mono text-[11.5px] leading-relaxed text-base-800 dark:text-base-200 whitespace-pre-wrap break-words overflow-y-auto">
              {terminalLog || `PS ${workspaceDir}> 명령 대기 중…\n`}
            </pre>
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (cmd.trim()) {
                  onRunCommand(cmd.trim());
                  setCmd('');
                }
              }}
            >
              <input
                name="manualCommand"
                autoComplete="off"
                spellCheck={false}
                aria-label="PowerShell 명령어 직접 입력"
                placeholder="명령 입력 (예: whoami)"
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-base-200 dark:border-base-700 bg-base-0 dark:bg-base-900 font-mono text-xs text-base-900 dark:text-base-100"
              />
              <button
                type="submit"
                aria-label="명령 실행"
                className="size-8 rounded-lg bg-base-900 text-base-0 dark:bg-base-0 dark:text-base-950 flex items-center justify-center"
              >
                <Play size={12} aria-hidden="true" />
              </button>
            </form>
          </div>
        )}

        {tab === 'screen' && (
          <>
            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between text-xs text-base-500">
                <span>화면 미리보기</span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label="좌표 눈금 오버레이 토글"
                    onClick={() => setShowGrid((v) => !v)}
                    className={`size-6 rounded-md flex items-center justify-center ${
                      showGrid
                        ? 'bg-brand/15 text-brand'
                        : 'text-base-400 hover:bg-base-200/60 dark:hover:bg-base-850'
                    }`}
                  >
                    <Grid3X3 size={12.5} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="화면 새로 캡처"
                    disabled={loadingScreen}
                    onClick={() => void refreshScreen()}
                    className="size-6 rounded-md flex items-center justify-center text-base-500 hover:bg-base-200/60 dark:hover:bg-base-850"
                  >
                    <RefreshCw size={12.5} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {preview ? (
                <div className="relative rounded-xl overflow-hidden border border-base-200 dark:border-base-800 bg-base-100 dark:bg-base-900">
                  <img
                    src={`data:${preview.mime};base64,${preview.base64}`}
                    alt="현재 데스크톱 미리보기"
                    className="w-full h-auto block"
                  />
                  {showGrid && <div className="coord-grid-overlay" aria-hidden="true" />}
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-base-400">
                  {loadingScreen ? '화면 캡처 중…' : '새로고침을 눌러 화면을 불러오세요'}
                </div>
              )}

              {cursor && (
                <div className="font-mono text-[11px] text-base-500 tabular">
                  좌표 ({cursor.normX}, {cursor.normY}) / {cursor.x}×{cursor.y}{'\u00A0'}px
                </div>
              )}
            </div>

            <div className="p-3 space-y-1.5">
              <div className="text-xs text-base-500 tabular">활성 창 ({windows.length})</div>
              <ul className="space-y-0.5">
                {windows.map((w) => (
                  <li key={w.hwnd}>
                    <button
                      type="button"
                      onClick={() => void window.pokat.focusWindow(w.title.slice(0, 20))}
                      className="w-full px-2 py-1 rounded-lg flex items-center justify-between gap-2 text-xs text-base-700 dark:text-base-300 hover:bg-base-200/50 dark:hover:bg-base-850 text-left"
                    >
                      <span className="truncate">{w.title}</span>
                      {w.isForeground && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] shrink-0">
                          전면
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-base-500">
                <span>최근 동작</span>
                <span className="tabular">{actionLogs.length}건</span>
              </div>
              {actionLogs.length === 0 ? (
                <div className="py-2 text-xs text-base-400">실행된 제어 기록이 없습니다</div>
              ) : (
                <ul className="space-y-1">
                  {actionLogs
                    .slice(-8)
                    .reverse()
                    .map((l, i) => (
                      <li key={i} className="flex items-center gap-2 text-xs text-base-600 dark:text-base-400">
                        <span className="text-brand font-medium shrink-0">{l.action}</span>
                        <span className="truncate">{l.detail}</span>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          </>
        )}

        {tab === 'files' && (
          <>
            <div className="p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-base-500">
                <span className="truncate">
                  {currentDir.split(/[\\/]/).filter(Boolean).pop() || currentDir}
                </span>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    aria-label="상위 폴더"
                    onClick={() => {
                      const norm = currentDir.replace(/[\\/]+$/, '');
                      const idx = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
                      if (idx > 0) {
                        const parent = norm.slice(0, idx);
                        void refreshFiles(/^[a-zA-Z]:$/.test(parent) ? `${parent}\\` : parent);
                      }
                    }}
                    className="size-6 rounded-md flex items-center justify-center hover:bg-base-200/60 dark:hover:bg-base-850"
                  >
                    <ArrowUp size={12.5} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="폴더 새로고침"
                    onClick={() => void refreshFiles(currentDir)}
                    className="size-6 rounded-md flex items-center justify-center hover:bg-base-200/60 dark:hover:bg-base-850"
                  >
                    <RefreshCw size={12.5} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <ul className="space-y-0.5">
                {entries.map((e) => (
                  <li key={e.path}>
                    <button
                      type="button"
                      onClick={async () => {
                        if (e.isDirectory) void refreshFiles(e.path);
                        else {
                          try {
                            const r = await window.pokat.filesRead({ filePath: e.path });
                            setSelectedFile({ path: e.path, content: r.content });
                          } catch (err) {
                            setSelectedFile({ path: e.path, content: String(err) });
                          }
                        }
                      }}
                      className="w-full px-2 py-1 rounded-lg flex items-center gap-2 text-xs text-base-700 dark:text-base-300 hover:bg-base-200/50 dark:hover:bg-base-850 text-left"
                    >
                      {e.isDirectory ? (
                        <Folder size={13} className="text-brand shrink-0" aria-hidden="true" />
                      ) : (
                        <FileText size={13} className="text-base-400 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{e.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {selectedFile && (
              <div className="p-3 space-y-1.5">
                <div className="text-xs text-base-500 truncate">
                  {selectedFile.path.split(/[\\/]/).pop()}
                </div>
                <pre className="p-2.5 rounded-xl border border-base-200 dark:border-base-800 bg-base-0 dark:bg-base-900 font-mono text-[11px] text-base-800 dark:text-base-200 whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                  {selectedFile.content}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
