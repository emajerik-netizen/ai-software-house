// Stale / ghost agent detection (live patch 007): per-agent liveness, house.mjs agents --prune-stale, idempotency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, appendFileSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run } from './helpers.mjs';

const MIN = 60e3;
let seq = 0;
function setup(cfg) {
  const home = tempHome(); const root = join(home, '.claude', 'ai-house');
  mkdirSync(join(root, 'events'), { recursive: true }); mkdirSync(join(root, 'state'), { recursive: true });
  if (cfg) writeFileSync(join(root, 'config.json'), JSON.stringify(cfg));
  const now = Date.now();
  const add = (agoMin, type, f = {}) => {
    const ts = new Date(now - agoMin * MIN).toISOString();
    appendFileSync(join(root, 'events', ts.slice(0, 7) + '.jsonl'), JSON.stringify({ v: 1, ts, id: 'e' + (++seq), type, session_id: 'S1', project: 'code/x', ...f }) + '\n');
  };
  // an active main session (a turn 1 minute ago) so the old session-level rule alone would NOT mark anything stale
  add(300, 'session.started', { status: 'RUNNING', model: 'claude-opus-4-7', meta: { mode: 'BALANCED' } });
  add(1, 'prompt.submitted');
  // A: the real case - interrupted at an approval prompt, never a SubagentStop; its state file is left behind
  add(240, 'agent.started', { agent_id: 'aaaa', agent_type: 'backend-developer', status: 'RUNNING' });
  add(228, 'approval.requested', { agent_id: 'aaaa', agent_type: 'backend-developer' });
  writeFileSync(join(root, 'state', 'agent-aaaa.json'), JSON.stringify({ t: now - 240 * MIN, type: 'backend-developer' }));
  // B: long running but alive (own tool event 2 min ago)
  add(40, 'agent.started', { agent_id: 'bbbb', agent_type: 'qa-tester', status: 'RUNNING' });
  add(2, 'model.usage', { agent_id: 'bbbb', agent_type: 'qa-tester', scope: 'agent', model: 'claude-sonnet-5-5', usage: { input: 1, output: 1, cache_read: 0, cache_creation: 0, requests: 1, total: 2 } });
  writeFileSync(join(root, 'state', 'agent-bbbb.json'), JSON.stringify({ t: now - 40 * MIN }));
  // C: resumed - first run completed, second start 5 min ago
  add(180, 'agent.started', { agent_id: 'cccc', agent_type: 'code-reviewer', status: 'RUNNING' });
  add(170, 'agent.completed', { agent_id: 'cccc', agent_type: 'code-reviewer', status: 'COMPLETED', duration_ms: 600000 });
  add(5, 'agent.started', { agent_id: 'cccc', agent_type: 'code-reviewer', status: 'RUNNING' });
  writeFileSync(join(root, 'state', 'agent-cccc.json'), JSON.stringify({ t: now - 5 * MIN }));
  return { home, root, now, add };
}
const env = (c) => ({ AI_HOUSE_ROOT: join(c.home, '.claude', 'ai-house') });
const cli = (c, args) => run(join(REPO, 'ai-house', 'bin', 'house.mjs'), args, { home: c.home, env: env(c) });
const eventsOf = (c) => { const d = join(c.root, 'events'); return readdirSync(d).flatMap((f) => readFileSync(join(d, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))); };

async function buildIn(c, now) {
  process.env.AI_HOUSE_ROOT = c.root;
  const A = await import('../ai-house/lib/analytics.mjs?root=' + encodeURIComponent(c.root));
  return A.build({ days: 2, now });
}

test('stale: a run with no event of its own for 30+ min is STALE even though the session is active; live runs stay RUNNING', async () => {
  const c = setup();
  const m = await buildIn(c, c.now);
  const by = Object.fromEntries(m.runs.map((r) => [r.agent_id, r]));
  assert.equal(by.aaaa.status, 'STALE'); assert.equal(by.aaaa.stale, true); assert.equal(by.aaaa.staleReason, 'no-agent-activity');
  assert.equal(by.aaaa.duration_ms, 12 * MIN); // stops at the last event (approval 228 min ago, started 240 min ago)
  assert.equal(by.aaaa.lastEventAt, new Date(c.now - 228 * MIN).toISOString());
  assert.ok(by.aaaa.staleLabel);
  assert.equal(by.bbbb.status, 'RUNNING'); assert.equal(by.bbbb.stale, undefined);
  assert.equal(by.cccc.status, 'RUNNING'); // resumed: the new start resets the run
  assert.equal(m.runs.filter((r) => r.status === 'RUNNING').length, 2);
});

test('stale: staleAgentMinutes in config.json changes the threshold', async () => {
  const c = setup({ staleAgentMinutes: 500 });
  const m = await buildIn(c, c.now);
  assert.equal(m.runs.find((r) => r.agent_id === 'aaaa').status, 'RUNNING');
});

test('house.mjs agents: stale run is listed separately and not counted as running', () => {
  const c = setup();
  const r = cli(c, ['agents']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Running agents: 2\b/);
  assert.match(r.out, /Stale \/ no response .*: 1/);
  assert.match(r.out, /backend-developer .* aaaa/);
  assert.ok(existsSync(join(c.root, 'state', 'agent-aaaa.json'))); // plain listing never changes anything
});

test('agents --prune-stale: appends one interrupted/reconcile event, clears only that state file, idempotent, events untouched', () => {
  const c = setup();
  const before = eventsOf(c).length;
  const r1 = cli(c, ['agents', '--prune-stale']);
  assert.equal(r1.code, 0, r1.err); assert.match(r1.out, /Pruned 1 stale run/);
  const after = eventsOf(c);
  assert.equal(after.length, before + 1);
  const ev = after.find((e) => e.status === 'interrupted');
  assert.equal(ev.type, 'agent.completed'); assert.equal(ev.source, 'reconcile'); assert.equal(ev.agent_id, 'aaaa');
  assert.equal(ev.duration_ms, 12 * MIN); assert.ok(ev.last_activity);
  assert.ok(!existsSync(join(c.root, 'state', 'agent-aaaa.json')));
  assert.ok(existsSync(join(c.root, 'state', 'agent-bbbb.json')) && existsSync(join(c.root, 'state', 'agent-cccc.json')));
  // second run: nothing more
  const r2 = cli(c, ['agents', '--prune-stale']);
  assert.match(r2.out, /Pruned 0 stale run/);
  assert.equal(eventsOf(c).length, before + 1);
  // the run is now INTERRUPTED and no longer in the running or stale list
  assert.match(r2.out, /Running agents: 2\b/); assert.doesNotMatch(r2.out, /Stale \/ no response/);
});

test('#3: quiet (30-60 min) is shown as "No signal N min" and is NOT a prune candidate; only idle >= 2x threshold is lost and pruned', async () => {
  const c = setup();
  c.add(50, 'agent.started', { agent_id: 'dddd', agent_type: 'security-reviewer', status: 'RUNNING' });
  c.add(40, 'approval.requested', { agent_id: 'dddd', agent_type: 'security-reviewer' });
  writeFileSync(join(c.root, 'state', 'agent-dddd.json'), JSON.stringify({ t: c.now - 50 * MIN }));
  const m = await buildIn(c, c.now); const by = Object.fromEntries(m.runs.map((r) => [r.agent_id, r]));
  assert.equal(by.dddd.status, 'STALE'); assert.equal(by.dddd.staleLevel, 'quiet'); assert.match(by.dddd.staleLabel, /^No signal 4\d min$/);
  assert.equal(by.aaaa.staleLevel, 'lost'); assert.equal(by.aaaa.staleLabel, 'Lost / no response');
  const r = cli(c, ['agents', '--prune-stale']);
  assert.match(r.out, /Pruned 1 stale run/); assert.match(r.out, /prune candidates \(idle >= 60 min\): 1/);
  assert.ok(existsSync(join(c.root, 'state', 'agent-dddd.json')));
  assert.ok(!eventsOf(c).some((e) => e.status === 'interrupted' && e.agent_id === 'dddd'));
});

test('#1: a progress report (no agent_id) keeps ALL parallel running runs of that type alive, not only the newest', async () => {
  const c = setup();
  c.add(100, 'agent.started', { agent_id: 'p1', agent_type: 'frontend-developer', status: 'RUNNING' });
  c.add(5, 'agent.started', { agent_id: 'p2', agent_type: 'frontend-developer', status: 'RUNNING' });
  c.add(1, 'agent.progress', { agent_type: 'frontend-developer', source: 'agent-report', meta: { done: 1, total: 3, text: 'step' } });
  const m = await buildIn(c, c.now); const by = Object.fromEntries(m.runs.map((r) => [r.agent_id, r]));
  assert.equal(by.p1.status, 'RUNNING'); assert.equal(by.p2.status, 'RUNNING');
  assert.ok(by.p2.progress && !by.p1.progress); // the displayed step stays on one run
  const r = cli(c, ['agents', '--prune-stale']); assert.match(r.out, /Pruned 1 stale run/); // only aaaa
  assert.ok(!eventsOf(c).some((e) => e.status === 'interrupted' && e.agent_id === 'p1'));
});

test('#2: an interrupted record never overwrites a COMPLETED run; for an open run it marks the linked task UNKNOWN, not DONE', async () => {
  const c = setup();
  // completed first, interrupted later -> stays COMPLETED, task stays DONE
  c.add(150.01, 'task.assigned', { task_id: 'T1', agent_type: 'ceo', meta: { subagent: 'qa-tester', description: 'x' } });
  c.add(150, 'agent.started', { agent_id: 'g1', agent_type: 'qa-tester', status: 'RUNNING' });
  c.add(140, 'agent.completed', { agent_id: 'g1', agent_type: 'qa-tester', status: 'COMPLETED', task_id: 'T1', model: 'claude-sonnet-5-5', duration_ms: 600000 });
  c.add(10, 'agent.completed', { agent_id: 'g1', agent_type: 'qa-tester', status: 'interrupted', source: 'reconcile', task_id: 'T1', last_activity: new Date(c.now - 145 * MIN).toISOString() });
  // open run + interrupted -> INTERRUPTED, task UNKNOWN
  c.add(120.01, 'task.assigned', { task_id: 'T2', agent_type: 'ceo', meta: { subagent: 'code-reviewer', description: 'y' } });
  c.add(120, 'agent.started', { agent_id: 'g2', agent_type: 'code-reviewer', status: 'RUNNING', });
  c.add(60, 'agent.completed', { agent_id: 'g2', agent_type: 'code-reviewer', status: 'interrupted', source: 'reconcile', task_id: 'T2', last_activity: new Date(c.now - 100 * MIN).toISOString() });
  const m = await buildIn(c, c.now); const run = Object.fromEntries(m.runs.map((r) => [r.agent_id, r])); const task = Object.fromEntries(m.tasks.map((t) => [t.task_id, t]));
  assert.equal(run.g1.status, 'COMPLETED'); assert.equal(run.g1.model, 'claude-sonnet-5-5'); assert.equal(task.T1.status, 'DONE');
  assert.equal(run.g2.status, 'INTERRUPTED'); assert.notEqual(task.T2.status, 'DONE'); assert.equal(task.T2.status, 'UNKNOWN');
});
