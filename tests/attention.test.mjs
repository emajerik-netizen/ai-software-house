// "Waiting for you": failed tasks that were retried successfully, are older than 7 days or were acknowledged are not listed;
// the `ack` action is token-protected, validated, stored in manual.json and audited; the Time saved tile data carries the MANUAL / ESTIMATED counts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, baseEnv, NAV_HEADERS, tokenFromHtml } from './helpers.mjs';
import { attention } from '../ai-house/lib/analytics.mjs';

let child, port, token, home, root;
const req = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, text: d }));
  });
  r.on('error', reject); if (body) r.write(body); r.end();
});
const MIN = 60e3, now = Date.now();
const ts = (agoMin) => new Date(now - agoMin * MIN).toISOString();
let n = 0;
const ev = (type, agoMin, o = {}) => JSON.stringify({ v: 1, id: 'e' + (++n), type, ts: ts(agoMin), session_id: 'S1', project: 'd/app', ...o });
const assigned = (tid, agoMin, agent, description, session = 'S1') => ev('task.assigned', agoMin, { task_id: tid, tool_use_id: tid, session_id: session, meta: { subagent: agent, description } });
const failed = (tid, agoMin) => ev('task.failed', agoMin, { task_id: tid, tool_use_id: tid });
const done = (tid, agoMin, agent) => ev('agent.completed', agoMin, { agent_id: 'run-' + tid, agent_type: agent, status: 'COMPLETED', duration_ms: 1000, task_id: tid, tool_use_id: tid });

before(async () => {
  home = tempHome(); root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  const lines = [
    assigned('f-alpha', 50, 'qa-tester', 'Fix alpha'), failed('f-alpha', 49),                                   // still needs a look
    assigned('f-beta', 60, 'backend-developer', 'Fix beta'), failed('f-beta', 59),                              // same description succeeded later -> hidden
    assigned('r-beta', 40, 'backend-developer', 'Fix beta', 'S2'), done('r-beta', 38, 'backend-developer'),
    assigned('f-gamma', 90, 'security-reviewer', 'Review gamma'), failed('f-gamma', 89),                        // same agent + session succeeded 10 min later -> hidden
    assigned('r-gamma', 80, 'security-reviewer', 'Review gamma again'), done('r-gamma', 78, 'security-reviewer'),
    assigned('f-delta', 200, 'git-manager', 'Push delta'), failed('f-delta', 199),                              // the same agent succeeded 45 min later -> still listed
    assigned('r-delta', 150, 'git-manager', 'Push something else'), done('r-delta', 148, 'git-manager'),
    assigned('f-old', 9 * 24 * 60, 'qa-tester', 'Old failure'), failed('f-old', 9 * 24 * 60 - 1),               // older than 7 days -> hidden
  ];
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), lines.join('\n') + '\n');
  for (const f of ['pricing.json', 'org.json']) copyFileSync(join(REPO, 'ai-house', 'defaults', f), join(root, f));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ language: 'en' }));
  child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--port', '0', '--no-open'], { env: baseEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise((resolve, reject) => {
    let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 10000);
    child.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
    child.stderr.on('data', (c) => { buf += c; });
  });
  token = tokenFromHtml((await req('/', { headers: NAV_HEADERS })).text); // the token is only injected for a browser navigation
});
after(() => child && child.kill());

const listed = async () => JSON.parse((await req('/api/agents?fresh')).text).attention;

test('attention(): superseded, older than 7 days and acknowledged failures are not listed', () => {
  const t = (id, status, agoMin, o = {}) => ({ task_id: id, status, created: ts(agoMin), finished: ts(agoMin - 1), session_id: 'S', agent: 'a', description: id, ...o });
  const m = { tasks: [
    t('f1', 'FAILED', 100, { description: 'same' }), t('d1', 'DONE', 50, { description: 'same', agent: 'a', session_id: 'X' }),           // same description + same agent type later -> hidden
    t('f9', 'FAILED', 100, { description: 'same9', agent: 'a9', session_id: 'S9x' }), t('d9', 'DONE', 50, { description: 'same9', agent: 'other', session_id: 'S9x' }), // same description but ANOTHER agent type -> listed
    t('f2', 'FAILED', 100, { agent: 'a2', session_id: 'S2' }), t('d2', 'DONE', 71, { description: 'other', agent: 'a2', session_id: 'S2' }),   // same agent + session, 29 min later -> hidden
    t('f3', 'FAILED', 100, { agent: 'a3', session_id: 'S3' }), t('d3', 'DONE', 60, { description: 'other2', agent: 'a3', session_id: 'S3' }), // 40 min later -> listed
    t('f4', 'FAILED', 100, { agent: 'z', session_id: 'S9' }), t('d4', 'DONE', 90, { description: 'other3', agent: 'z', session_id: 'S8' }),    // other session -> listed
    t('f5', 'FAILED', 100, { description: 'same5', agent: 'a5', session_id: 'S5' }), t('d5', 'DONE', 120, { description: 'same5', agent: 'b5', session_id: 'S6' }), // the success was EARLIER -> listed
    t('f6', 'FAILED', 8 * 24 * 60), t('f7', 'FAILED', 10), t('f8', 'FAILED', 5 * 24 * 60),
  ], manual: { acks: { f7: { at: ts(1) } } } };
  const a = attention(m, now);
  assert.deepEqual(a.failed.map((x) => x.task_id).sort(), ['f3', 'f4', 'f5', 'f8', 'f9']); assert.equal(a.hiddenFailed, 4);
});

test('the API lists only the failed task that still needs a look (dashboard data)', async () => {
  const a = await listed();
  assert.deepEqual(a.failed.map((x) => x.task_id).sort(), ['f-alpha', 'f-delta']); assert.equal(a.hiddenFailed, 3);
});

test('ack: needs the token, validates input, is stored in manual.json and audited; acknowledged tasks leave the list', async () => {
  const body = JSON.stringify({ ids: ['f-alpha'] });
  assert.equal((await req('/api/agents/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).status, 403);
  const h = { 'Content-Type': 'application/json', 'X-AIH-Token': token };
  assert.notEqual((await req('/api/agents/ack', { method: 'POST', headers: h, body: JSON.stringify({ ids: [] }) })).status, 200, 'an empty list is refused');
  const ok = await req('/api/agents/ack', { method: 'POST', headers: h, body }); assert.equal(ok.status, 200, ok.text);
  assert.deepEqual((await listed()).failed.map((x) => x.task_id), ['f-delta']);
  assert.ok(JSON.parse(readFileSync(join(root, 'manual.json'), 'utf8')).acks['f-alpha'].at);
  assert.match(readFileSync(join(root, 'audit.jsonl'), 'utf8'), /"task\.ack"[^\n]*f-alpha/);
  // the failed task stays visible in the Tasks view data
  assert.ok(JSON.parse((await req('/api/agents?fresh')).text).tasks.some((x) => x.task_id === 'f-alpha' && x.status === 'FAILED'));
});

test('ack: ids must match /^[\\w:-]{1,120}$/ (no __proto__, spaces, paths), at most 50 per call (sliced first), 1000 kept overall, every call audited', async () => {
  const h = { 'Content-Type': 'application/json', 'X-AIH-Token': token };
  const post = (ids) => req('/api/agents/ack', { method: 'POST', headers: h, body: JSON.stringify({ ids }) });
  for (const bad of [['__proto__'], ['a b'], ['../x'], ['x'.repeat(121)], [''], [5], [null], 'not-a-list-but-a-string; rm', [{ id: 'x' }]]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad).slice(0, 40));
  assert.equal(Object.getPrototypeOf(JSON.parse(readFileSync(join(root, 'manual.json'), 'utf8')).acks), Object.prototype, 'prototype untouched');
  const ids = Array.from({ length: 60 }, (_, i) => 'lim:' + String(i).padStart(3, '0'));
  assert.equal((await post(ids)).status, 200);
  let acks = JSON.parse(readFileSync(join(root, 'manual.json'), 'utf8')).acks;
  assert.ok(acks['lim:049'] && !acks['lim:050'], 'only the first 50 ids of a call are taken');
  for (let c = 0; c < 21; c++) assert.equal((await post(Array.from({ length: 50 }, (_, i) => `bulk:${c}:${i}`))).status, 200);
  acks = JSON.parse(readFileSync(join(root, 'manual.json'), 'utf8')).acks;
  assert.equal(Object.keys(acks).length, 1000, 'the oldest acks are dropped above 1000');
  const audit = readFileSync(join(root, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.action === 'task.ack');
  assert.ok(audit.length >= 22 && audit.every((e) => e.by === 'owner' && Array.isArray(e.tasks) && e.tasks.length <= 50), 'audited, bounded');
});

test('the Time saved data carries the MANUAL / ESTIMATED baseline counts and the page says it is an estimate', async () => {
  const d = JSON.parse((await req('/api/agents?fresh')).text);
  assert.equal(typeof d.timeSavings.totals.manualBaselines, 'number'); assert.equal(typeof d.timeSavings.totals.estimatedBaselines, 'number');
  const js = (await req('/agenti.js')).text; const sk = JSON.parse((await req('/i18n/sk.json')).text);
  for (const k of ["estimate - based on the CEO's own baseline estimates; edit baselines in Time savings", 'Acknowledge', 'Waiting for you', 'Advanced']) { assert.ok(js.includes(k), k); assert.ok(sk[k], 'sk: ' + k); }
});
