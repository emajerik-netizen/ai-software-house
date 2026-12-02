import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, copyFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, tempHome, run, fixture } from './helpers.mjs';

// fixture events are dated at recording time; shift every ISO timestamp so the newest one is one minute old (the STALE logic stays untouched)
function freshEvents() {
  const raw = fixture('events.jsonl.txt'); const re = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
  const max = Math.max(...(raw.match(re) || []).map((s) => Date.parse(s)));
  const off = Date.now() - 60000 - max;
  return raw.replace(re, (s) => new Date(Date.parse(s) + off).toISOString());
}

// analytics reads AI_HOUSE_ROOT at import time, so each scenario runs in a child process with its own temp root
function seeded() {
  const home = tempHome();
  const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  const month = new Date().toISOString().slice(0, 7);
  writeFileSync(join(root, 'events', month + '.jsonl'), freshEvents());
  copyFileSync(join(REPO, 'ai-house', 'defaults', 'pricing.json'), join(root, 'pricing.json'));
  copyFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), join(root, 'org.json'));
  return { home, root };
}
function evalIn({ home, root }, code) {
  const script = join(home, 'probe.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};\nconst m = A.build({ days: 30 });\n${code}`);
  const r = run(script, [], { home, env: { AI_HOUSE_ROOT: root, AI_HOUSE_AGENTS: join(home, 'agents') } });
  assert.equal(r.code, 0, r.err);
  return JSON.parse(r.out);
}

test('analytics: sessions, runs, tokens and DERIVED price from fixture events', () => {
  const s = seeded();
  const o = evalIn(s, `
    const by = (k) => Object.fromEntries(A.usageBy(m, k).map((r) => [r.key, r]));
    console.log(JSON.stringify({ sessions: m.sessions.length, runs: m.runs.length, family: Object.keys(by('family')).sort(),
      sonnet: by('family').Sonnet.usage.total, usd: by('family').Sonnet.usd, status: A.telemetryStatus(m).status, tests: m.tests.length, esc: m.escalations.length }));`);
  assert.equal(o.sessions, 1); assert.equal(o.runs >= 1, true);
  assert.deepEqual(o.family, ['Opus', 'Sonnet']);
  assert.equal(o.sonnet, 1100000);
  assert.ok(Math.abs(o.usd - (1 * 2.0 + 0.1 * 10.0)) < 1e-9, 'sonnet-5-5: 1M in x $2 + 0.1M out x $10 = $3');
  assert.equal(o.status, 'OK'); assert.equal(o.tests, 1); assert.equal(o.esc, 1);
});

test('analytics: the generic org is merged with org.custom.json and a missing price gives N/A', () => {
  const s = seeded();
  writeFileSync(join(s.root, 'org.custom.json'), JSON.stringify({ nodes: [{ id: 'my-agent', kind: 'agent', department: 'engineering', level: 3 }] }));
  mkdirSync(join(s.home, 'agents'), { recursive: true });
  writeFileSync(join(s.home, 'agents', 'my-agent.md'), '---\nname: my-agent\ndescription: x\nmodel: sonnet\n---\nbody Graphify-first');
  const o = evalIn(s, `const c = A.agentConfigs(); console.log(JSON.stringify({ a: c.agents.map((x) => [x.id, x.department, x.level]), usd: A.apiEquivalentUsd('unknown-model', { input: 1, output: 1, cache_read: 0, cache_creation: 0 }) }));`);
  assert.deepEqual(o.a, [['my-agent', 'engineering', 3]]);
  assert.equal(o.usd, null);
});

test('analytics: no events -> NO_DATA, not fake numbers', () => {
  const home = tempHome(); const root = join(home, '.claude', 'ai-house'); mkdirSync(root, { recursive: true });
  const o = evalIn({ home, root }, `console.log(JSON.stringify({ s: A.telemetryStatus(m).status, n: m.sessions.length }));`);
  assert.deepEqual(o, { s: 'NO_DATA', n: 0 });
});

test('house.mjs status and report run on fixture data', () => {
  const s = seeded();
  const bin = join(REPO, 'ai-house', 'bin', 'house.mjs');
  const st = run(bin, ['status'], { home: s.home, env: { AI_HOUSE_ROOT: s.root } });
  assert.equal(st.code, 0, st.err); assert.match(st.out, /AI House · mode BALANCED/);
  const rp = run(bin, ['report', 'tokens', '--days', '30'], { home: s.home, env: { AI_HOUSE_ROOT: s.root } });
  assert.equal(rp.code, 0, rp.err); assert.match(rp.out, /Sonnet/); assert.match(rp.out, /NOT an invoice/);
});

test('house.mjs: item start/done and approval flow write manual.json and an audit trail', () => {
  const s = seeded(); const bin = join(REPO, 'ai-house', 'bin', 'house.mjs'); const env = { AI_HOUSE_ROOT: s.root };
  const id = run(bin, ['item', 'start', 'Demo task', '--level', 'L2', '--estimate', '60'], { home: s.home, env }).out.trim();
  assert.match(id, /^W-\d{8}-[0-9a-f]{6}$/);
  assert.match(run(bin, ['item', 'done', id, 'success'], { home: s.home, env }).out, /^OK/);
  const a = run(bin, ['approval', 'request', 'fable', 'Use the advisor', '--reason', 'stuck'], { home: s.home, env }).out;
  assert.match(a, /PENDING/);
  assert.equal(run(bin, ['item', 'done', 'nope', 'bogus'], { home: s.home, env }).code, 1);
});

test('analytics: designStats counts design events per product; concepts and system updates are DERIVED from preview.added (no duplicates), the rest MEASURED', () => {
  const s = seeded(); const month = new Date().toISOString().slice(0, 7); const ts = new Date(Date.now() - 30000).toISOString();
  const ev = (type, meta, id) => JSON.stringify({ ts, type, session_id: 'sd', project: 'p', source: 'cli', quality: 'MEASURED', llm: false, ...(id ? { id } : {}), meta });
  const P = 'prd-aaaaaaaa', Q = 'prd-bbbbbbbb';
  const lines = [ev('design.started', { product: P }), ev('preview.added', { product: P, id: 'p-001', artifact: 'concept' }), ev('preview.added', { product: P, id: 'p-002', artifact: 'concept' }),
    ev('preview.added', { product: P, id: 'p-003', artifact: 'tokens' }), ev('preview.added', { product: P, id: 'p-004' }), ev('preview.added', { product: P, id: 'p-005', artifact: 'mockup' }),
    ev('visual.finding.created', { product: P, severity: 'major', category: 'visual' }), ev('visual.finding.created', { product: P, severity: 'minor', category: 'visual' }), ev('visual.finding.resolved', { product: P, severity: 'major', category: 'visual' }),
    ev('accessibility.test.completed', { product: P, passed: 3, failed: 0, notRun: 2 }), ev('design.review.completed', { product: P, mode: 'gate' }), ev('design.handoff.completed', { product: P, previews: 1 }),
    ev('design.started', { product: Q }, 'dup-1'), ev('design.started', { product: Q }, 'dup-1'), ev('design.started', {}), ev('design.review.completed', { product: 'x'.repeat(5) })].join('\n') + '\n';
  appendFileSync(join(s.root, 'events', month + '.jsonl'), lines);
  const o = evalIn(s, `console.log(JSON.stringify(A.designStats(m)));`);
  const a = o.products.find((r) => r.product === P), b = o.products.find((r) => r.product === Q);
  assert.deepEqual(a, { product: P, designs: 1, concepts: 2, systemUpdates: 1, handoffs: 1, reviews: 1, a11yRuns: 1, findingsCreated: 2, findingsResolved: 1 }, 'mockup and untyped previews are not concept/system events');
  assert.equal(b.designs, 1, 'a duplicated event id counts once'); assert.equal(o.products.some((r) => !r.product), false, 'events without a product are ignored');
  assert.equal(o.totals.concepts, 2); assert.equal(o.quality.concepts, 'DERIVED'); assert.equal(o.quality.systemUpdates, 'DERIVED'); assert.equal(o.quality.a11yRuns, 'MEASURED'); assert.equal(o.quality.findingsCreated, 'MEASURED');
  const none = evalIn(seeded(), `console.log(JSON.stringify(A.designStats(m)));`); assert.deepEqual(none.products, []); assert.equal(none.totals.designs, 0);
});
