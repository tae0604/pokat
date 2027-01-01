import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProject,
  restoreProjects,
  availableTool,
  nextStep,
  projectPrompt,
  parsePlan,
  finishPhase,
  templates,
  followUps,
  exportText,
  scheduledDecision,
  overdue,
} from '../src/agent/projects.ts';
const newGoal = (mode = 'write') => createProject('test', mode, 'meeting source', templates[mode]);
const good = { role: 'assistant', content: '결과입니다.' };
test('strict plan parser supports fenced JSON and numbered plans', () => {
  assert.equal(parsePlan('```json\n["조사","검토"]\n```'), '조사\n검토');
  assert.equal(parsePlan('1. 조사\n2. 검토'), '조사\n검토');
  for (const raw of ['[]', '{}', 'hello', '["","hi"]', '[1,2]']) assert.throws(() => parsePlan(raw));
});
test('empty and oversized plans are rejected', () => {
  assert.throws(() => createProject('test', 'meeting', '', ['1']));
  assert.throws(() => createProject('test', 'write', '', Array(13).fill('a')));
  assert.throws(() => createProject('test', 'write', '', [' ']));
});
test('interrupted steps are never resumed silently', () => {
  const p = newGoal();
  p.steps[0].state = 'active';
  assert.equal(nextStep(restoreProjects(JSON.stringify([p]))[0]).state, 'blocked');
  assert.throws(() => restoreProjects('null'));
  assert.throws(() => restoreProjects('[{}]'));
});
test('approved edits are used as context, future instructions are not', () => {
  const p = newGoal();
  const a = nextStep(p);
  Object.assign(a, { state: 'done', result: 'custom edit' });
  const input = projectPrompt(p, nextStep(p));
  assert.match(input, /custom edit/);
  assert.ok(!input.includes(p.steps.at(-1).action));
  assert.ok(exportText(p).includes('custom edit'));
  assert.ok(!exportText(p).includes('meeting source'));
});
test('cancellation, unanswered prompts, tool failures and uncertainty stop automatic advancement', () => {
  const step = nextStep(newGoal());
  for (const messages of [
    [],
    [{ ...good, content: '추가 사항이 있나요?' }],
    [{ ...good, content: '[확인 필요]' }],
    [good, { toolResults: [{ name: 'a', ok: false, summary: 'error' }] }],
  ]) {
    assert.equal(finishPhase(step, messages, false, true).state, 'blocked');
  }
  assert.equal(finishPhase(step, [good], true, true).state, 'blocked');
  assert.equal(finishPhase(step, [good], false, false).state, 'review');
  assert.equal(finishPhase(step, [good], false, true).state, 'done');
});
test('no write, shell or connected app through research and writing modes', () => {
  for (const mode of ['meeting', 'research', 'write'])
    for (const name of [
      'write_file',
      'keyboard_type',
      'plugin_action',
      'run_terminal',
      'batch_actions',
      'save_memory',
    ])
      assert.equal(availableTool(mode, name), false);
  assert.equal(availableTool('desktop', 'batch_actions'), false);
  assert.equal(availableTool('research', 'web_search'), true);
  assert.equal(availableTool('desktop', 'act_on_control'), true);
  assert.equal(availableTool('apps', 'plugin_action'), true);
  assert.equal(availableTool('apps', 'open_app'), false);
});
test('only explicitly scheduled fresh projects can start on matching models', () => {
  const p = newGoal();
  p.startAt = 500;
  p.scheduledModel = 'local';
  assert.equal(scheduledDecision(p, 1, 'local'), 'wait');
  assert.equal(scheduledDecision(p, 700, 'local'), 'run');
  assert.equal(scheduledDecision(p, 700, 'external'), 'review');
  assert.equal(scheduledDecision(p, 910000, 'local'), 'review');
  for (const mode of ['desktop', 'apps'])
    assert.equal(scheduledDecision({ ...p, mode }, 700, 'local'), 'review');
  assert.equal(scheduledDecision({ ...p, archived: true }, 700, 'local'), 'wait');
  p.steps[0].state = 'blocked';
  assert.equal(scheduledDecision(p, 700, 'local'), 'review');
});
test('deadline only for unfinished unarchived projects', () => {
  const p = newGoal();
  p.due = 200;
  assert.ok(!overdue(p, 100));
  assert.ok(overdue(p, 200));
  assert.ok(!overdue({ ...p, archived: true }, 300));
  p.steps.forEach((s) => (s.state = 'done'));
  assert.ok(!overdue(p, 300));
});
test('meeting action candidates deduplicate and do not include checked items', () => {
  assert.deepEqual(followUps('- [ ] a\n- [ ] a\n- [x] b\n* [ ] c'), ['a', 'c']);
});
