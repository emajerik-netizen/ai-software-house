import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, run, fixture } from './helpers.mjs';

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
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), fixture('events.jsonl.txt'));
  for (const f of ['pricing.json', 'org.json']) copyFileSync(join(REPO, 'ai-house', 'defaults', f), join(root, f));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ language: 'en' }));
  child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--port', '0', '--no-open'], { env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise((resolve, reject) => {
    let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 10000);
    child.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
    child.stderr.on('data', (c) => { buf += c; });
  });
  const home1 = await req('/'); token = /name="aih-token" content="([0-9a-f]{48})"/.exec(home1.text)?.[1];
});
after(() => child && child.kill());

test('GET / serves the shell with a token, security headers and no Prehľad dependency', async () => {
  const r = await req('/');
  assert.equal(r.status, 200); assert.ok(token);
  assert.match(r.headers['content-security-policy'], /default-src 'self'; script-src 'self'/);
  assert.equal(r.headers['x-frame-options'], 'DENY'); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(r.text, /prefers-color-scheme|base\.css/);
  for (const f of ['/base.css', '/agenti.css', '/agenti.js', '/shell.js', '/i18n.js', '/i18n/sk.json']) assert.equal((await req(f)).status, 200, f);
  const base = (await req('/base.css')).text;
  for (const v of ['--muted', '--amber', '--cyan', '--line-2', '--green', '--slate', '--rose', '--faint', '--violet', '--line', '--glass', '--glass-2', '--display', '--sink', '--ink', '--sans', '--grad', '--bg']) assert.ok(base.includes(v + ':'), v);
  assert.ok(base.includes('prefers-color-scheme: dark') && base.includes('[data-theme="dark"]'));
});

test('GET /api/agents returns available:true with the seeded events', async () => {
  const r = await req('/api/agents'); const j = JSON.parse(r.text);
  assert.equal(r.status, 200); assert.equal(j.available, true);
  assert.equal(j.overview.activeSessions >= 0, true); assert.ok(j.usage.byFamily.some((x) => x.key === 'Sonnet'));
  assert.equal(j.telemetry.status, 'OK');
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
