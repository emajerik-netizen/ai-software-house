// Agent progress reports (house.mjs progress / agents), analytics linkage, shipped agents and the demo data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, tempHome, run, readEvents } from './helpers.mjs';
import { toFwd } from '../ai-house/lib/platform.mjs';
const F = (p) => (process.platform === 'win32' ? toFwd(p) : p); // embedded commands use forward slashes on Windows

const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
const INSTALL = join(REPO, 'scripts', 'install.mjs');
const J = (f) => JSON.parse(readFileSync(f, 'utf8'));

function rootWith(events) {
  const home = tempHome(); const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  for (const f of ['pricing.json', 'org.json']) copyFileSync(join(REPO, 'ai-house', 'defaults', f), join(root, f));
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return { home, root };
}
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
const base = (min) => [
  { v: 1, id: 's1', type: 'session.started', ts: ago(min + 2), session_id: 'S1', project: 'demo/app', model: 'claude-opus-4-8', meta: { mode: 'BALANCED' } },
  { v: 1, id: 'a1', type: 'agent.started', ts: ago(min), session_id: 'S1', project: 'demo/app', agent_id: 'run-1', agent_type: 'backend-developer' },
];

test('progress CLI writes an agent.progress event: step n/m, text cut to 100 chars and whitespace-normalised', () => {
  const home = tempHome();
  const long = 'x'.repeat(150);
  const r = run(HOUSE, ['progress', '--agent', 'backend-developer', '2/5', `parse   the\nschema ${long}`], { home, env: { CLAUDE_CODE_SESSION_ID: 'S9' } });
  assert.equal(r.code, 0, r.err); assert.match(r.out, /OK/);
  const e = readEvents(home).find((x) => x.type === 'agent.progress');
  assert.ok(e, 'event written');
  assert.equal(e.agent_type, 'backend-developer'); assert.equal(e.session_id, 'S9'); assert.equal(e.quality, 'ESTIMATED');
  assert.equal(e.meta.done, 2); assert.equal(e.meta.total, 5);
  assert.ok(e.meta.text.startsWith('parse the schema xxx') && e.meta.text.length === 100);
});

test('progress CLI: text without a fraction is allowed, a missing or invalid --agent is refused (exit 2, nothing written)', () => {
  const home = tempHome();
  assert.equal(run(HOUSE, ['progress', '--agent', 'qa-tester', 'just started'], { home }).code, 0);
  const e = readEvents(home).find((x) => x.type === 'agent.progress');
  assert.equal(e.meta.done, undefined); assert.equal(e.meta.text, 'just started');
  const home2 = tempHome();
  assert.equal(run(HOUSE, ['progress', '1/2', 'x'], { home: home2 }).code, 2);
  assert.equal(run(HOUSE, ['progress', '--agent', '../evil', '1/2'], { home: home2 }).code, 2);
  assert.equal(readEvents(home2).length, 0);
});

test('analytics: a report is attached to the running run of that agent type (latest wins, history capped at 20); non-running runs ignore it', () => {
  const evs = base(10);
  for (let i = 1; i <= 25; i++) evs.push({ v: 1, id: 'p' + i, type: 'agent.progress', ts: ago(9 - i * 0.3), session_id: 'S1', project: 'demo/app', agent_type: 'backend-developer', meta: { done: i, total: 25, text: 'step ' + i } });
  evs.push({ v: 1, id: 'a2', type: 'agent.started', ts: ago(8), session_id: 'S1', project: 'demo/app', agent_id: 'run-2', agent_type: 'qa-tester' });
  evs.push({ v: 1, id: 'a2c', type: 'agent.completed', ts: ago(7), session_id: 'S1', project: 'demo/app', agent_id: 'run-2', agent_type: 'qa-tester', duration_ms: 60000 });
  evs.push({ v: 1, id: 'pq', type: 'agent.progress', ts: ago(1), session_id: 'S1', project: 'demo/app', agent_type: 'qa-tester', meta: { done: 1, total: 2, text: 'late' } });
  const { home, root } = rootWith(evs);
  const script = join(home, 'probe.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};\nconst m = A.build({ days: 30 });\nconsole.log(JSON.stringify(m.runs));`);
  const r = run(script, [], { home, env: { AI_HOUSE_ROOT: root } }); assert.equal(r.code, 0, r.err);
  const runs = JSON.parse(r.out);
  const be = runs.find((x) => x.agent_id === 'run-1'); const qa = runs.find((x) => x.agent_id === 'run-2');
  assert.equal(be.status, 'RUNNING'); assert.deepEqual([be.progress.done, be.progress.total, be.progress.text, be.progress.quality], [25, 25, 'step 25', 'ESTIMATED']);
  assert.equal(be.reports.length, 20); assert.equal(be.reports[0].text, 'step 6');
  assert.equal(qa.status, 'COMPLETED'); assert.equal(qa.progress, undefined);
});

test('house.mjs agents lists running agents with their last report (and "no report" when there is none)', () => {
  const evs = base(5);
  evs.push({ v: 1, id: 'p1', type: 'agent.progress', ts: ago(2), session_id: 'S1', project: 'demo/app', agent_type: 'backend-developer', meta: { done: 2, total: 5, text: 'writing the API' } });
  evs.push({ v: 1, id: 'a3', type: 'agent.started', ts: ago(3), session_id: 'S1', project: 'demo/app', agent_id: 'run-3', agent_type: 'git-manager' });
  const { home } = rootWith(evs);
  const r = run(HOUSE, ['agents'], { home }); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Running agents: 2/);
  assert.match(r.out, /backend-developer .*step 2\/5 - writing the API .*agent self-report/);
  assert.match(r.out, /git-manager .*no report/);
});

test('every shipped agent carries the progress line with templated, portable paths; git-manager is registered in Operations', () => {
  const home = tempHome();
  const r = run(INSTALL, ['--yes'], { home }); assert.equal(r.code, 0, r.err + r.out);
  const dir = join(home, '.claude', 'agents'); const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
  assert.equal(files.length, 18, 'eighteen shipped agents (incl. ui-designer, design-director and graphify-setup)');
  const aih = join(home, '.claude', 'ai-house');
  for (const f of files) {
    const t = readFileSync(join(dir, f), 'utf8');
    assert.ok(t.includes('<!-- ai-house:protocol v2 -->'), f);
    assert.ok(t.includes(`"${F(process.execPath)}" "${F(aih)}/bin/house.mjs" progress --agent <your-name>`), f + ': rendered progress command');
    assert.ok(!t.includes('{{'), f + ': no placeholders left');
  }
  const gm = readFileSync(join(dir, 'git-manager.md'), 'utf8');
  assert.match(gm, /^name: git-manager$/m); assert.match(gm, /^disallowedTools: .*Edit.*Write/m);
  const org = J(join(aih, 'org.json')); const n = org.nodes.find((x) => x.id === 'git-manager');
  assert.deepEqual([n.department, n.reportsTo, n.level], ['operations', 'ceo', 3]);
  for (const id of ['windows-developer', 'android-developer', 'ios-developer']) { const p = org.nodes.find((x) => x.id === id); assert.deepEqual([p.department, p.reportsTo], ['engineering', 'solution-architect'], id); }
  const md = readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8');
  assert.match(md, /`git-manager`/); assert.match(md, /house\.mjs agents/);
  assert.match(readFileSync(join(home, '.claude', 'skills', 'ceo', 'SKILL.md'), 'utf8'), /Progress: after planning/);
});

test('docs/PROTOCOL.md has the same progress rule', () => {
  assert.match(readFileSync(join(REPO, 'docs', 'PROTOCOL.md'), 'utf8'), /Report progress to your supervisor[\s\S]*house\.mjs progress --agent <your-name>/);
});
