import type {
  AutonomousUpdateChip,
  PokatActionItem,
  ToolResult,
} from '../../shared/types';

function clipLabel(raw: string, max = 26): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function collectToolChips(tools: ToolResult[]): AutonomousUpdateChip[] {
  const chips: AutonomousUpdateChip[] = [];
  for (const t of tools) {
    if (!t.ok) continue;
    if (t.name === 'save_memory') {
      chips.push({ kind: 'note', label: clipLabel(t.summary.replace(/^기억에 저장했습니다:\s*/, '메모 저장: '), 34), tab: 'notes' });
    } else if (t.name === 'manage_note' && !t.summary.includes('조회') && !t.summary.includes('삭제')) {
      chips.push({ kind: 'note', label: clipLabel(t.summary, 34), tab: 'notes' });
    } else if (t.name === 'manage_action_item' && !t.summary.includes('조회') && !t.summary.includes('삭제')) {
      chips.push({ kind: 'action_item', label: clipLabel(t.summary, 34), tab: 'tasks' });
    } else if (t.name === 'create_watcher') {
      chips.push({ kind: 'watcher', label: clipLabel(t.summary.replace(/^감시 등록됨:\s*/, '감시 시작: '), 34), tab: 'watch' });
    } else if (t.name === 'create_schedule') {
      chips.push({ kind: 'schedule', label: clipLabel(t.summary.replace(/^예약 등록됨:\s*/, '예약 등록: '), 34), tab: 'watch' });
    } else if (t.name === 'manage_automation_rule' && !t.summary.includes('조회') && !t.summary.includes('삭제')) {
      chips.push({ kind: 'automation', label: clipLabel(t.summary, 34), tab: 'watch' });
    }
  }
  return chips;
}

function extractDueTimestamp(text: string): number | undefined {
  const now = new Date();
  if (/내일까지|내일\s/.test(text)) {
    const t = new Date(now);
    t.setDate(t.getDate() + 1);
    t.setHours(18, 0, 0, 0);
    return t.getTime();
  }
  if (/오늘\s*(?:밤|저녁|안으로)|오늘까지/.test(text)) {
    const t = new Date(now);
    t.setHours(21, 0, 0, 0);
    if (t.getTime() < now.getTime()) t.setHours(23, 59, 0, 0);
    return t.getTime();
  }
  const minMatch = text.match(/(\d+)\s*분\s*(?:뒤|후|안에)/);
  if (minMatch) {
    const mins = Math.max(1, Math.min(10080, Number(minMatch[1])));
    return now.getTime() + mins * 60_000;
  }
  return undefined;
}

function extractPreferenceNote(userText: string): { title: string; content: string } | null {
  const t = userText.replace(/\s+/g, ' ').trim();
  if (t.length < 6 || t.length > 140 || t.endsWith('?')) return null;

  const browserMatch = t.match(/내\s*기본\s*브라우저(?:는|은)\s*([A-Za-z가-힣0-9\s]{2,20})/);
  if (browserMatch) {
    return { title: '기본 브라우저', content: browserMatch[1].replace(/[.,!]+$/, '').trim() };
  }
  const prefMatch = t.match(/^(?:앞으로|항상)\s+(.{4,80}?)(?:해\s*줘|해줘|해\s*주세요|해라|부탁해)[.!]*$/);
  if (prefMatch) {
    return { title: '응답 및 작업 선호', content: t.replace(/[!]+$/, '') };
  }
  const likeMatch = t.match(/나는\s+(.{2,60}?)(?:좋아해|선호해|주로\s*써|많이\s*써)[.!]*$/);
  if (likeMatch) {
    return { title: '사용자 선호', content: t.replace(/[!]+$/, '') };
  }
  return null;
}

function extractTaskCandidate(userText: string): { title: string; dueAt?: number } | null {
  const t = userText.replace(/\s+/g, ' ').trim();
  if (t.length < 5 || t.length > 120 || t.endsWith('?')) return null;
  if (/(?:예약|알림\s*맞춰|감시|지켜봐|끝나면\s*알려)/.test(t)) return null;

  const explicitAdd = t.match(/^(?:할\s*일에\s*추가|챙겨\s*둬|잊지\s*않게)\s*[:,-]?\s*(.{3,80})$/);
  if (explicitAdd) {
    return {
      title: explicitAdd[1].replace(/(?:해야\s*(?:해|함|겠다)|추가해\s*줘|기억해\s*줘)[.!]*$/, '').trim(),
      dueAt: extractDueTimestamp(t),
    };
  }
  const commitMatch = t.match(/^(?:나중에|오늘까지|내일까지|이따가)\s+(.{3,70}?)(?:해야\s*해|해야겠다|해야\s*함|하기|할게|정리해야)[.!]*$/);
  if (commitMatch) {
    const clean = commitMatch[1].trim();
    if (clean.length >= 3) {
      return { title: clean, dueAt: extractDueTimestamp(t) };
    }
  }
  return null;
}

function findCompletedTask(userText: string, openItems: PokatActionItem[]): PokatActionItem | null {
  const t = userText.replace(/\s+/g, ' ').trim();
  if (!/(?:다\s*했어|끝냈어|완료했어|끝났어|해치웠어)/.test(t)) return null;
  const cleaned = t
    .replace(/(?:다\s*했어|끝냈어|완료했어|끝났어|해치웠어|이제|방금|아까|그거|저거)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (cleaned.length < 2) return null;
  const tokens = cleaned.split(' ').filter((w) => w.length >= 2);
  for (const item of openItems) {
    const tl = item.title.toLowerCase();
    if (tokens.some((tok) => tl.includes(tok))) return item;
  }
  return null;
}

export async function curateTurnAutonomously(params: {
  userText: string;
  turnTools: ToolResult[];
  existingActionItems: PokatActionItem[];
}): Promise<AutonomousUpdateChip[]> {
  const { userText, turnTools, existingActionItems } = params;
  const chips = collectToolChips(turnTools);
  const calledNames = new Set(turnTools.map((t) => t.name));

  // Do not duplicate if the model already called structured brain tools
  if (!calledNames.has('manage_note') && !calledNames.has('save_memory')) {
    const pref = extractPreferenceNote(userText);
    if (pref) {
      try {
        await window.pokat.upsertNote({
          scope: 'user_note',
          title: pref.title,
          content: pref.content,
          tags: ['auto'],
        });
        chips.push({
          kind: 'note',
          label: `노트 저장됨: ${clipLabel(pref.title, 20)}`,
          tab: 'notes',
        });
      } catch {
        // ignore persistence error
      }
    }
  }

  if (!calledNames.has('manage_action_item')) {
    const openItems = existingActionItems.filter((i) => i.status === 'open');
    const doneMatch = findCompletedTask(userText, openItems);
    if (doneMatch) {
      try {
        await window.pokat.toggleActionItem(doneMatch.id, 'done');
        chips.push({
          kind: 'action_item',
          label: `할 일 완료됨: ${clipLabel(doneMatch.title, 20)}`,
          tab: 'tasks',
        });
      } catch {
        // ignore
      }
    } else {
      const candidate = extractTaskCandidate(userText);
      if (candidate && candidate.title.length >= 2) {
        try {
          await window.pokat.upsertActionItem({
            title: candidate.title,
            dueAt: candidate.dueAt,
            source: 'pokat',
            status: 'open',
            priority: 'normal',
          });
          chips.push({
            kind: 'action_item',
            label: `할 일 추가됨: ${clipLabel(candidate.title, 20)}`,
            tab: 'tasks',
          });
        } catch {
          // ignore
        }
      }
    }
  }

  return chips;
}
