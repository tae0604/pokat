import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type {
  AgentStatusPayload,
  ApprovalRequest,
  ChatMessage,
  PokatSettings,
} from '../../shared/types';
import { runAgentTurn } from './runner';
import {
  scheduledDecision,
  restoreProjects,
  nextStep,
  finishPhase,
  projectPrompt,
  overdue,
  parsePlan,
  modes,
  type Project,
  type Phase,
  type Mode,
} from './projects';

type Controller = {
  settings: MutableRefObject<PokatSettings>;
  lock: MutableRefObject<boolean>;
  abort: MutableRefObject<boolean>;
  setBusy: (b: boolean) => void;
  status: (s: AgentStatusPayload) => void;
  enabled: boolean;
  computer: boolean;
  terminal: boolean;
  web: boolean;
  paused: boolean;
};
export function useProjects(c: Controller) {
  const config = c.settings.current;
  const selectedModel = config.providers[config.provider];
  const modelKey = JSON.stringify([
    config.provider,
    selectedModel?.model,
    selectedModel?.baseUrl?.split(/[?#]/)[0]?.replace(/\/\/[^/]*@/, '//'),
  ]);
  const [list, setList] = useState<Project[]>([]);
  const data = useRef<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState('');
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [selected, select] = useState('');
  const [activity, setActivity] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [image, setImage] = useState('');
  const [running, setRunning] = useState('');
  const [approval, setApproval] = useState<ApprovalRequest | null>(null);
  const decide = useRef<((d: 'approve' | 'deny') => void) | null>(null);
  const [hold, setHold] = useState(false);
  const held = useRef(false);
  const resume = useRef<(() => void) | null>(null);
  const [draft, setDraft] = useState('');
  const writes = useRef(Promise.resolve());
  const revision = useRef(0);
  function change(next: Project[]) {
    if (!ready) throw Error('저장소를 사용할 수 없습니다.');
    setList(next);
    data.current = next;
    setPending(true);
    const rev = ++revision.current;
    const save = writes.current.then(() => invoke<void>('project_save', { data: JSON.stringify(next) }));
    writes.current = save.catch(() => {});
    void save
      .then(
        () => {
          if (rev === revision.current) setIssue('');
        },
        (e) => {
          if (rev === revision.current) {
            const recovered = restoreProjects(JSON.stringify(data.current));
            data.current = recovered;
            setList(recovered);
            setIssue('저장하지 못했습니다. ' + String(e));
          }
        },
      )
      .finally(() => {
        if (rev === revision.current) setPending(false);
      });
    return save;
  }
  function patch(id: string, updates: Partial<Project>) {
    return change(
      data.current.map((p) => (p.id !== id ? p : { ...p, ...updates, updated: Date.now() })),
    );
  }
  function revise(p: Project, s: Phase) {
    return patch(p.id, { steps: p.steps.map((t) => (t.id === s.id ? s : t)) });
  }
  function respond(d: 'deny' | 'approve') {
    const fn = decide.current;
    decide.current = null;
    setApproval(null);
    fn?.(d);
  }
  function pause(value: boolean) {
    held.current = value;
    setHold(value);
    if (!value) {
      resume.current?.();
      resume.current = null;
    }
  }
  function show(id: string) {
    select(id);
    setOpen(true);
  }
  function stop() {
    c.abort.current = true;
    respond('deny');
    pause(false);
  }
  useEffect(() => {
    let live = true;
    void invoke<string>('project_load')
      .then((raw) => {
        if (!live) return;
        data.current = restoreProjects(raw ?? '[]');
        setList(data.current);
        setReady(true);
      })
      .catch((e) => setIssue('불러오지 못해 저장을 비활성화했습니다. ' + String(e)));
    const off = window.pokat.onEmergencyStop(() => {
      if (live) stop();
    });
    return () => {
      live = false;
      off();
    };
  }, []);
  useEffect(() => {
    if (c.paused && running && running !== 'plan') pause(true);
  }, [c.paused, running]);
  useEffect(() => {
    if (!ready || c.paused || issue) return;
    const check = () => {
      const due = data.current.filter((p) => overdue(p, Date.now()) && !p.reminded);
      if (!due.length) return;
      void change(data.current.map((p) => (due.includes(p) ? { ...p, reminded: true } : p)));
      const title = '프로젝트 마감 알림';
      const summary = due
        .map((p) => p.goal)
        .join(', ')
        .slice(0, 120);
      void window.pokat
        .appendActivity({ title, summary, kind: 'schedule', read: false, status: 'ok' })
        .catch(() => {});
      if (c.settings.current.notificationMode !== 'never')
        void window.pokat.sendNotification({ title, message: summary }).catch(() => {});
    };
    check();
    const timer = window.setInterval(check, 30000);
    return () => window.clearInterval(timer);
  }, [ready, c.paused, issue]);
  function start(id: string) {
    if (c.lock.current || c.settings.current.dotPaused)
      throw Error('진행 중인 작업이나 일시 중지 상태를 먼저 확인하세요.');
    c.lock.current = true;
    c.abort.current = false;
    c.setBusy(true);
    setRunning(id);
    setRecent([]);
    setImage('');
    setActivity('준비 중');
    pause(false);
    c.status({ state: 'working', text: id === 'plan' ? '계획 작성 중' : '프로젝트 진행 중' });
  }
  function end() {
    respond('deny');
    pause(false);
    setRunning('');
    setImage('');
    setActivity('');
    c.lock.current = false;
    c.setBusy(false);
    c.status({ state: 'idle', text: '대기 중' });
  }
  async function plan(goal: string, mode: Mode) {
    start('plan');
    try {
      const cfg = c.settings.current;
      await window.pokat.clearEmergencyStop();
      if (c.abort.current) throw Error('중단했습니다.');
      const result = await window.pokat.llmChat({
        requestId: crypto.randomUUID(),
        provider: cfg.provider,
        config: cfg.providers[cfg.provider],
        systemPrompt:
          '실행하지 말고 목표를 검증 가능한 2~5단계로 나누세요. 한국어 지시문 문자열의 JSON 배열만 출력하세요. 각 단계는 100자 이하. 권한 변경이나 전송은 제안하지 마세요.',
        messages: [
          {
            id: crypto.randomUUID(),
            role: 'user',
            content: modes[mode] + ' / ' + goal,
            createdAt: Date.now(),
          },
        ],
        tools: [],
        temperature: 0.15,
      });
      if (c.abort.current) throw Error('중단했습니다.');
      return parsePlan(result.content);
    } finally {
      end();
    }
  }
  async function run(id: string, continuous: boolean) {
    if (issue || !ready) throw Error('저장 상태를 확인하세요.');
    start(id);
    let p = data.current.find((g) => g.id === id);
    const cfg = c.settings.current;
    try {
      const checkpoint = async () => {
        while (held.current && !c.abort.current)
          await new Promise<void>((resolve) => {
            resume.current = resolve;
          });
      };
      while (p && !p.archived && !c.abort.current && !c.settings.current.dotPaused) {
        const s = nextStep(p);
        if (!s || s.state === 'review' || s.state === 'active') break;
        const pc = p.mode === 'desktop';
        if (pc && !c.computer && !c.terminal) throw Error('PC 제어 또는 터미널 권한을 켜세요.');
        if (p.mode === 'research' && !c.web) throw Error('웹 검색 권한을 켜세요.');
        const auto = continuous && !pc && p.mode !== 'apps' && p.steps.at(-1)?.id !== s.id;
        const user: ChatMessage = {
          role: 'user',
          id: crypto.randomUUID(),
          content: projectPrompt(p, s),
          createdAt: Date.now(),
        };
        let msgs = [user];
        await patch(p.id, {
          startAt: undefined,
          scheduledModel: undefined,
          steps: p.steps.map((t) => (t.id === s.id ? { ...s, state: 'active', error: undefined } : t)),
        });
        setRecent([]);
        setImage('');
        let outcome: Phase;
        try {
          await checkpoint();
          if (c.abort.current) throw Error('중단했습니다.');
          const result = await runAgentTurn({
            projectMode: p.mode,
            threadId: 'project:' + id,
            initialMessages: msgs,
            settings: { ...cfg, approvalMode: 'ask' },
            enableTerminal: pc && c.terminal,
            enableComputerUse: pc && c.computer,
            enableWebSearch: p.mode === 'research',
            autoApproveSession: false,
            callbacks: {
              checkpoint,
              shouldAbort: () => c.abort.current,
              onMessagesChange: (next) => {
                msgs = next;
                setRecent(
                  next
                    .flatMap((m) => m.toolResults || [])
                    .map((t) => (t.running ? '… ' : t.ok ? '✓ ' : '! ') + t.summary.slice(0, 150))
                    .slice(-8),
                );
              },
              onStatusChange: (st) => {
                setActivity(st.text);
                c.status(st);
              },
              onScreenCaptured: (b, m) => setImage('data:' + m + ';base64,' + b),
              requestApproval: (req) =>
                new Promise((resolve) => {
                  if (c.abort.current) {
                    resolve('deny');
                    return;
                  }
                  decide.current = resolve;
                  setApproval(req);
                  show(id);
                  void window.pokat.windowShowMain();
                }),
            },
          });
          msgs = result.messages;
          await checkpoint();
          outcome = finishPhase(s, msgs, c.abort.current, auto);
          if (
            !outcome.error &&
            p.mode === 'research' &&
            p.steps[0].id === s.id &&
            !msgs.some((m) =>
              m.toolResults?.some((t) => t.ok && ['web_fetch', 'web_search'].includes(t.name)),
            )
          ) {
            outcome = {
              ...outcome,
              state: 'review',
              error: '웹 검색 실행을 확인하지 못했습니다. 출처를 검토하세요.',
            };
          }
        } catch (e) {
          outcome = {
            ...finishPhase(s, msgs, c.abort.current, false),
            state: 'blocked',
            error: String(e).slice(0, 350),
          };
        }
        await patch(p.id, { steps: p.steps.map((t) => (t.id === s.id ? outcome : t)) });
        if (outcome.state !== 'done') {
          const title = outcome.state === 'review' ? '프로젝트 검토 요청' : '프로젝트 확인 필요';
          const summary = (p.goal + ' · ' + s.action).slice(0, 160);
          void window.pokat
            .appendActivity({
              title,
              summary,
              kind: 'schedule',
              read: false,
              status: outcome.state === 'review' ? 'ok' : 'error',
            })
            .catch(() => {});
          if (
            cfg.notificationMode !== 'never' &&
            (cfg.notificationMode === 'always' ||
              !(await window.pokat.windowIsFocused().catch(() => true)))
          )
            void window.pokat.sendNotification({ title, message: summary }).catch(() => {});
          break;
        }
        p = data.current.find((g) => g.id === id);
      }
    } finally {
      end();
    }
  }
  // A scheduled job may run once. Claim it on disk before the first model call.
  const tick = useRef(() => {});
  tick.current = () => {
    if (
      !c.enabled ||
      !ready ||
      issue ||
      pending ||
      c.lock.current ||
      c.paused ||
      open ||
      config !== c.settings.current
    )
      return;
    const due = data.current.find((p) => scheduledDecision(p, Date.now(), modelKey) !== 'wait');
    if (!due) return;
    if (scheduledDecision(due, Date.now(), modelKey) === 'review') {
      void patch(due.id, {
        startAt: undefined,
        scheduledModel: undefined,
        steps: due.steps.map((s, i) =>
          i === 0 && s.state === 'todo'
            ? {
                ...s,
                state: 'blocked',
                error: '예약 시각이 지났거나 실행 설정이 바뀌어 보류했습니다. 확인 후 직접 실행하세요.',
              }
            : s,
        ),
      });
      return;
    }
    void run(due.id, true).catch((e) => setIssue('예약을 실행하지 못했습니다. ' + String(e)));
  };
  useEffect(() => {
    const id = window.setInterval(() => tick.current(), 5000);
    return () => window.clearInterval(id);
  }, []);
  return {
    modelKey,
    list,
    ready,
    issue,
    pending,
    open,
    setOpen,
    selected,
    show,
    activity,
    recent,
    running,
    image,
    hold,
    pause,
    approval,
    respond,
    draft,
    setDraft,
    change,
    patch,
    revise,
    plan,
    run,
    stop: () => {
      stop();
      void window.pokat.emergencyStop();
    },
  };
}
export type Projects = ReturnType<typeof useProjects>;
