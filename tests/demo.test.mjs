import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, baseEnv, NAV_HEADERS } from './helpers.mjs';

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
  child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', '0', '--no-open'], { env: baseEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise((resolve, reject) => {
    let buf = ''; const t = setTimeout(() => reject(new Error('no start: ' + buf)), 15000);
    child.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
    child.stderr.on('data', (c) => { buf += c; });
  });
  html = (await get('/', { headers: NAV_HEADERS })).text; // the token is only injected for a browser navigation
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
  assert.equal(j.org.agents.length, 17); // +1: the demo design team (E3) adds one agent that has no demo agent file
  const ac = j.org.agents.find((a) => a.id === "accessibility-checker"); assert.deepEqual([ac.department, ac.autoAssigned, ac.source], ["design", true, "user"]);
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

test('demo in Slovak (AIH_DEMO_LANG=sk): page lang, served dictionary and the "auto" tooltip string are Slovak', async () => {
  const h2 = tempHome(); const c2 = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', '0', '--no-open'], { env: { ...baseEnv(h2), AIH_DEMO_LANG: 'sk' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const p2 = await new Promise((resolve, reject) => {
      let buf = ''; const t = setTimeout(() => reject(new Error('no start: ' + buf)), 15000);
      c2.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
      c2.stderr.on('data', (c) => { buf += c; });
    });
    const g = (path) => new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port: p2, path, headers: { Host: `127.0.0.1:${p2}` } }, (res) => { let d = ''; res.on('data', (x) => (d += x)); res.on('end', () => resolve(d)); }).on('error', reject); });
    assert.match(await g('/'), /<html lang="sk"/);
    const i18n = await g('/i18n.js'); assert.match(i18n, /window\.AIH_LANG="sk"/);
    const key = 'Assigned automatically: {0}. Change: house.mjs assign {1} <department>';
    const dict = JSON.parse(/window\.AIH_I18N=(.*);$/.exec(i18n.trim())[1]);
    assert.match(dict[key], /^Zaradené automaticky: \{0\}/);
    assert.ok((await g('/agenti.js')).includes(key), 'the UI uses this exact key');
    assert.ok(JSON.parse(await g('/api/agents')).org.agents.some((a) => a.autoAssigned), 'demo has an auto-assigned agent to show the tooltip on');
  } finally { c2.kill(); }
});

test('demo: a plain GET / (no navigation headers) carries the marker and no token', async () => {
  const r = await get('/'); assert.equal(r.status, 200); assert.ok(r.text.includes('<meta name="aih-app" content="control-center">')); assert.ok(!r.text.includes('aih-token'));
  assert.ok(html.includes('aih-token'), 'the navigation request got the token (needed to prove the demo still refuses every write)');
});

test('demo: telemetry corrections are visible - repeated agent snapshots counted once, history flush is BACKFILL, model from real usage', async () => {
  const j = JSON.parse((await get('/api/agents')).text);
  const run = [...j.live.recent, ...j.live.agents].find((r) => r.agent_id === 'demo-run-corr');
  assert.ok(run, 'the corrected demo agent is listed'); assert.equal(run.usage.total, 4100000);
  assert.deepEqual([run.model, run.modelRecorded, run.modelSource], ['claude-sonnet-5-5', 'claude-opus-4-8', 'usage']);
  assert.ok(j.telemetryCorrections.superseded >= 2 && j.telemetryCorrections.backfillTokens >= 343830000 && j.telemetryCorrections.modelFixed >= 1);
  assert.ok(j.usage.backfill.total >= 343830000 && j.usage.backfill.sessions.some((s) => s.key === 'demo-sess-old'));
  const t = j.overview.tokensToday; assert.equal(t.value, t.fresh); assert.equal(t.corrected, true); assert.equal(t.processed, t.fresh + t.cacheRead);
  assert.ok(t.processed < 343830000, 'the 344 M history flush is not in today');
  assert.ok(j.live.delegations.some((d) => d.to === 'code-reviewer' && d.count >= 1));
});

// WP-E review L5: the concept set puts every "today" event in today and never in the future, at any time of day (00:00:30, 00:45, 03:00), keeping the order and spacing.
test('concept demo set: events of today never lie in the future or before midnight, also right after midnight', async () => {
  const { spawnSync } = await import('node:child_process'); const { readdirSync, readFileSync: rf, mkdtempSync, rmSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join: j } = await import('node:path');
  for (const [hh, mm, ss] of [[0, 0, 30], [0, 45, 0], [3, 0, 0]]) {
    const dir = mkdtempSync(j(tmpdir(), 'aih-demo-time-'));
    const code = `const d=new Date();d.setHours(${hh},${mm},${ss},0);const fixed=d.getTime();Date.now=()=>fixed;const OD=Date;globalThis.Date=class extends OD{constructor(...a){a.length?super(...a):super(fixed)}static now(){return fixed}};
      const {buildDemo}=await import(${JSON.stringify(new URL('../dashboard/demo-data.mjs', import.meta.url).href)});buildDemo(${JSON.stringify(dir)});console.log(fixed);`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, AIH_DEMO_SET: 'concept', TZ: 'Europe/Bratislava' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); const fixed = Number(r.stdout.trim()); const d0 = new Date(fixed); const dayStart = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()).getTime();
    const evs = readdirSync(j(dir, 'events')).flatMap((f) => rf(j(dir, 'events', f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
    const today = evs.filter((e) => Date.parse(e.ts) >= dayStart - 1);
    assert.ok(today.length > 20, 'there are events of today at ' + hh + ':' + mm);
    assert.ok(today.every((e) => Date.parse(e.ts) <= fixed), 'no event in the future at ' + hh + ':' + mm + ':' + ss);
    const times = [...new Set(today.map((e) => Math.floor(Date.parse(e.ts) / 60e3)))];
    if (fixed - dayStart > 20 * 60e3) assert.ok(times.length > 5, 'events keep their spacing and do not collapse onto one minute at ' + hh + ':' + mm);
    rmSync(dir, { recursive: true, force: true });
  }
});
