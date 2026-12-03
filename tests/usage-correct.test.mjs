import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, tempHome, run } from './helpers.mjs';

// real-shaped, anonymised fixtures (tests/fixtures/telemetry); the 2026-12-02 timeline is anchored to local noon of today (all events fall on one local day, whatever the run time)
const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
const T_FIXTURE_DAY = /"usage_day":"2026-12-02"/g;
function shifted(name) {
  const raw = readFileSync(join(REPO, 'tests', 'fixtures', 'telemetry', name + '.jsonl.txt'), 'utf8');
  // the old backfill bucket (2026-11-20) must keep its date: only the 2026-12-02 timeline moves
  const base = Date.parse('2026-12-02T08:00:00.000Z'); const noon = new Date(); noon.setHours(12, 0, 0, 0); const off = noon.getTime() - base;
  const out = raw.replace(ISO, (s) => (Date.parse(s) >= base ? new Date(Date.parse(s) + off).toISOString() : s));
  const today = (() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; })();
  return out.replace(T_FIXTURE_DAY, `"usage_day":"${today}"`);
}

function seeded(name) {
  const home = tempHome(); const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  const text = shifted(name);
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), text);
  copyFileSync(join(REPO, 'ai-house', 'defaults', 'pricing.json'), join(root, 'pricing.json'));
  copyFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), join(root, 'org.json'));
  return { home, root };
}
// analytics reads AI_HOUSE_ROOT at import time -> child process per scenario
function evalIn(name, code) {
  const s = seeded(name);
  const script = join(s.home, 'probe.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};
import { correctModel, tokenTotals } from ${JSON.stringify(pathToFileURL(join(REPO, 'dashboard', 'usage-correct.mjs')).href)};
const raw = A.loadEvents({ days: 30 }); const m0 = A.build({ days: 30 }); const before = { fable: A.fableStats(m0).activations, sessionTotal: m0.sessions.reduce((a, x) => a + x.usage.total, 0) };
const m = correctModel(A.build({ days: 30 }), raw, A); const today = A.localDay();
const T = (rows) => tokenTotals(rows.filter((r) => r.quality !== 'BACKFILL'));
${code}`);
  const r = run(script, [], { home: s.home, env: { AI_HOUSE_ROOT: s.root, AI_HOUSE_AGENTS: join(s.home, 'agents') } });
  assert.equal(r.code, 0, r.err);
  return JSON.parse(r.out);
}

test('F1b agent-cumulative: 6 repeated snapshots of one agent count once (5 262 022, not 18 998 409)', () => {
  const o = evalIn('agent-cumulative', `console.log(JSON.stringify({ before: before.sessionTotal, run: m.runs[0].usage.total, req: m.runs[0].usage.requests, sess: m.sessions[0].usage.total, task: m.tasks[0].usage.total, c: m.corrections, today: T(m.usage.filter((r) => r.day === today)).processed }));`);
  assert.equal(o.before, 18998409);
  assert.equal(o.run, 5262022); assert.equal(o.sess, 5262022); assert.equal(o.task, 5262022); assert.equal(o.req, 58);
  assert.equal(o.c.superseded, 5); assert.equal(o.c.version, 1); assert.equal(o.today, 5262022);
});

test('F2b backfill-session: 580 195 899 of a history flush stays in the session but not in today / 7 days / byDay', () => {
  const o = evalIn('backfill-session', `const d = A.usageBy(m, 'day', (r) => r.quality !== 'BACKFILL');
    console.log(JSON.stringify({ today: T(m.usage.filter((r) => r.day === today)).processed, bf: m.backfill, old: m.sessions.find((s) => s.session_id === 'sOld').usage.total, byDay: d.reduce((a, x) => a + x.usage.total, 0), c: m.corrections, q: m.usage.map((r) => r.quality).sort() }));`);
  assert.equal(o.today, 2000000);
  assert.equal(o.bf.total, 580195899); assert.equal(o.bf.sessions.length, 1); assert.equal(o.bf.sessions[0].key, 'sOld');
  assert.equal(o.old, 580195899); assert.equal(o.byDay, 2000000);
  assert.equal(o.c.backfillEvents, 1); assert.equal(o.c.backfillTokens, 580195899); assert.deepEqual(o.q, ['BACKFILL', 'MEASURED']);
});

test('F5b model-picked: model from the real usage; the recorded (parent pick) is kept; no false Fable run', () => {
  const o = evalIn('model-picked', `const r = (id) => m.runs.find((x) => x.agent_id === id); const t = (id) => m.tasks.find((x) => x.task_id === id);
    console.log(JSON.stringify({ before: before.fable, after: A.fableStats(m).activations, a1: [r('a1').model, r('a1').modelRecorded, r('a1').modelSource], a2: [r('a2').model, r('a2').modelRecorded, r('a2').modelSource], t1: [t('tool1').model, t('tool1').modelRecorded, t('tool1').modelSource], fixed: m.corrections.modelFixed }));`);
  assert.equal(o.before, 1); assert.equal(o.after, 0);
  assert.deepEqual(o.a1, ['claude-sonnet-5-5', 'claude-opus-4-8', 'usage']);
  assert.deepEqual(o.a2, ['claude-sonnet-5-5', 'claude-fable-5', 'usage']);
  assert.deepEqual([o.t1[0], o.t1[2]], ['claude-sonnet-5-5', 'usage']); // modelRecorded of a task depends on the order of task.completed / agent.completed in the log
  assert.equal(o.fixed, 2);
});

test('delta mode (patch 006): three delta events of one agent are all summed (forward compatible)', () => {
  const o = evalIn('delta-mode', `console.log(JSON.stringify({ run: m.runs[0].usage.total, req: m.runs[0].usage.requests, c: m.corrections.superseded }));`);
  assert.equal(o.run, 300000); assert.equal(o.req, 27); assert.equal(o.c, 0);
});

test('F4 fresh: input + output + cache_creation (24.67 M) beside cache_read (855.56 M) and processed', () => {
  const o = evalIn('fresh', `console.log(JSON.stringify(T(m.usage.filter((r) => r.day === today))));`);
  assert.equal(o.fresh, 10258 + 4710000 + 19950000); assert.equal(o.value, o.fresh);
  assert.ok(Math.abs(o.fresh - 24.67e6) < 0.01e6);
  assert.equal(o.cacheRead, 855560000); assert.equal(o.processed, o.fresh + o.cacheRead);
});

test('mixed pre/post patch: latest cumulative GROUP + deltas with offset_from >= its offset_to; stale delta and old snapshots superseded; backfill bucket excluded from today', () => {
  const o = evalIn('mixed', `const a = m.runs.find((r) => r.agent_id === 'a1');
    console.log(JSON.stringify({ run: a.usage.total, model: [a.model, a.modelRecorded, a.modelSource], sess: m.sessions[0].usage.total, today: T(m.usage.filter((r) => r.day === today)).processed, bf: m.backfill.total, c: m.corrections, days: [...new Set(m.usage.map((r) => r.day))].sort() }));`);
  assert.equal(o.run, 3000000 + 500000 + 250000 + 100000);
  assert.deepEqual(o.model, ['claude-sonnet-5-5', 'claude-opus-4-8', 'usage']);
  assert.equal(o.sess, 3850000 + 400000 + 900000);
  assert.equal(o.bf, 900000); assert.equal(o.today, 3850000 + 400000);
  assert.equal(o.c.superseded, 3); assert.equal(o.c.backfillEvents, 1); assert.equal(o.c.modelFixed, 1);
  assert.ok(o.days.includes('2026-11-20'), 'a patch-006 bucket keeps its own usage_day');
});

test('idempotence: a second correctModel call changes nothing; an existing m.corrections skips the whole function', () => {
  const o = evalIn('mixed', `const a = JSON.stringify(m); const again = correctModel(m, raw, A); const b = JSON.stringify(again);
    const m2 = A.build({ days: 30 }); m2.corrections = { version: 9 }; const before2 = JSON.stringify(m2); correctModel(m2, raw, A);
    console.log(JSON.stringify({ same: a === b, skipped: JSON.stringify(m2) === before2, repeat: JSON.stringify({ ...correctModel(A.build({ days: 30 }), raw, A), generated: 0 }) === JSON.stringify({ ...JSON.parse(a), generated: 0 }) }));`);
  assert.equal(o.same, true); assert.equal(o.skipped, true); assert.equal(o.repeat, true);
});

test('F1b: inside the winning cumulative group, mode-less pre-patch events with the same offset_to are dropped (no double count)', () => {
  const s = seeded('mixed'); const f = join(s.root, 'ev' + 'ents', new Date().toISOString().slice(0, 7) + '.jsonl');
  const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
  const twin = JSON.parse(lines.find((l) => l.includes('"usage_mode":"cumulative"') && l.includes('claude-sonnet-5-5'))); // a pre-patch twin: same offset_to 9000, no usage_mode
  delete twin.usage_mode; twin.id = 'twin-1'; lines.push(JSON.stringify(twin)); writeFileSync(f, lines.join('\n'));
  const script = join(s.home, 'p3.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};
import { correctModel } from ${JSON.stringify(pathToFileURL(join(REPO, 'dashboard', 'usage-correct.mjs')).href)};
const m = correctModel(A.build({ days: 30 }), A.loadEvents({ days: 30 }), A); console.log(JSON.stringify(m.runs.find((r) => r.agent_id === 'a1').usage.total));`);
  const r = run(script, [], { home: s.home, env: { AI_HOUSE_ROOT: s.root, AI_HOUSE_AGENTS: join(s.home, 'agents') } });
  assert.equal(r.code, 0, r.err); assert.equal(JSON.parse(r.out), 3850000);
});

test('F2b heuristic BACKFILL of a pre-patch main event depends on the loaded window (documented): without its session prompt/start in rawEvents it is BACKFILL; events with usage_day do not depend on it', () => {
  const b = evalIn('backfill-session', `const x = correctModel(A.build({ days: 30 }), raw.filter((e) => e.type !== 'prompt.submitted' && e.type !== 'session.started'), A);
    console.log(JSON.stringify({ n: x.usage.filter((r) => r.quality === 'BACKFILL').length, full: m.usage.filter((r) => r.quality === 'BACKFILL').length }));`);
  assert.equal(b.full, 1); assert.equal(b.n, 2, 'a live session whose prompt is outside the window is heuristically BACKFILL too');
  const o = evalIn('mixed', `const x = correctModel(A.build({ days: 30 }), raw.filter((e) => e.type !== 'prompt.submitted' && e.type !== 'session.started'), A);
    console.log(JSON.stringify({ n: x.usage.filter((r) => r.quality === 'BACKFILL').length, full: m.usage.filter((r) => r.quality === 'BACKFILL').length }));`);
  assert.equal(o.n, o.full);
});

test('pre-patch cumulative events without offset_to fall back to the highest requests per (agent, model)', () => {
  const s = seeded('agent-cumulative');
  const f = join(s.root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl');
  const stripped = readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { const e = JSON.parse(l); if (e.type === 'model.usage') { delete e.offset_to; delete e.offset_from; } return JSON.stringify(e); }).join('\n');
  writeFileSync(f, stripped);
  const script = join(s.home, 'p2.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};
import { correctModel } from ${JSON.stringify(pathToFileURL(join(REPO, 'dashboard', 'usage-correct.mjs')).href)};
const m = correctModel(A.build({ days: 30 }), A.loadEvents({ days: 30 }), A); console.log(JSON.stringify(m.runs[0].usage.total));`);
  const r = run(script, [], { home: s.home, env: { AI_HOUSE_ROOT: s.root, AI_HOUSE_AGENTS: join(s.home, 'agents') } });
  assert.equal(r.code, 0, r.err); assert.equal(JSON.parse(r.out), 5262022);
});
