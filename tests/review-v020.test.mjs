// v0.2.0 review fixes: model-map ownership (collisions / prefix), guard for house CLI, probe isolation, progress hardening,
// pid-file trust, config.json handling (existing user config, clean uninstall), dashboard --help. Temporary HOMEs only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync, chmodSync, existsSync, statSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, tempHome, run, seedClaude, snapshot, readEvents } from './helpers.mjs';
import { probeModel } from '../ai-house/lib/models.mjs';

const INSTALL = join(REPO, 'scripts', 'install.mjs'); const UNINSTALL = join(REPO, 'scripts', 'uninstall.mjs');
const G = join(REPO, 'ai-house', 'hooks', 'guard.mjs'); const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
const J = (f) => JSON.parse(readFileSync(f, 'utf8'));
const USER_AGENT = '---\nname: code-reviewer\ndescription: mine\nmodel: opus\n---\nMy own reviewer.\n';
const stripBackups = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('backups/')));

function fakeClaude(dir, missing, extra = '') {
  mkdirSync(dir, { recursive: true }); const f = join(dir, 'claude');
  writeFileSync(f, `#!/bin/sh
case "$1" in --version) echo "2.1.400 (Claude Code)"; exit 0 ;; esac
model=""; while [ $# -gt 0 ]; do [ "$1" = "--model" ] && model="$2"; shift; done
${extra}
for m in ${missing.join(' ')}; do
  if [ "$m" = "$model" ]; then echo "API Error: 404 model_not_found" >&2; exit 1; fi
done
echo OK
`);
  chmodSync(f, 0o755); return dir;
}
const envFor = (home, missing = [], extra = '') => ({ PATH: fakeClaude(join(home, 'fakebin'), missing, extra) + ':' + process.env.PATH, AIH_SKIP_LAUNCHCTL: '1' });
const aihOf = (home, args, env) => { const r = spawnSync(join(home, '.claude', 'ai-house', 'bin', 'aih'), args, { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, ...env } }); return { code: r.status, out: r.stdout, err: r.stderr }; };

// ---- 1. model map only touches files that are ours ----
test('models set/reset: a user agent with the same name is never changed (prefixed install remaps only aih-<id>)', () => {
  const home = tempHome(); const c = seedClaude(home); const user = join(c, 'agents', 'code-reviewer.md'); writeFileSync(user, USER_AGENT);
  const env = envFor(home, ['opus', 'fable']);
  const r = run(INSTALL, ['--yes', '--prefix', 'aih-', '--detect-models'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  assert.equal(readFileSync(user, 'utf8'), USER_AGENT);
  const mine = join(c, 'agents', 'aih-code-reviewer.md'); assert.match(readFileSync(mine, 'utf8'), /^model: sonnet$/m, 'our prefixed copy is remapped');
  const reset = aihOf(home, ['models', 'reset'], env); assert.equal(reset.code, 0, reset.err);
  assert.match(readFileSync(mine, 'utf8'), /^model: opus$/m); assert.equal(readFileSync(user, 'utf8'), USER_AGENT);
  const set = aihOf(home, ['models', 'set', 'opus=haiku'], env); assert.equal(set.code, 0, set.err);
  assert.match(readFileSync(mine, 'utf8'), /^model: haiku$/m); assert.equal(readFileSync(user, 'utf8'), USER_AGENT);
});
test('models set: skipped name collision without --prefix leaves the user agent alone', () => {
  const home = tempHome(); const c = seedClaude(home); const user = join(c, 'agents', 'code-reviewer.md'); writeFileSync(user, USER_AGENT);
  const env = envFor(home, []);
  const r = run(INSTALL, ['--yes'], { home, env }); assert.equal(r.code, 0, r.err); assert.match(r.out, /collision, skipped/);
  const s = aihOf(home, ['models', 'set', 'opus=sonnet'], env); assert.equal(s.code, 0, s.err);
  assert.equal(readFileSync(user, 'utf8'), USER_AGENT); assert.match(s.out, /code-reviewer: kept opus \(not installed by AI House\)/);
  assert.equal(aihOf(home, ['models', 'reset'], env).code, 0); assert.equal(readFileSync(user, 'utf8'), USER_AGENT);
});

// ---- 2. guard ----
function verdict(command, extra = {}) {
  const input = JSON.stringify({ session_id: 's', cwd: '/tmp/aih-fixture/proj', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...extra });
  const r = run(G, [], { home: tempHome(), input }); return r.out ? JSON.parse(r.out).hookSpecificOutput.permissionDecision : 'silent';
}
test('guard: a subagent cannot run house.mjs / aih models set|reset|detect, mode, dashboard --stop; reads and progress stay allowed; the main session may', () => {
  const sub = { agent_id: 'a1', agent_type: 'x' };
  for (const c of ['aih models set opus=haiku', 'aih models reset', 'aih models detect', 'aih mode MAX', 'node ~/h/ai-house/bin/house.mjs models set fable=opus', 'node "/x/house.mjs" mode ECO', 'cd x && aih mode ECO', '~/.claude/ai-house/bin/aih dashboard --stop', 'aih dashboard --background --stop', "bash -c 'aih models reset'", 'sh -c "aih models set opus=haiku"', "aih 'models' set opus=haiku", "bash -c 'aih dashboard --stop'", '"aih" "mode" MAX'])
    assert.equal(verdict(c, sub), 'deny', c);
  for (const c of ['aih models', 'aih status', 'aih agents', 'aih report cost', 'aih item list', 'aih progress --agent x 1/2 "mode set"', 'node house.mjs progress --agent qa-tester 1/2 models', 'aih dashboard --status'])
    assert.notEqual(verdict(c, sub), 'deny', c);
  assert.equal(verdict('aih models set opus=sonnet'), 'silent', 'the owner session is not restricted');
});

// ---- 3. probe isolation ----
test('probe: runs `claude -p` in an empty temp dir with AI_HOUSE_TELEMETRY=0', () => {
  const home = tempHome(); const out = join(home, 'probe.txt');
  const dir = fakeClaude(join(home, 'fb'), [], `{ pwd; echo "T=$AI_HOUSE_TELEMETRY"; ls -A | wc -l; } > "${out}"`);
  assert.equal(probeModel('opus', { bin: join(dir, 'claude'), timeoutMs: 10000 }), 'available');
  const [cwd, t, n] = readFileSync(out, 'utf8').trim().split('\n'); assert.match(cwd, /aih-probe-/); assert.equal(t, 'T=0'); assert.equal(n.trim(), '0');
  assert.ok(!existsSync(cwd), 'temp dir removed');
});
test('hooks honour AI_HOUSE_TELEMETRY=0 (nothing is logged)', () => {
  const home = tempHome();
  const input = JSON.stringify({ session_id: 's', cwd: '/tmp/p', hook_event_name: 'SessionStart', source: 'startup' });
  run(join(REPO, 'ai-house', 'hooks', 'session-init.mjs'), [], { home, input, env: { AI_HOUSE_TELEMETRY: '0' } });
  run(join(REPO, 'ai-house', 'hooks', 'telemetry.mjs'), ['SessionStart'], { home, input, env: { AI_HOUSE_TELEMETRY: '0' } });
  assert.equal(readEvents(home).length, 0);
});

// ---- 4/5. progress ----
function analyticsRuns(events) {
  const home = tempHome(); const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  for (const f of ['pricing.json', 'org.json']) copyFileSync(join(REPO, 'ai-house', 'defaults', f), join(root, f));
  writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const script = join(home, 'probe.mjs');
  writeFileSync(script, `import * as A from ${JSON.stringify(join(REPO, 'ai-house', 'lib', 'analytics.mjs'))};\nconsole.log(JSON.stringify(A.build({ days: 30 }).runs));`);
  const r = run(script, [], { home, env: { AI_HOUSE_ROOT: root } }); assert.equal(r.code, 0, r.err); return JSON.parse(r.out);
}
const ago = (m) => new Date(Date.now() - m * 60e3).toISOString();
test('progress: control/format characters stripped on write and read; a word equal to the agent name stays in the text', () => {
  const home = tempHome();
  const r = run(HOUSE, ['progress', '--agent', 'qa-tester', '1/2', 'qa-tester‮evil​\u0007 reviews\u001b[31m qa-tester'], { home }); assert.equal(r.code, 0, r.err);
  const e = readEvents(home).find((x) => x.type === 'agent.progress');
  assert.doesNotMatch(e.meta.text, /[\u0000-\u001f​-‏‪-‮]/); assert.match(e.meta.text, /^qa-tester .*reviews.* qa-tester$/);
  const runs = analyticsRuns([
    { v: 1, id: 'a1', type: 'agent.started', ts: ago(5), session_id: 'S1', project: 'd/a', agent_id: 'r1', agent_type: 'qa-tester' },
    { v: 1, id: 'p1', type: 'agent.progress', ts: ago(1), session_id: 'S1', project: 'd/a', agent_type: 'qa-tester', meta: { done: 1, total: 2, text: 'a‮b\u0000c ' + 'y'.repeat(300) } }]);
  assert.doesNotMatch(runs[0].progress.text, /[\u0000-\u001f‮]/); assert.ok(runs[0].progress.text.length <= 100);
  assert.match(run(HOUSE, ['agents'], { home }).out, /untrusted data/);
});
test('progress: with a session id it attaches only to a run of the same session, otherwise it is dropped (a report without a session id keeps the old latest-run fallback)', () => {
  const started = { v: 1, id: 'a1', type: 'agent.started', ts: ago(5), session_id: 'S1', project: 'd/a', agent_id: 'r1', agent_type: 'qa-tester' };
  const ev = (id, session_id, text) => ({ v: 1, id, type: 'agent.progress', ts: ago(1), ...(session_id ? { session_id } : {}), project: 'd/a', agent_type: 'qa-tester', meta: { text } });
  assert.equal(analyticsRuns([started, ev('p1', 'OTHER', 'foreign')])[0].progress ?? null, null, 'a report from another session is dropped');
  assert.equal(analyticsRuns([started, ev('p2', 'S1', 'mine')])[0].progress.text, 'mine');
  assert.equal(analyticsRuns([started, ev('p3', 'OTHER', 'foreign'), ev('p4', 'S1', 'mine')])[0].progress.text, 'mine');
});

// ---- 3b/7. config.json handling ----
test('install --detect-models on an existing user config.json: backed up, patched, NOT claimed in the manifest, uninstall keeps the user file', () => {
  const home = tempHome(); const c = seedClaude(home); mkdirSync(join(c, 'ai-house'), { recursive: true });
  const mine = JSON.stringify({ mode: 'MAX', custom: 1 }, null, 2) + '\n'; writeFileSync(join(c, 'ai-house', 'config.json'), mine);
  const env = envFor(home, ['opus']);
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  const cfg = J(join(c, 'ai-house', 'config.json')); assert.equal(cfg.custom, 1); assert.equal(cfg.availableModels.opus, 'unavailable');
  const man = J(join(c, 'ai-house', 'install-manifest.json')); assert.ok(!man.files.some((f) => f.path === 'ai-house/config.json'), 'not claimed');
  const bk = join(c, 'backups'); const found = spawnSync('find', [bk, '-name', 'config.json'], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  assert.ok(found.some((f) => readFileSync(f, 'utf8') === mine), 'original config is in the backup');
  assert.equal(run(UNINSTALL, [], { home, env }).code, 0); assert.ok(existsSync(join(c, 'ai-house', 'config.json')), 'user config survives uninstall');
});
test('B1: uninstall after --detect-models and models set/reset removes config.json (tool-written keys are not a user edit); byte-identical', () => {
  const home = tempHome(); const c = seedClaude(home); const original = snapshot(c); const env = envFor(home, ['opus']);
  assert.equal(run(INSTALL, ['--yes', '--detect-models'], { home, env }).code, 0);
  assert.equal(aihOf(home, ['models', 'set', 'fable=sonnet'], env).code, 0); assert.equal(aihOf(home, ['models', 'reset'], env).code, 0);
  assert.equal(aihOf(home, ['models', 'detect'], env).code, 0);
  const u = run(UNINSTALL, [], { home, env }); assert.equal(u.code, 0, u.err); assert.doesNotMatch(u.out, /kept: ai-house\/config\.json/);
  assert.deepEqual(stripBackups(snapshot(c)), original);
});

// ---- B2, B3, 6, 9 ----
test('B2: aih dashboard --help prints help (no server); unknown flags are refused', () => {
  const home = tempHome(); seedClaude(home); const env = envFor(home);
  assert.equal(run(INSTALL, ['--yes'], { home, env }).code, 0);
  const h = aihOf(home, ['dashboard', '--help'], env); assert.equal(h.code, 0, h.err); assert.match(h.out, /--no-open/); assert.ok(!existsSync(join(home, '.claude', 'ai-house', 'state', 'dashboard.pid.json')));
  const bad = aihOf(home, ['dashboard', '--bogus'], env); assert.equal(bad.code, 2); assert.match(bad.err, /Unknown option/);
  assert.equal(aihOf(home, ['dashboard', '--port', 'abc'], env).code, 2);
});
test('B3: models / reset warn when a tier is unavailable and not mapped away', () => {
  const home = tempHome(); seedClaude(home); const env = envFor(home, ['opus']);
  assert.equal(run(INSTALL, ['--yes', '--detect-models'], { home, env }).code, 0);
  const r = aihOf(home, ['models', 'reset'], env); assert.equal(r.code, 0, r.err); assert.match(r.out, /opus is unavailable.*aih models set opus=sonnet/);
  assert.match(aihOf(home, ['models'], env).out, /opus is unavailable.*aih models set opus=sonnet/);
  assert.doesNotMatch(aihOf(home, ['models', 'set', 'opus=sonnet'], env).out, /WARNING/);
});
test('install --detect-models summary says it applies to new sessions', () => {
  const home = tempHome(); seedClaude(home); const r = run(INSTALL, ['--yes', '--detect-models'], { home, env: envFor(home) }); assert.match(r.out, /applies to NEW Claude Code sessions/);
});
test('dashboard --stop does not kill a process whose pid file is forged (bad url / wrong X-AIH-Pid)', async () => {
  const home = tempHome(); seedClaude(home); const env = envFor(home); assert.equal(run(INSTALL, ['--yes'], { home, env }).code, 0);
  const { spawn } = await import('node:child_process'); const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  try {
    const state = join(home, '.claude', 'ai-house', 'state'); mkdirSync(state, { recursive: true });
    writeFileSync(join(state, 'dashboard.pid.json'), JSON.stringify({ pid: child.pid, url: 'http://evil.example/', port: 1 }));
    const r = aihOf(home, ['dashboard', '--stop'], env); assert.equal(r.code, 0, r.err); assert.match(r.out, /not running/);
    assert.doesNotThrow(() => process.kill(child.pid, 0), 'victim still alive');
  } finally { child.kill('SIGKILL'); }
});
test('background dashboard: log file is private (0600) and rotated above ~1 MB', async () => {
  const home = tempHome(); seedClaude(home); const env = envFor(home); assert.equal(run(INSTALL, ['--yes'], { home, env }).code, 0);
  const state = join(home, '.claude', 'ai-house', 'state'); mkdirSync(state, { recursive: true });
  const log = join(state, 'dashboard.log'); writeFileSync(log, 'x'.repeat(1100 * 1024), { mode: 0o644 });
  try {
    const s = aihOf(home, ['dashboard', '--port', '0', '--no-open'], env); assert.equal(s.code, 0, s.err + s.out);
    assert.ok(existsSync(log + '.1'), 'rotated'); assert.equal(statSync(log).mode & 0o777, 0o600); assert.ok(statSync(log).size < 1024 * 1024);
  } finally { aihOf(home, ['dashboard', '--stop'], env); }
});
