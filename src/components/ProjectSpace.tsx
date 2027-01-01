import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  FolderKanban,
  Globe2,
  Layers3,
  Monitor,
  NotebookPen,
  Paperclip,
  Pause,
  PenLine,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { PokatActionItem } from '../../shared/types';
import type { Projects } from '../agent/useProjects';
import {
  backgroundEligible,
  createProject,
  exportText,
  followUps,
  modes,
  nextStep,
  overdue,
  phase,
  templates,
  type Project,
  type Mode,
  type Phase,
} from '../agent/projects';
import { ApprovalCard } from './ApprovalCard';
import '../styles/projects.css';

const icons = {
  research: Globe2,
  desktop: Monitor,
  write: PenLine,
  apps: Layers3,
  meeting: NotebookPen,
};
const labels = {
  todo: '대기',
  active: '진행 중',
  review: '검토 요청',
  blocked: '확인 필요',
  done: '완료',
};
const hints = {
  write: '첨부한 텍스트와 직접 작성한 지침으로 작업합니다. 다른 앱에 접근하지 않습니다.',
  research: '웹에서 자료를 찾습니다. 검색어가 외부에 전송될 수 있습니다.',
  apps: '설정에서 연결한 서비스에 접근합니다. 작업마다 사용자의 승인을 받습니다.',
  desktop: '채팅에서 켠 PC 제어와 터미널 권한만 사용할 수 있습니다. 도구마다 승인을 요청합니다.',
  meeting: '동의받은 회의 기록만 사용하세요. 마이크로 받아쓰려면 아래 칸에서 Windows 키와 H를 누르세요.',
};
const date = (n: number) =>
  new Date(n).toLocaleString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
type Props = { w: Projects; busy: boolean; paused: boolean; items: PokatActionItem[]; model: string };
export function ProjectSpace({ w, busy, paused, items, model }: Props) {
  const [mode, setMode] = useState<Mode>('write');
  const [goal, setGoal] = useState('');
  const [actions, setActions] = useState(templates.write.join('\n'));
  const [source, setSource] = useState('');
  const [start, setStart] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('active');
  const [more, setMore] = useState('');
  const [feedback, setFeedback] = useState('');
  const [confirm, setConfirm] = useState('');
  const [auto, setAuto] = useState(false);
  const [editing, setEditing] = useState('');
  const [editText, setEditText] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const p = w.list.find((t) => t.id === w.selected);
  const next = p && nextStep(p);
  const running = p && p.id === w.running;
  const canRun = !busy && !paused && !w.pending && !w.issue && w.ready;
  const active = w.list.filter((t) => !t.archived && nextStep(t));
  const attention = (t: Project) =>
    ['blocked', 'review'].includes(nextStep(t)?.state || '') || overdue(t, Date.now());
  const view = w.list
    .filter(
      (t) =>
        (filter === 'archived' ? t.archived : !t.archived && (filter !== 'review' || attention(t))) &&
        t.goal.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => Number(attention(b)) - Number(attention(a)) || b.updated - a.updated);
  useEffect(() => {
    setFeedback(p?.feedback || '');
    setAuto(false);
    setMore('');
    setConfirm('');
    setNote('');
    setEditing('');
  }, [w.selected]);
  useEffect(() => {
    if (w.draft) {
      setGoal(w.draft);
      w.setDraft('');
    }
  }, [w.draft]);
  useEffect(() => {
    if (!w.open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !w.approval) w.setOpen(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [w.open, w.approval]);
  if (!w.open) return null;
  const attempt = async (fn: () => Promise<unknown>, msg = '') => {
    setNote('');
    try {
      await fn();
      if (msg) setNote(msg);
    } catch (e) {
      setNote(
        String(e)
          .replace(/^Error: /, '')
          .slice(0, 400),
      );
    }
  };
  const choose = (m: Mode) => {
    setMode(m);
    setStart('');
    setActions(templates[m].join('\n'));
    setNote('');
  };
  const create = async () => {
    const g = createProject(goal, mode, source, actions.split('\n'), due ? Date.parse(due) : undefined);
    if (start && backgroundEligible(mode)) {
      const at = Date.parse(start);
      if (!Number.isFinite(at) || at <= Date.now()) throw Error('시작 시각은 현재 이후로 지정하세요.');
      if (g.due && at >= g.due) throw Error('마감 전에 시작하도록 지정하세요.');
      g.startAt = at;
      g.scheduledModel = w.modelKey;
    }
    await w.change([g, ...w.list]);
    w.show(g.id);
    setFilter('active');
    setQuery('');
    setGoal('');
    setSource('');
    setDue('');
    choose('write');
  };
  const addTask = (title: string) =>
    attempt(async () => {
      const all = await window.pokat.getActionItems();
      if (!all.some((x) => x.title === title && x.status === 'open'))
        await window.pokat.upsertActionItem({
          title,
          status: 'open',
          source: 'user',
          priority: 'normal',
        });
      setAdded((a) => [...a, title]);
    }, '허브의 할 일에 추가했습니다.');
  const handleFile = async (file: File) => {
    if (file.size > 200000 || !/\.(txt|md|srt|vtt|csv)$/i.test(file.name))
      throw Error('200KB 이하의 텍스트·자막·CSV 파일을 선택하세요.');
    const value = (source + '\n' + (await file.text())).trim();
    if (value.length > 24000) throw Error('참고 자료는 총 24,000자까지 입력할 수 있습니다.');
    setSource(value);
  };
  const saveRevision = (s: Phase) =>
    attempt(async () => {
      if (!p) return;
      await w.revise(
        p,
        s.state === 'review' ? { ...s, result: editText.trim() } : { ...s, action: editText.trim() },
      );
      setEditing('');
    });
  const modeKeys = Object.keys(modes) as Mode[];
  return (
    <div
      className="work-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !w.approval) w.setOpen(false);
      }}
    >
      <section className="work" role="dialog" aria-modal="true" aria-label="프로젝트 공간">
        <aside>
          <div className="work-row font-semibold mb-4">
            <FolderKanban size={18} /> 프로젝트 <span className="work-sub">{active.length}</span>
          </div>
          <button
            className="work-go w-full"
            disabled={!!w.approval || !w.selected || w.running === 'plan'}
            onClick={() => {
              w.show('');
            }}
          >
            <Plus size={16} />새 프로젝트
          </button>
          <label className="work-row work-search">
            <Search size={14} />
            <input
              placeholder="프로젝트 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="work-row text-xs mb-3">
            {['active', 'review', 'archived'].map((key, i) => (
              <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>
                {['전체', '검토 ' + active.filter(attention).length, '보관함'][i]}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto">
            {view.map((g) => {
              const step = nextStep(g);
              const Icon = icons[g.mode];
              return (
                <button
                  className="work-item"
                  disabled={!!w.approval || w.running === 'plan'}
                  aria-pressed={p === g}
                  key={g.id}
                  onClick={() => w.show(g.id)}
                >
                  <div className="work-row">
                    <Icon size={14} />
                    <span className="truncate">{g.goal}</span>
                  </div>
                  <small>
                    {overdue(g, Date.now()) ? '기한 지남 · ' : ''}
                    {step ? labels[step.state] : '완료'} ·{' '}
                    {g.steps.filter((s) => s.state === 'done').length}/{g.steps.length}
                  </small>
                </button>
              );
            })}
            {!view.length && (
              <p className="work-sub px-1">
                {query ? '검색 결과가 없습니다.' : '여기에 표시할 프로젝트가 없습니다.'}
              </p>
            )}
          </div>
          <div className="work-sub pt-3">
            {w.pending ? '저장 중…' : w.issue ? '저장 상태 확인 필요' : '이 PC에 암호화 저장'}
            <br />
            {model}
          </div>
        </aside>
        <div className="min-w-0 flex flex-col flex-1">
          <header className="work-row px-6 py-3 border-b hairline">
            <span className="work-sub">Pokat</span>
            <ChevronRight size={13} />
            <span className="truncate">{p ? modes[p.mode] : '새 프로젝트'}</span>
            <div className="flex-1" />
            {w.running && !running && w.running !== 'plan' && (
              <button onClick={() => w.show(w.running)}>진행 중인 작업</button>
            )}
            {p && (
              <button
                title="결과를 Markdown으로 저장"
                onClick={() =>
                  attempt(async () => {
                    if (await invoke<boolean>('project_export', { data: exportText(p) }))
                      setNote('결과를 Markdown 파일로 저장했습니다.');
                  })
                }
              >
                <Download size={14} />
                내보내기
              </button>
            )}
            {p && !running && (
              <button
                onClick={() =>
                  attempt(() =>
                    w.patch(p.id, {
                      archived: !p.archived,
                      startAt: undefined,
                      scheduledModel: undefined,
                    }),
                  )
                }
              >
                <Archive size={14} />
                {p.archived ? '복원' : '보관'}
              </button>
            )}
            <button aria-label="프로젝트 닫기" disabled={!!w.approval} onClick={() => w.setOpen(false)}>
              <X size={17} />
            </button>
          </header>
          {(w.issue || note || paused) && (
            <div className="work-info" role="status">
              {w.issue || note || 'Pokat이 일시 중지되었습니다. 빠른 설정에서 재개하세요.'}
              {w.issue && w.ready && (
                <button onClick={() => attempt(() => w.change(w.list))}>다시 저장</button>
              )}
            </div>
          )}
          <div className="overflow-y-auto flex-1 px-7 py-6" key={w.selected}>
            {!p ? (
              <div className="space-y-5">
                <div>
                  <h2>어떤 일을 맡길까요?</h2>
                  <p className="work-sub mt-1">
                    목표를 정하고 각 단계의 결과를 다음 작업으로 이어가세요.
                  </p>
                </div>
                <div className="work-row flex-wrap">
                  {modeKeys.map((m) => {
                    const Icon = icons[m];
                    return (
                      <button
                        key={m}
                        className="work-chip"
                        disabled={w.running === 'plan'}
                        aria-pressed={mode === m}
                        onClick={() => choose(m)}
                      >
                        <Icon size={14} />
                        {modes[m]}
                      </button>
                    );
                  })}
                </div>
                <label>
                  목표
                  <textarea
                    aria-label="프로젝트 목표"
                    maxLength={1600}
                    rows={2}
                    placeholder="예) 첫 출시를 위한 소개글을 쓰고 피드백을 반영해 완성해 줘"
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                  />
                </label>
                {!goal && items.some((i) => i.status === 'open') && (
                  <div className="work-row flex-wrap">
                    <small>할 일에서 시작</small>
                    {items
                      .filter((i) => i.status === 'open')
                      .slice(0, 3)
                      .map((i) => (
                        <button key={i.id} onClick={() => setGoal(i.title)}>
                          {i.title.slice(0, 25)}
                        </button>
                      ))}
                  </div>
                )}
                <div>
                  <div className="work-row">
                    {mode === 'meeting' ? '회의 기록' : '참고 자료'}
                    <span className="flex-1" />
                    {mode === 'meeting' && (
                      <button
                        onClick={() =>
                          setSource((t) => t + '\n[' + new Date().toLocaleTimeString('ko-KR') + '] ')
                        }
                      >
                        시간 삽입
                      </button>
                    )}
                    <label className="work-row cursor-pointer text-xs">
                      <Paperclip size={13} />
                      파일 추가
                      <input
                        type="file"
                        aria-label="자료 추가"
                        hidden
                        accept=".txt,.md,.vtt,.srt,.csv"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void attempt(() => handleFile(f));
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  <textarea
                    aria-label="참고 자료"
                    value={source}
                    rows={mode === 'meeting' ? 6 : 2}
                    maxLength={24000}
                    onChange={(e) => setSource(e.target.value)}
                    placeholder="메모를 붙여넣거나 텍스트, 자막, CSV 파일을 추가하세요."
                  />
                  <p className="work-sub">
                    {hints[mode]} {source.length.toLocaleString()} / 24,000
                  </p>
                </div>
                <div>
                  <div className="work-row">
                    실행 계획
                    <span className="flex-1" />
                    {w.running === 'plan' ? (
                      <button onClick={w.stop}>생성 중단</button>
                    ) : (
                      <button
                        className="work-chip"
                        disabled={!goal.trim() || !canRun}
                        onClick={() => attempt(async () => setActions(await w.plan(goal, mode)))}
                      >
                        <Sparkles size={14} />
                        AI로 계획 짜기
                      </button>
                    )}
                  </div>
                  <textarea
                    aria-label="실행 계획"
                    value={actions}
                    rows={4}
                    maxLength={4800}
                    onChange={(e) => setActions(e.target.value)}
                  />
                  <p className="work-sub">
                    한 줄에 한 단계씩 작성하세요. 계획 생성 시 목표를, 실행 시 참고 자료와 이전 결과를
                    선택한 모델에 보냅니다.
                  </p>
                </div>
                {backgroundEligible(mode) && (
                  <div>
                    <label className="work-row">
                      <Play size={14} />
                      예약 시작
                      <input
                        type="datetime-local"
                        aria-label="프로젝트 예약 시작"
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                      />
                      {start && <button onClick={() => setStart('')}>예약 해제</button>}
                    </label>
                    {start && (
                      <p className="work-sub mt-2">
                        선택한 모델로 한 번만 최종 검토까지 실행합니다. Pokat을 켜고 프로젝트 창을 닫아
                        두세요. 15분 넘게 늦으면 보류합니다.
                      </p>
                    )}
                  </div>
                )}
                <div className="work-row flex-wrap">
                  <Clock3 size={15} />
                  마감 알림
                  <input
                    aria-label="마감 알림"
                    type="datetime-local"
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                  />
                  <div className="flex-1" />
                  <button
                    className="work-go"
                    disabled={!goal.trim() || !w.ready || w.pending || !!w.issue || w.running === 'plan'}
                    onClick={() => attempt(create)}
                  >
                    프로젝트 만들기
                    <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="work-row work-sub">
                  {modes[p.mode]}
                  <span>·</span>
                  {date(p.created)}
                  {p.due && (
                    <span className={overdue(p, Date.now()) ? 'text-amber-600' : ''}>
                      마감 {date(p.due)}
                    </span>
                  )}
                </div>
                {p.startAt && (
                  <div className="work-info my-3">
                    시작 예약 · {date(p.startAt)} · 실행하려면 프로젝트 창을 닫아 주세요.{' '}
                    <button
                      onClick={() =>
                        attempt(() => w.patch(p.id, { startAt: undefined, scheduledModel: undefined }))
                      }
                    >
                      예약 취소
                    </button>
                  </div>
                )}
                <h2 className="my-3 break-words">{p.goal}</h2>
                <div className="work-row mb-4">
                  {p.steps.map((s) => (
                    <div className={'work-progress ' + s.state} key={s.id} />
                  ))}
                  <small>
                    {p.steps.filter((s) => s.state === 'done').length}/{p.steps.length}
                  </small>
                </div>
                {p.source && (
                  <details className="mb-5">
                    <summary>참고 자료 · {p.source.length.toLocaleString()}자</summary>
                    <pre>{p.source}</pre>
                  </details>
                )}
                {p.steps.map((s, i) => (
                  <article key={s.id} className={'work-step ' + s.state}>
                    <div className="work-row">
                      <span className="work-index">
                        {s.state === 'done' ? <Check size={14} /> : i + 1}
                      </span>
                      <strong className="flex-1 break-words">{s.action}</strong>
                      <small>{labels[s.state]}</small>
                      {!p.archived && !running && s.state !== 'done' && (
                        <button
                          onClick={() => {
                            setEditing(s.id);
                            setEditText(s.state === 'review' ? s.result || '' : s.action);
                          }}
                        >
                          {s.state === 'review' ? '결과 편집' : '수정'}
                        </button>
                      )}
                    </div>
                    {editing === s.id && (
                      <div>
                        <textarea
                          rows={6}
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                        />
                        <button disabled={!editText.trim()} onClick={() => saveRevision(s)}>
                          수정 저장
                        </button>
                        <button onClick={() => setEditing('')}>취소</button>
                      </div>
                    )}
                    {s.log?.length ? (
                      <details>
                        <summary>작업 내역 {s.log.length}건</summary>
                        <pre>{s.log.join('\n')}</pre>
                      </details>
                    ) : null}
                    {s.result && s.state !== 'active' && (
                      <details open={s === next || (!next && i === p.steps.length - 1)}>
                        <summary>결과 보기 · {s.at && date(s.at)}</summary>
                        <pre>{s.result}</pre>
                        <div className="work-row flex-wrap">
                          <button
                            onClick={() =>
                              attempt(() => navigator.clipboard.writeText(s.result!), '복사했습니다.')
                            }
                          >
                            복사
                          </button>
                          <button
                            onClick={() =>
                              attempt(
                                () =>
                                  window.pokat.upsertNote({
                                    id: 'project_' + s.id,
                                    scope: 'user_note',
                                    title: s.action,
                                    content: s.result!,
                                  }),
                                '허브 노트에 저장했습니다.',
                              )
                            }
                          >
                            노트에 저장
                          </button>
                        </div>
                        {followUps(s.result).map((title) => (
                          <button
                            className="work-item"
                            key={title}
                            disabled={
                              added.includes(title) ||
                              items.some((t) => t.title === title && t.status === 'open')
                            }
                            onClick={() => addTask(title)}
                          >
                            ＋ 할 일 · {title}
                          </button>
                        ))}
                      </details>
                    )}
                    {s.error && <div className="work-info">{s.error}</div>}
                    {s.state === 'active' && (
                      <div className="mt-3 work-sub" aria-live="polite">
                        {w.hold ? '현재 동작 후 대기합니다.' : w.activity}
                        {w.recent.length > 0 && <pre>{w.recent.join('\n')}</pre>}
                        {w.image && (
                          <details>
                            <summary>최근 화면 확인</summary>
                            <img src={w.image} alt="작업 중 캡처한 화면" />
                          </details>
                        )}
                      </div>
                    )}
                  </article>
                ))}
                {!running && !p.archived && (
                  <>
                    {!next && (
                      <div className="work-row font-semibold my-5">
                        <CheckCircle2 size={17} />
                        모든 단계가 완료되었습니다.
                      </div>
                    )}
                    <div className="work-row mt-4">
                      <input
                        className="grow min-w-0"
                        maxLength={400}
                        aria-label="후속 작업"
                        placeholder="후속 작업을 추가하세요"
                        value={more}
                        onChange={(e) => setMore(e.target.value)}
                      />
                      <button
                        disabled={!more.trim() || p.steps.length >= 30}
                        onClick={() =>
                          attempt(async () => {
                            await w.patch(p.id, { steps: [...p.steps, phase(more)] });
                            setMore('');
                          })
                        }
                      >
                        <Plus size={14} />
                        단계 추가
                      </button>
                    </div>
                    {next && (
                      <textarea
                        aria-label="방향 수정"
                        className="mt-4"
                        rows={2}
                        placeholder="추가 지시나 질문에 대한 답변을 입력하세요. 다음 실행에 반영됩니다."
                        maxLength={1800}
                        value={feedback}
                        onChange={(e) => setFeedback(e.target.value)}
                      />
                    )}
                    {feedback !== (p.feedback || '') && (
                      <button
                        onClick={() =>
                          attempt(() => w.patch(p.id, { feedback }), '지침을 저장했습니다.')
                        }
                      >
                        지침 저장
                      </button>
                    )}
                  </>
                )}
                {p.archived && (
                  <div className="mt-6 text-red-500">
                    <button
                      onClick={() => {
                        if (confirm !== p.id) setConfirm(p.id);
                        else
                          void attempt(async () => {
                            await w.change(w.list.filter((t) => t.id !== p.id));
                            w.show('');
                          });
                      }}
                    >
                      {confirm === p.id ? '기록을 영구 삭제합니다. 다시 눌러 확인' : '프로젝트 삭제'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
          {w.approval && (
            <div className="p-4 max-h-[52%] overflow-y-auto">
              <ApprovalCard
                request={w.approval}
                onDecision={(d) => w.respond(d === 'deny' ? 'deny' : 'approve')}
              />
            </div>
          )}
          {p && !p.archived && next && !w.approval && (
            <footer className="work-row border-t hairline px-6 py-4 flex-wrap">
              {running ? (
                <>
                  <span className="work-sub flex-1">
                    {w.hold ? '일시 정지 요청됨' : '창을 닫아도 작업이 이어집니다.'}
                  </span>
                  <button disabled={paused} onClick={() => w.pause(!w.hold)}>
                    {w.hold ? <Play size={14} /> : <Pause size={14} />}
                    {w.hold ? '재개' : '일시 정지'}
                  </button>
                  <button className="text-red-500" onClick={w.stop}>
                    <Square size={13} />
                    중단
                  </button>
                </>
              ) : next.state === 'review' ? (
                <>
                  <span className="work-sub flex-1">결과를 검토해 주세요.</span>
                  <button
                    disabled={!!editing || w.pending}
                    onClick={() => attempt(() => w.revise(p, { ...next, state: 'todo' }))}
                  >
                    다시 준비
                  </button>
                  <button
                    className="work-go"
                    disabled={!!editing || w.pending}
                    onClick={() => attempt(() => w.revise(p, { ...next, state: 'done' }))}
                  >
                    <Check size={14} />
                    결과 확정
                  </button>
                </>
              ) : (
                <>
                  {['research', 'write', 'meeting'].includes(p.mode) && (
                    <label className="work-row text-xs">
                      <input
                        type="checkbox"
                        checked={auto}
                        onChange={(e) => setAuto(e.target.checked)}
                      />
                      최종 검토까지 연속 실행
                    </label>
                  )}
                  <div className="flex-1" />
                  <button
                    className="work-go"
                    disabled={!canRun || !!editing}
                    onClick={() =>
                      attempt(async () => {
                        if (feedback !== (p.feedback || '')) await w.patch(p.id, { feedback });
                        await w.run(p.id, auto);
                      })
                    }
                  >
                    <Play size={14} />
                    {p.startAt
                      ? '예약 대신 지금 실행'
                      : next.state === 'blocked'
                        ? '다시 시도'
                        : '단계 실행'}
                  </button>
                </>
              )}
            </footer>
          )}
        </div>
      </section>
    </div>
  );
}
