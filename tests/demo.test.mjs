import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome } from './helpers.mjs';

let child, port, home, html;
const get = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, text: d }));
  });
  r.on('error', reject); if (body) r.write(body); r.end();
});

before(async () => {
  home = tempHome();
  // a "real" activity log with a sentinel: demo mode must never read it
  const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), JSON.stringify({ v: 1, id: 'x', type: 'session.started', ts: new Date().toISOString(), session_id: 'REAL-SENTINEL', project: 'real/secret-project' }) + '\n');
  child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', '0', '--no-open'], { env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise((resolve, reject) => {
    let buf = ''; const t = setTimeout(() => reject(new Error('no start: ' + buf)), 15000);
    child.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
    child.stderr.on('data', (c) => { buf += c; });
  });
  html = (await get('/')).text;
});
after(() => child && child.kill());

test('demo: persistent banner is in the page shell', () => {
  assert.match(html, /class="demo-banner"[^>]*>DEMO DATA .{1,3} synthetic, not real telemetry</);
});

test('demo: serves synthetic data only and never the real log', async () => {
  const j = JSON.parse((await get('/api/agents')).text);
  assert.equal(j.available, true); assert.equal(j.demo, true);
  const raw = JSON.stringify(j);
  assert.ok(!raw.includes('REAL-SENTINEL') && !raw.includes('secret-project'));
  assert.ok(!raw.includes(home) && !/aih-demo-/.test(raw), 'no temp or home paths');
  assert.ok(j.sessions.length >= 10 && j.org.agents.some((a) => a.id === 'cto-advisor'));
  assert.ok(j.live.agents.length >= 2 && j.live.agents.some((a) => a.eta && a.eta.quality === 'ESTIMATED'));
  assert.deepEqual(j.graph.graphs.map((g) => g.project), ['demo/acme-portal', 'demo/demo-app', 'demo/mobile-notes']);
  assert.ok(j.approvals.pending >= 1 && j.timeSavings.auto.some((t) => t.baseline_ms));
});

test('demo: running agents carry self-reports (history, ESTIMATED), one agent has none; git-manager is in the org', async () => {
  const j = JSON.parse((await get('/api/agents')).text);
  const by = (t) => j.live.agents.find((r) => r.agent_type === t && r.status === 'RUNNING');
  const m = by('m365-developer'); assert.equal(m.progress.done, 3); assert.equal(m.progress.total, 5); assert.equal(m.progress.quality, 'ESTIMATED'); assert.equal(m.reports.length, 3);
  assert.ok(by('backend-developer').progress.at && by('qa-tester').progress); assert.equal(by('git-manager').progress, undefined);
  const gm = j.org.agents.find((a) => a.id === 'git-manager'); assert.deepEqual([gm.department, gm.reportsTo], ['operations', 'ceo']);
  assert.equal(j.org.agents.length, 15);
});

test('demo: the page ships the report UI (column, supervisor section, CEO node) and Slovak strings', async () => {
  const js = (await get('/agenti.js')).text; const sk = JSON.parse((await get('/i18n/sk.json')).text);
  for (const k of ['Report', 'Reports from subordinates', 'no report', 'Report history ({0})', '{0} min ago']) { assert.ok(js.includes(k), k); assert.ok(sk[k], 'sk: ' + k); }
  assert.ok(js.includes('ceoPseudo') && js.includes('repCell'));
});

test('demo: read-only - every write and the prompt/export reads are refused', async () => {
  const token = /name="aih-token" content="([0-9a-f]+)"/.exec(html)[1];
  const h = { 'Content-Type': 'application/json', 'X-AIH-Token': token };
  assert.equal((await get('/api/agents/config', { method: 'POST', headers: h, body: JSON.stringify({ patch: { mode: 'MAX' } }) })).status, 403);
  assert.equal((await get('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await get('/api/agents/export', { headers: { 'X-AIH-Token': token } })).status, 403);
});
