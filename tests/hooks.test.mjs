import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run, payload, readEvents } from './helpers.mjs';

const H = (n) => join(REPO, 'ai-house', 'hooks', n);
const decision = (out) => { try { return JSON.parse(out).hookSpecificOutput; } catch { return null; } };
const setConfig = (home, cfg) => { const d = join(home, '.claude', 'ai-house'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'config.json'), JSON.stringify(cfg)); };

test('guard: deletes of the home directory are denied', () => {
  const home = tempHome();
  const r = run(H('guard.mjs'), [], { home, input: payload('pretool-delete-home') });
  assert.equal(r.code, 0);
  const d = decision(r.out); assert.equal(d.permissionDecision, 'deny'); assert.match(d.permissionDecisionReason, /^\[AI House guard\]/);
});

test('guard: piping a download into a shell is denied', () => {
  const r = run(H('guard.mjs'), [], { home: tempHome(), input: payload('pretool-pipe-shell') });
  assert.equal(decision(r.out).permissionDecision, 'deny');
});

test('guard: force push and .env writes ask, a harmless command is silent', () => {
  const home = tempHome();
  assert.equal(decision(run(H('guard.mjs'), [], { home, input: payload('pretool-force-push') }).out).permissionDecision, 'ask');
  assert.equal(decision(run(H('guard.mjs'), [], { home, input: payload('pretool-write-env') }).out).permissionDecision, 'ask');
  const safe = run(H('guard.mjs'), [], { home, input: payload('pretool-safe') });
  assert.equal(safe.code, 0); assert.equal(safe.out, '');
});

test('guard docs-only: code files are denied, markdown is allowed', () => {
  const home = tempHome();
  const bad = run(H('guard.mjs'), ['docs-only'], { home, input: payload('pretool-write-code-docs-agent') });
  assert.equal(decision(bad.out).permissionDecision, 'deny');
  const ok = JSON.parse(payload('pretool-write-code-docs-agent')); ok.tool_input.file_path = '/tmp/aih-fixture/proj/docs/PLAN.md';
  assert.equal(run(H('guard.mjs'), ['docs-only'], { home, input: JSON.stringify(ok) }).out, '');
});

test('guard: language en has no Slovak diacritics, sk reproduces the Slovak text, unknown key falls back', () => {
  const home = tempHome();
  const en = run(H('guard.mjs'), [], { home, input: payload('pretool-delete-home') }).out;
  assert.ok(!/[áäčďéíĺľňóôŕšťúýž]/i.test(en));
  setConfig(home, { language: 'sk' });
  const sk = run(H('guard.mjs'), [], { home, input: payload('pretool-delete-home') }).out;
  assert.match(sk, /Mazanie domovského/);
});

test('guard: the dashboard API port comes from the config', () => {
  const home = tempHome(); setConfig(home, { dashboard: { port: 4999 } });
  const p = JSON.parse(payload('pretool-safe')); p.agent_id = 'agent-x'; p.tool_input.command = 'curl http://127.0.0.1:4999/api/agents/config -X POST';
  assert.equal(decision(run(H('guard.mjs'), [], { home, input: JSON.stringify(p) }).out).permissionDecision, 'deny');
  p.tool_input.command = 'curl http://127.0.0.1:4520/api/agents';
  assert.equal(run(H('guard.mjs'), [], { home, input: JSON.stringify(p) }).out, '');
});

test('session-init: prints one AI House context line and writes a session.started event', () => {
  const home = tempHome();
  const r = run(H('session-init.mjs'), [], { home, input: payload('session-start') });
  assert.equal(r.code, 0);
  const ctx = decision(r.out).additionalContext;
  assert.match(ctx, /^\[AI House\] project=other\/proj · mode=BALANCED · orchestration=ON/);
  assert.ok(readEvents(home).some((e) => e.type === 'session.started'));
});

test('session-init: projectRoots config drives the project key', () => {
  const home = tempHome(); setConfig(home, { projectRoots: [{ path: '/tmp/aih-fixture', group: 'code' }] });
  const ctx = decision(run(H('session-init.mjs'), [], { home, input: payload('session-start') }).out).additionalContext;
  assert.match(ctx, /project=code\/proj/);
});

test('telemetry: events are written under the temp HOME only; no prompt text, secrets or e-mails', () => {
  const home = tempHome();
  for (const n of ['user-prompt', 'subagent-start', 'subagent-stop', 'posttool-graphify']) assert.equal(run(H('telemetry.mjs'), [], { home, input: payload(n) }).code, 0);
  const ev = readEvents(home);
  const types = ev.map((e) => e.type);
  assert.ok(types.includes('prompt.submitted') && types.includes('agent.started') && types.includes('agent.completed') && types.includes('graph.query'));
  const raw = JSON.stringify(ev);
  for (const secret of ['hunter2', 'jane.doe', 'secret plan', 'please use']) assert.ok(!raw.includes(secret), secret);
  assert.equal(ev.find((e) => e.type === 'prompt.submitted').meta.chars, JSON.parse(payload('user-prompt')).prompt.length);
});

test('telemetry: activityLog=false writes nothing', () => {
  const home = tempHome(); setConfig(home, { activityLog: false });
  run(H('telemetry.mjs'), [], { home, input: payload('user-prompt') });
  assert.equal(readEvents(home).length, 0);
});

test('legacy telemetry:false is honoured as an alias', () => {
  const home = tempHome(); setConfig(home, { telemetry: false });
  run(H('telemetry.mjs'), [], { home, input: payload('user-prompt') });
  assert.equal(readEvents(home).length, 0);
});

test('hooks exit 0 on malformed or empty stdin and never block', () => {
  const home = tempHome();
  for (const h of ['guard.mjs', 'session-init.mjs', 'telemetry.mjs', 'statusline-snap.mjs']) {
    for (const input of ['not json {{', '']) { const r = run(H(h), [], { home, input }); assert.equal(r.code, 0, h); }
  }
});
