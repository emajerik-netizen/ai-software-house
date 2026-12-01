// Current task of running agents: analytics links the latest not yet linked task.assigned (same session, same subagent type, -5 s .. +120 s) to agent.started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, tempHome, run } from './helpers.mjs';

function runsFor(events) {
  const home = tempHome(); const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  const now = Date.now(); const iso = (offsetS) => new Date(now + offsetS * 1000).toISOString();
  const lines = events.map((e, i) => JSON.stringify({ v: 1, id: 'e' + i, ts: iso(e.at), session_id: 'S1', project: 'd/a', ...e.ev, ...(e.at === undefined ? {} : {}) }));
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), lines.join('\n') + '\n');
  copyFileSync(join(REPO, 'ai-house', 'defaults', 'pricing.json'), join(root, 'pricing.json')); copyFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), join(root, 'org.json'));
  const script = join(home, 'probe.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};\nconst m = A.build({ days: 30 });\nconsole.log(JSON.stringify(m.runs.map((r) => ({ id: r.agent_id, type: r.agent_type, task_id: r.task_id, description: r.description, q: r.descriptionQ, status: r.status }))));`);
  const r = run(script, [], { home, env: { AI_HOUSE_ROOT: root, AI_HOUSE_AGENTS: join(home, 'agents') } });
  assert.equal(r.code, 0, r.err);
  return Object.fromEntries(JSON.parse(r.out).map((x) => [x.id, x]));
}
const assign = (at, tid, subagent, description, session = 'S1') => ({ at, ev: { type: 'task.assigned', session_id: session, task_id: tid, tool_use_id: tid, meta: { subagent, description } } });
const start = (at, id, type, session = 'S1') => ({ at, ev: { type: 'agent.started', session_id: session, agent_id: id, agent_type: type } });

test('agent.started is linked to the delegation of the same subagent type in the same session (DERIVED)', () => {
  const r = runsFor([assign(-30, 't1', 'qa-tester', 'Test the filter'), start(-29, 'r1', 'qa-tester')]);
  assert.equal(r.r1.description, 'Test the filter'); assert.equal(r.r1.task_id, 't1'); assert.equal(r.r1.q, 'DERIVED'); assert.equal(r.r1.status, 'RUNNING');
});
test('window: 5 s before the delegation .. 120 s after; outside it, another type, another session or a used task are not linked (UNAVAILABLE)', () => {
  const r = runsFor([
    assign(-300, 'ta', 'qa-tester', 'A'), start(-100, 'late', 'qa-tester'),            // 200 s after the delegation: too late
    assign(-90, 'tb', 'qa-tester', 'B'), start(-90, 'same', 'qa-tester'),              // same timestamp: linked
    assign(-70, 'td', 'backend-developer', 'D'), start(-69, 'othertype', 'qa-tester'),
    assign(-60, 'te', 'qa-tester', 'E', 'S2'), start(-59, 'othersession', 'qa-tester'),
  ]);
  assert.equal(r.late.q, 'UNAVAILABLE'); assert.equal(r.late.description, undefined);
  assert.equal(r.same.description, 'B');
  assert.equal(r.othertype.q, 'UNAVAILABLE', 'a qa-tester start does not take the backend-developer task');
  assert.equal(r.othersession.q, 'UNAVAILABLE');
});
test('one task is linked to one run only; the latest unlinked task wins; a subagent without type means general-purpose', () => {
  const r = runsFor([
    assign(-50, 'x1', 'qa-tester', 'first'), assign(-49, 'x2', 'qa-tester', 'second'), start(-48, 'a', 'qa-tester'), start(-47, 'b', 'qa-tester'), start(-46, 'c', 'qa-tester'),
    { at: -40, ev: { type: 'task.assigned', task_id: 'g1', tool_use_id: 'g1', meta: { description: 'generic' } } }, start(-39, 'g', 'general-purpose'),
  ]);
  assert.equal(r.a.description, 'second'); assert.equal(r.b.description, 'first'); assert.equal(r.c.q, 'UNAVAILABLE', 'both tasks are used up');
  assert.equal(r.g.description, 'generic');
});
test('agent.completed keeps the linked description, or overrides it with the measured one', () => {
  const kept = runsFor([assign(-30, 't1', 'qa-tester', 'Linked label'), start(-29, 'r1', 'qa-tester'), { at: -10, ev: { type: 'agent.completed', agent_id: 'r1', agent_type: 'qa-tester', task_id: 't1', duration_ms: 19000, meta: {} } }]);
  assert.equal(kept.r1.description, 'Linked label'); assert.equal(kept.r1.q, 'DERIVED'); assert.equal(kept.r1.status, 'COMPLETED');
  const over = runsFor([assign(-30, 't1', 'qa-tester', 'Linked label'), start(-29, 'r1', 'qa-tester'), { at: -10, ev: { type: 'agent.completed', agent_id: 'r1', agent_type: 'qa-tester', task_id: 't1', duration_ms: 19000, meta: { description: 'Measured label' } } }]);
  assert.equal(over.r1.description, 'Measured label'); assert.equal(over.r1.q, 'MEASURED');
  const bare = runsFor([start(-29, 'r2', 'qa-tester'), { at: -10, ev: { type: 'agent.completed', agent_id: 'r2', agent_type: 'qa-tester', duration_ms: 1, meta: {} } }]);
  assert.equal(bare.r2.q, 'UNAVAILABLE');
});

test('dashboard: org node shows "▸ <description>" with +N and a tooltip, Live table has the description column, CSS and Slovak strings exist', () => {
  const js = readFileSync(join(REPO, 'dashboard', 'agenti.js'), 'utf8'); const css = readFileSync(join(REPO, 'dashboard', 'agenti.css'), 'utf8'); const sk = JSON.parse(readFileSync(join(REPO, 'dashboard', 'i18n', 'sk.json'), 'utf8'));
  assert.match(js, /const nodeTask = /); assert.match(js, /'▸ ' \+ t/); assert.match(js, /' \(\+' \+ \(rs\.length - 1\) \+ '\)'/); assert.match(js, /nodeTask\(a\), nodeEta\(a, d\)/);
  assert.match(js, /\{ h: T\('Description'\) \}/);
  assert.match(css, /\.ag-node small\.ag-node-task[^}]*text-overflow: ellipsis/);
  assert.ok(sk['Task: '] && sk["short label from the CEO's delegation brief"]);
});
