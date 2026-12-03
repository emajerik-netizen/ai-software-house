import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, run, fixture, baseEnv, NAV_HEADERS, SAME_ORIGIN_FETCH, MARKER, tokenFromHtml } from './helpers.mjs';

// fixture events are dated at recording time; shift every ISO timestamp so the newest one is one minute old (the STALE logic stays untouched)
function freshEvents() {
  const raw = fixture('events.jsonl.txt'); const re = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
  const max = Math.max(...(raw.match(re) || []).map((s) => Date.parse(s)));
  const off = Date.now() - 60000 - max;
  return raw.replace(re, (s) => new Date(Date.parse(s) + off).toISOString());
}

let child, base, port, token, home;
const req = (path, { method = 'GET', headers = {}, body, host } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: host || `127.0.0.1:${port}`, ...headers } }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: d }));
  });
  r.on('error', reject); if (body) r.write(body); r.end();
});

before(async () => {
  home = tempHome();
  const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), freshEvents());
  for (const f of ['pricing.json', 'org.json']) copyFileSync(join(REPO, 'ai-house', 'defaults', f), join(root, f));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ language: 'en' }));
  child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--port', '0', '--no-open'], { env: baseEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise((resolve, reject) => {
    let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 10000);
    child.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
    child.stderr.on('data', (c) => { buf += c; });
  });
  const home1 = await req('/', { headers: NAV_HEADERS }); token = tokenFromHtml(home1.text); // the token is only injected for a browser navigation
});
after(() => child && child.kill());

test('GET / serves the shell with a token, security headers and no Prehľad dependency', async () => {
  const r = await req('/', { headers: NAV_HEADERS });
  assert.equal(r.status, 200); assert.ok(token); assert.ok(r.text.includes(MARKER));
  assert.match(r.headers['content-security-policy'], /default-src 'self'; script-src 'self'/);
  assert.equal(r.headers['x-frame-options'], 'DENY'); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(r.text, /mc\/tokens\.css/); assert.match(r.text, /base\.css/);
  assert.equal((r.text.match(/<script(?![^>]*\ssrc=)/g) || []).length, 0, 'no inline script (CSP script-src self)');
  for (const f of ['/base.css', '/agenti.css', '/agenti.js', '/shell.js', '/preview-view.js', '/i18n.js', '/i18n/sk.json', '/mc/tokens.css', '/mc/mc.css', '/mc/icons.js', '/mc/nav-model.js']) assert.equal((await req(f)).status, 200, f);
  // Mission Control tokens: dark default, light via [data-theme=light] / system preference, and the compat alias layer for the old variable names
  const tok = (await req('/mc/tokens.css')).text;
  for (const v of ['--muted', '--amber', '--cyan', '--line-2', '--green', '--slate', '--rose', '--faint', '--violet', '--line', '--glass', '--glass-2', '--display', '--sink', '--ink', '--sans', '--grad', '--bg']) assert.ok(tok.includes(v + ':'), v);
  assert.ok(tok.includes('prefers-color-scheme: light') && tok.includes('[data-theme=dark]') && tok.includes('[data-theme=light]'));
  assert.ok(tok.includes('--bg:var(--mc-bg)') && tok.includes('--cyan:var(--mc-data)'));
});

test('GET /api/agents returns available:true with the seeded events', async () => {
  const r = await req('/api/agents'); const j = JSON.parse(r.text);
  assert.equal(r.status, 200); assert.equal(j.available, true);
  assert.equal(j.overview.activeSessions >= 0, true); assert.ok(j.usage.byFamily.some((x) => x.key === 'Sonnet'));
  assert.equal(j.telemetry.status, 'OK');
  // WP-C: additive shape - tokens today/7d carry fresh/cacheRead/processed/backfill; usage rows carry fresh + cacheRead; corrections summary present
  const t = j.overview.tokensToday; assert.equal(t.value, t.fresh); assert.equal(t.quality, 'MEASURED'); assert.equal(t.corrected, true);
  for (const k of ['fresh', 'cacheRead', 'processed']) assert.equal(typeof t[k], 'number', k);
  assert.ok(t.backfill && typeof t.backfill.value === 'number' && typeof t.backfill.events === 'number');
  assert.ok(j.usage.byFamily.every((x) => typeof x.fresh === 'number' && typeof x.cacheRead === 'number'));
  assert.deepEqual(Object.keys(j.usage.backfill).sort(), ['fresh', 'sessions', 'total']);
  assert.equal(j.telemetryCorrections.version, 1); assert.ok(Array.isArray(j.live.delegations));
});

test('POST without a token is 403; wrong content type 415; foreign Origin 403; wrong Host 403', async () => {
  const body = JSON.stringify({ patch: { mode: 'ECO' } });
  assert.equal((await req('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).status, 403);
  assert.equal((await req('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-AIH-Token': token }, body })).status, 415);
  assert.equal((await req('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIH-Token': token, Origin: 'http://evil.example' }, body })).status, 403);
  assert.equal((await req('/api/agents', { host: 'evil.example' })).status, 403);
});

test('GET prompts and export are token-gated', async () => {
  assert.equal((await req('/api/agents/export')).status, 403);
  assert.equal((await req('/api/agents/export', { headers: { 'X-AIH-Token': token } })).status, 200);
});

test('POST with the token works, is validated and audited; oversized body is rejected', async () => {
  const h = { 'Content-Type': 'application/json', 'X-AIH-Token': token };
  const ok = await req('/api/agents/config', { method: 'POST', headers: h, body: JSON.stringify({ patch: { mode: 'ECO' } }) });
  assert.equal(ok.status, 200, ok.text); assert.equal(JSON.parse(ok.text).result.mode, 'ECO');
  const bad = await req('/api/agents/config', { method: 'POST', headers: h, body: JSON.stringify({ patch: { mode: 'TURBO' } }) });
  assert.equal(bad.status, 400);
  const forbid = await req('/api/agents/config', { method: 'POST', headers: h, body: JSON.stringify({ patch: { advisorAutoApprove: true } }) });
  assert.equal(forbid.status, 400);
  const big = await req('/api/agents/config', { method: 'POST', headers: h, body: JSON.stringify({ patch: { x: 'a'.repeat(70000) } }) }).catch((e) => ({ status: 'closed:' + e.code }));
  assert.ok(big.status === 413 || String(big.status).startsWith('closed'), String(big.status));
  assert.equal((await req('/api/agents/nope', { method: 'POST', headers: h, body: '{}' })).status, 400);
});

test('server listens on 127.0.0.1 only', async () => {
  const r = run('-e', [`const n=require('os').networkInterfaces();const ext=Object.values(n).flat().find(i=>!i.internal&&i.family==='IPv4');if(!ext){console.log('skip');process.exit(0)}require('net').connect(${port},ext.address).on('connect',()=>{console.log('open');process.exit(0)}).on('error',()=>{console.log('refused');process.exit(0)})`], { home });
  assert.ok(['skip', 'refused'].includes(r.out.trim()), r.out);
});

// ---------------------------------------------------------------- Extension 4: token only for navigations, marker, strict decisions
test('GET / without navigation headers has the marker and X-AIH-Pid but NO token; a navigation gets both; partial / wrong headers get no token', async () => {
  for (const headers of [{}, { 'Sec-Fetch-Dest': 'document' }, { 'Sec-Fetch-Mode': 'navigate' }, { 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors' }, { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Mode': 'navigate' }, { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'no-cors' }, { Accept: 'text/html' }]) {
    const r = await req('/', { headers }); assert.equal(r.status, 200);
    assert.ok(r.text.includes(MARKER), JSON.stringify(headers)); assert.ok(!r.text.includes('aih-token') && !tokenFromHtml(r.text), 'no token for ' + JSON.stringify(headers));
    assert.match(String(r.headers['x-aih-pid']), /^\d+$/);
  }
  const nav = await req('/', { headers: NAV_HEADERS }); assert.ok(nav.text.includes(MARKER)); assert.equal(tokenFromHtml(nav.text), token);
  assert.equal((await req('/', { headers: { 'Sec-Fetch-Dest': 'DOCUMENT', 'Sec-Fetch-Mode': 'Navigate' } })).text.includes('aih-token'), true, 'header values are case-insensitive');
});

const house = join(REPO, 'ai-house', 'bin', 'house.mjs');
const askKind = (kind) => { const r = run(house, ['approval', 'request', kind, 'Test ' + kind, '--reason', 'because'], { home }); assert.equal(r.code, 0, r.err + r.out); return /^(A-\S+) PENDING/.exec(r.out)[1]; };
const decide = (id, headers) => req('/api/agents/approval/decide', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIH-Token': token, ...headers }, body: JSON.stringify({ id, decision: 'APPROVED', note: 'ok' }) });
const manual = () => JSON.parse(readFileSync(join(home, '.claude', 'ai-house', 'manual.json'), 'utf8'));

test('EVERY approval kind (gui-only and chat-capable): the decision needs an Origin equal to the dashboard origin AND Sec-Fetch-Site: same-origin', async () => {
  const own = `http://127.0.0.1:${port}`;
  for (const [why, headers] of [['no Origin, no Sec-Fetch', {}], ['Origin but no Sec-Fetch-Site', { Origin: own }], ['Sec-Fetch-Site but no Origin', SAME_ORIGIN_FETCH], ['Origin + cross-site', { Origin: own, ...SAME_ORIGIN_FETCH, 'Sec-Fetch-Site': 'cross-site' }],
    ['Origin + same-site', { Origin: own, ...SAME_ORIGIN_FETCH, 'Sec-Fetch-Site': 'same-site' }], ['Origin + none', { Origin: own, ...SAME_ORIGIN_FETCH, 'Sec-Fetch-Site': 'none' }], ['other port Origin', { Origin: `http://127.0.0.1:${port + 1}`, ...SAME_ORIGIN_FETCH }], ['https Origin', { Origin: `https://127.0.0.1:${port}`, ...SAME_ORIGIN_FETCH }],
    ['Origin null', { Origin: 'null', ...SAME_ORIGIN_FETCH }]]) {
    const id = askKind('production'); const r = await decide(id, headers); assert.equal(r.status, 403, why); assert.equal(manual().approvals.find((a) => a.id === id).status, 'PENDING', why + ': still pending');
  }
  const id = askKind('production'); const ok = await decide(id, { Origin: own, ...SAME_ORIGIN_FETCH, 'User-Agent': 'Mozilla/5.0 (test) Fixture/1.0' });
  assert.equal(ok.status, 200, ok.text); const a = manual().approvals.find((x) => x.id === id);
  assert.equal(a.status, 'APPROVED'); assert.equal(a.decidedVia, 'gui');
  // the request facts are in the audit log (the approval record has no field for them: reported API gap)
  const audit = readFileSync(join(home, '.claude', 'ai-house', 'audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const src = audit.find((e) => e.action === 'approval.decide.source' && e.approval === id);
  assert.ok(src, 'source facts audited'); assert.equal(src.via, 'gui'); assert.equal(src.secFetchSite, 'same-origin'); assert.equal(src.origin, 'present'); assert.match(src.ua, /Fixture\/1\.0/);
});
test('chat-capable kinds need the strict check too (L8) and are recorded as gui', async () => {
  const own = `http://127.0.0.1:${port}`;
  const id = askKind('other'); assert.equal((await decide(id, {})).status, 403, 'no Origin / Sec-Fetch'); assert.equal(manual().approvals.find((a) => a.id === id).status, 'PENDING');
  assert.equal((await decide(id, { Origin: 'http://evil.example', ...SAME_ORIGIN_FETCH })).status, 403);
  assert.equal((await decide(id, { Origin: own, 'Sec-Fetch-Site': 'cross-site' })).status, 403, 'cross-site');
  assert.equal((await decide(id, { Origin: own })).status, 403, 'Origin without Sec-Fetch-Site');
  const r = await decide(id, { Origin: own, ...SAME_ORIGIN_FETCH }); assert.equal(r.status, 200, r.text); assert.equal(manual().approvals.find((a) => a.id === id).decidedVia, 'gui');
});
test('the strict rule does not change other POST routes (config keeps working without Sec-Fetch headers)', async () => {
  const r = await req('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIH-Token': token }, body: JSON.stringify({ patch: { mode: 'BALANCED' } }) }); assert.equal(r.status, 200, r.text);
});
