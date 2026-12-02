// Independent QA (Extension 4, task C3): end-to-end integration of slice P1c through the REAL CLI (house.mjs spawned in a temp HOME / AI_HOUSE_ROOT)
// with the fake Gradle fixture (tests/fixtures/factory-exec). The store is also opened in-process (same temp root) ONLY for what the Control Center does
// (plan approval -> lock, release / acceptance approvals) and to read the records back. Nothing here touches the real ~/.claude.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, rmSync, chmodSync, mkdtempSync, readdirSync, appendFileSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { REPO, IS_WIN, baseEnv, tempHome } from './helpers.mjs';

const HOME = tempHome('aih-facint-'); const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const X = await import('../ai-house/lib/exec-runner.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
const FIX = join(REPO, 'tests', 'fixtures', 'factory-exec');
// fake toolchain (java, sdkmanager, adb, gradle, dotnet) must live OUTSIDE the temp dir: the env probe skips PATH entries under temp folders by design
const FAKEBIN = join(REPO, 'tests', 'fixtures', 'factory', '.fakebin-' + process.pid);
after(() => { rmSync(HOME, { recursive: true, force: true }); rmSync(FAKEBIN, { recursive: true, force: true }); });

const NODEDIR = dirname(process.execPath);
const PATH_TOOLS = [FAKEBIN, NODEDIR, '/usr/bin', '/bin'].join(':');
function makeFakeBin() {
  mkdirSync(FAKEBIN, { recursive: true });
  for (const [name, text] of [['java', 'openjdk version "17.0.9"'], ['sdkmanager', '12.0'], ['adb', 'Android Debug Bridge version 1.0.41'], ['gradle', 'Gradle 8.7']]) {
    writeFileSync(join(FAKEBIN, name), `#!/bin/sh\necho '${text}' >&2\necho '${text}'\n`); chmodSync(join(FAKEBIN, name), 0o755);
  }
  // fake dotnet: `build` / `publish` write the artifacts the Windows profile expects
  writeFileSync(join(FAKEBIN, 'dotnet'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 8.0.100; exit 0; fi\nmkdir -p bin/Release/net8/publish\necho EXE > bin/Release/net8/app.exe\necho EXE > bin/Release/net8/publish/app.exe\necho "fake dotnet $@"\n`); chmodSync(join(FAKEBIN, 'dotnet'), 0o755);
}
if (!IS_WIN) makeFakeBin();
const SKIP = IS_WIN ? 'POSIX fake toolchain (Windows host is NOT RUN in this slice)' : false;

const cli = (args, { env = {}, cwd } = {}) => {
  const r = spawnSync(process.execPath, [HOUSE, ...args], { encoding: 'utf8', timeout: 90000, cwd, env: { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH, ...env } });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};
const cliAsync = (args, { env = {} } = {}) => new Promise((res) => {
  const c = spawn(process.execPath, [HOUSE, ...args], { env: { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH, ...env } }); let out = ''; let err = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('close', (code) => res({ code, out, err }));
});
const TOOLS = { PATH: PATH_TOOLS };
const CMDS = { build: ['./gradlew', ':app:assembleDebug'], 'unit-tests': ['./gradlew', ':app:testDebugUnitTest', '--rerun'], package: ['./gradlew', ':app:assembleRelease'] };
const WINCMDS = { build: ['dotnet', 'build', '-c', 'Release'], package: ['dotnet', 'publish', '-c', 'Release'] };

let n = 0;
function lock(id, commands) {
  S.setCommandsProposed(id, Object.fromEntries(Object.entries(commands).map(([g, a]) => [g, { argv: a, standard: true }])));
  const pr = S.requireProduct(id);
  const a = M.approvalRequest({ kind: 'plan', title: 'plan', reason: 'r', subject: { productId: id, commandsHash: S.hashCommands(pr.commandsProposed), planHash: S.hashPlan(pr) } });
  M.approvalDecide(a.id, 'APPROVED', '', 'owner', { via: 'gui' });
  const r = cli(['product', 'lock', id, '--approval', a.id]); assert.equal(r.code, 0, r.out + r.err);
}
// a product created and (optionally) locked through the CLI; root under the temp HOME
function mk({ target = 'android', level = 'L2', ui = false, doLock = true, commands = CMDS } = {}) {
  const root = join(HOME, 'work', 'p' + ++n); mkdirSync(join(root, 'app'), { recursive: true });
  for (const f of ['fake-gradle.mjs', 'gradlew', 'gradlew.bat']) copyFileSync(join(FIX, f), join(root, f));
  chmodSync(join(root, 'gradlew'), 0o755);
  writeFileSync(join(root, 'app', 'build.gradle'), 'plugins {}\n'); writeFileSync(join(root, 'settings.gradle'), 'include ":app"\n'); writeFileSync(join(root, 'App.kt'), 'class App\n');
  mkdirSync(join(root, 'docs'), { recursive: true }); for (const d of ['REQ', 'ARCH', 'DOCS']) writeFileSync(join(root, 'docs', d + '.md'), '# ' + d + '\n');
  const r = cli(['product', 'init', '--name', 'Int ' + n, '--root', root, '--targets', target, '--level', level, ...(ui ? ['--ui'] : [])]); assert.equal(r.code, 0, r.out + r.err);
  const id = /^PRODUCT (\S+)/m.exec(r.out)[1];
  if (doLock && level !== 'L1' && level !== 'L0') lock(id, commands);
  return { id, root };
}
const mode = (p, m) => writeFileSync(join(p.root, 'fake-mode.txt'), m);
const rd = (p, env = {}) => { const r = cli(['readiness', '--product', p.id, '--json'], { env }); return { code: r.code, j: JSON.parse(r.out), raw: r.out, err: r.err }; };
const gate = (j, g) => j.gates.find((x) => x.gate === g);
const runGate = (p, g, extra = [], env = TOOLS) => cli(['exec', 'run', '--product', p.id, '--gate', g, ...extra], { env });
const gateRecs = (p, g) => S.readRecords(p.id, { type: 'gate' }).records.filter((r) => !g || r.gate === g);
function attest(rec) { // test seam: the hook's `factory.attested` event for this run (the real hook is not under test here)
  const d = join(AIH, 'events'); mkdirSync(d, { recursive: true }); const ts = new Date().toISOString();
  appendFileSync(join(d, ts.slice(0, 7) + '.jsonl'), JSON.stringify({ type: 'factory.attested', ts, recId: rec.recId, nonceHash: S.nonceHash(rec.nonce), agent_type: rec.agent, agent_id: 'ag-' + rec.agent, tool_use_id: 'toolu_' + rec.recId, shadowed: false }) + '\n');
}
const recordOf = (out) => { const m = /^RECORD (\S+) ([0-9a-f]{32})$/m.exec(out); assert.ok(m, 'no RECORD line in: ' + out); return { recId: m[1], nonce: m[2] }; };
// the complete happy path for an L2 Android product; opts.skip = gates not to do; returns the rev
function green(p, { ui = false, skip = [] } = {}) {
  const steps = {
    env: () => assert.equal(cli(['env', '--product', p.id], { env: TOOLS }).code, 0),
    requirements: () => assert.equal(cli(['gate', 'set', 'requirements', 'PASS', '--product', p.id, '--type', 'declared', '--ref', 'docs/REQ.md', '--claimed-by', 'business-analyst']).code, 0),
    architecture: () => assert.equal(cli(['gate', 'set', 'architecture', 'PASS', '--product', p.id, '--type', 'declared', '--ref', 'docs/ARCH.md', '--claimed-by', 'solution-architect']).code, 0),
    docs: () => assert.equal(cli(['gate', 'set', 'docs', 'PASS', '--product', p.id, '--type', 'declared', '--ref', 'docs/DOCS.md', '--claimed-by', 'tech-writer']).code, 0),
    build: () => { const r = runGate(p, 'build'); assert.equal(r.code, 0, r.out + r.err); },
    'unit-tests': () => { const r = runGate(p, 'unit-tests'); assert.equal(r.code, 0, r.out + r.err); },
    package: () => { const r = runGate(p, 'package'); assert.equal(r.code, 0, r.out + r.err); },
    checksums: () => { const r = cli(['exec', 'checksums', '--product', p.id], { env: TOOLS }); assert.equal(r.code, 0, r.out + r.err); },
    review: () => { const r = cli(['gate', 'set', 'code-review', 'PASS', '--product', p.id, '--type', 'agent-review', '--note', 'reviewed the change, no blockers', '--claimed-by', 'code-reviewer']); assert.equal(r.code, 0, r.out + r.err); attest({ ...recordOf(r.out), agent: 'code-reviewer' }); },
  };
  mode(p, 'ok');
  for (const [k, f] of Object.entries(steps)) if (!skip.includes(k)) f();
  // Extension 5: a UI product at L2 also needs the mandatory `accessibility` gate, derived from an a11y.run record (fixture: all required checks passed)
  if (ui || S.getProduct(p.id).ui) S.appendRecord(p.id, { type: 'a11y.run', writer: 'cli', checks: ['contrast-pairs', 'img-alt', 'input-labels', 'focus-visible', 'keyboard-reach', 'touch-targets', 'reduced-motion'].map((id) => ({ id, category: 'a11y', status: 'pass' })) });
  return rd(p).j.rev;
}
const approve = (kind, p, subject) => { const a = M.approvalRequest({ kind, title: kind, reason: 'qa', subject: { productId: p.id, ...subject } }); M.approvalDecide(a.id, 'APPROVED', '', 'owner', { via: 'gui' }); return a; };

// =================================================================== AC-03
test('AC-03: a machine without the Android SDK -> environment BLOCKED with install hints; nothing is installed', { skip: SKIP }, () => {
  const p = mk(); const empty = join(HOME, 'emptybin'); mkdirSync(empty, { recursive: true });
  const before = readdirSync(HOME).sort().join(); const r = cli(['env', '--product', p.id], { env: { PATH: empty, ANDROID_HOME: '', ANDROID_SDK_ROOT: '' } });
  assert.equal(r.code, 1, r.out + r.err); assert.match(r.out, /MISSING +sdkmanager/); assert.match(r.out, /TO VERIFY/); assert.match(r.out, /BLOCKED/);
  assert.match(r.out, /brew install|sdkmanager/); // an install SUGGESTION as text only
  assert.deepEqual(readdirSync(empty), [], 'nothing was installed into PATH'); assert.equal(readdirSync(HOME).sort().join(), before, 'no new top-level dirs in HOME');
  const env = JSON.parse(readFileSync(join(S.productDir(p.id), 'environment.json'), 'utf8')); assert.equal(env.ok, false); assert.ok(env.missing.some((m) => m.id === 'sdkmanager'));
  const g = gateRecs(p, 'environment').pop(); assert.deepEqual([g.verdict, g.evidenceType, g.writer], ['BLOCKED', 'env-probe', 'env-probe']);
  const j = rd(p, { PATH: empty }).j; assert.equal(gate(j, 'environment').status, 'BLOCKED'); assert.equal(j.deliveryReady, false); assert.equal(j.codeVerified, false);
});

// =================================================================== AC-04
test('AC-04: Windows profile on macOS/Linux -> cross-build evidence, never local-run; `run` is not a gate; visual-qa not satisfied', { skip: SKIP || (process.platform === 'win32') }, () => {
  const p = mk({ target: 'windows', commands: WINCMDS }); const root = p.root; void root;
  let r = runGate(p, 'build'); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /EVIDENCE cross-build/);
  r = runGate(p, 'package'); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /EVIDENCE cross-build/);
  for (const rec of gateRecs(p)) assert.notEqual(rec.evidenceType, 'local-run', rec.gate);
  r = runGate(p, 'run'); assert.equal(r.code, 1); assert.match(r.err, /unknown gate/i);
  assert.equal(cli(['gate', 'set', 'build', 'PASS', '--product', p.id, '--type', 'local-run']).code, 1, 'local-run cannot be asserted by hand');
  const j = rd(p, TOOLS).j; assert.ok(!j.gates.some((g) => g.evidenceType === 'local-run')); assert.notEqual(gate(j, 'visual-qa')?.status, 'PASS');
});

// =================================================================== AC-05
test('AC-05: a PASS record carries argv, exit, log, artifact sha, time; `gate set build PASS` is refused for every non-exec type; a forged bare PASS is not accepted', { skip: SKIP }, () => {
  const p = mk(); mode(p, 'ok'); const r = runGate(p, 'build', ['--claimed-by', 'android-developer']); assert.equal(r.code, 0, r.out + r.err);
  const rec = gateRecs(p, 'build').pop();
  assert.equal(rec.verdict, 'PASS'); assert.deepEqual(rec.argv, CMDS.build); assert.equal(rec.exitCode, 0); assert.ok(rec.logRef && rec.logRef.path && rec.logRef.sha256); assert.match(rec.artifacts[0].sha256, /^[a-f0-9]{64}$/);
  assert.ok(rec.ts && rec.durationMs >= 0); assert.equal(rec.evidenceType, 'local-build'); assert.equal(rec.writer, 'exec-runner'); assert.ok(existsSync(join(S.productDir(p.id), rec.logRef.path)));
  for (const type of ['local-build', 'cross-build', 'agent-review', 'declared', 'simulation', 'manual-owner', 'adhoc', 'env-probe', 'ci', '']) {
    const g = cli(['gate', 'set', 'build', 'PASS', '--product', p.id, ...(type ? ['--type', type] : []), '--ref', 'docs/REQ.md']);
    if (type === 'simulation') { assert.ok([0, 1].includes(g.code)); continue; } // may be stored, but counts nothing (AC-09 test)
    assert.equal(g.code, 1, 'type=' + type + ' must be refused: ' + g.out + g.err);
  }
  // forged "PASS" without argv/exit/log: refused by the store or ignored by readiness
  const rev = rd(p).j.rev; let forged = true;
  try { S.appendRecord(p.id, { type: 'gate', gate: 'unit-tests', verdict: 'PASS', evidenceType: 'local-build', writer: 'exec-runner', revStart: rev, revEnd: rev }); } catch { forged = false; }
  const j = rd(p).j; assert.notEqual(gate(j, 'unit-tests').status, 'PASS', 'forged bare PASS (stored=' + forged + ')'); assert.equal(gate(j, 'build').status, 'PASS');
});

// =================================================================== AC-06 + AC-07 + AC-15
test('AC-06: all mandatory PASS except one FAIL -> readiness exit 1 naming the blocker, even with score >= 90', { skip: SKIP }, () => {
  const p = mk(); green(p, { skip: ['docs'] });
  assert.equal(cli(['gate', 'set', 'docs', 'FAIL', '--product', p.id, '--type', 'declared', '--ref', 'docs/DOCS.md', '--reason', 'docs missing sections']).code, 0);
  const rev = rd(p).j.rev; approve('release', p, { rev });
  const r = rd(p); assert.equal(r.code, 1); assert.equal(r.j.deliveryReady, false); assert.ok(r.j.score >= 90, 'score ' + r.j.score); assert.equal(gate(r.j, 'docs').status, 'FAIL');
  assert.ok(r.j.blockers.length >= 1 && JSON.stringify(r.j.blockers).includes('docs'), JSON.stringify(r.j.blockers));
  const t = cli(['readiness', '--product', p.id]); assert.equal(t.code, 1); assert.match(t.out, /NO +ready for handover/); assert.match(t.out, /docs +FAIL/);
});
test('AC-07 + AC-15 + all green: readiness twice is identical (except generatedAt); unsigned package + checksums, signing BLOCKED, never a key in the repo', { skip: SKIP }, () => {
  const p = mk(); const rev = green(p); approve('release', p, { rev });
  const a = cli(['readiness', '--product', p.id, '--json']); const fa = JSON.parse(readFileSync(join(S.productDir(p.id), 'readiness.json'), 'utf8'));
  const b = cli(['readiness', '--product', p.id, '--json']); const fb = JSON.parse(readFileSync(join(S.productDir(p.id), 'readiness.json'), 'utf8'));
  assert.equal(a.code, 0, a.out + a.err); assert.equal(a.out, b.out); delete fa.generatedAt; delete fb.generatedAt; assert.deepEqual(fa, fb);
  const j = JSON.parse(a.out); assert.equal(j.codeVerified, true); assert.equal(j.deliveryReady, true); assert.equal(j.score, 100); assert.deepEqual(j.blockers, []);
  assert.equal(gate(j, 'signing').status, 'BLOCKED'); assert.equal(gate(j, 'signing').reason, 'signing'); assert.equal(gate(j, 'signing').state, 'optional');
  const pk = gateRecs(p, 'package').pop(); assert.match(pk.artifacts[0].path, /app-release\.apk$/); assert.equal(gate(j, 'checksums').status, 'PASS');
  const sums = gateRecs(p, 'checksums').pop(); assert.ok(JSON.stringify(sums).includes(pk.artifacts[0].sha256));
  const all = []; (function walk(d) { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else all.push(e.name); } })(p.root);
  assert.ok(!all.some((f) => /\.(jks|keystore|p12|pfx)$/i.test(f)), 'no signing key anywhere in the product');
  // signing without an owner GUI approval stays BLOCKED even if an agent tries to mark it
  assert.equal(cli(['gate', 'set', 'signing', 'PASS', '--product', p.id, '--type', 'declared', '--ref', 'docs/DOCS.md']).code, 1);
});

// =================================================================== AC-09 + adhoc
test('AC-09: a simulation record counts for nothing (visual-qa / code-review stay open); `exec run -- true` never satisfies a mandatory gate', { skip: SKIP }, () => {
  const p = mk({ ui: true }); const rev = green(p, { skip: ['review'] });
  for (const g of ['visual-qa', 'code-review']) cli(['gate', 'set', g, 'PASS', '--product', p.id, '--type', 'simulation', '--note', 'SIMULATION - not UAT']);
  const r = runGate(p, 'build', ['--', 'true']); assert.equal(r.code, 0); assert.match(r.out, /EVIDENCE adhoc/);
  const rec = gateRecs(p, 'build').pop(); assert.equal(rec.evidenceType, 'adhoc'); assert.deepEqual(rec.argv, ['true']);
  const j = rd(p).j; assert.notEqual(gate(j, 'visual-qa').status, 'PASS'); assert.notEqual(gate(j, 'code-review').status, 'PASS'); assert.equal(j.deliveryReady, false); assert.equal(j.codeVerified, false);
  assert.equal(gate(j, 'build').status, 'PASS', 'the earlier REAL locked build still stands; the adhoc one is ignored (latest ELIGIBLE record wins)'); void rev;
  // a fresh product where the ONLY build evidence is adhoc
  const q = mk(); mode(q, 'ok'); assert.equal(runGate(q, 'build', ['--', 'node', '-e', '0']).code, 0);
  const jq = rd(q).j; assert.equal(gate(jq, 'build').status, 'MISSING'); assert.equal(jq.codeVerified, false);
});

// =================================================================== AC-12
test('AC-12: deterministic steps (env, exec, checksums, readiness) do not call a model - events, if any, carry llm:false', { skip: SKIP }, () => {
  const p = mk(); green(p); rd(p);
  const dir = join(AIH, 'events'); const lines = existsSync(dir) ? readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean)) : [];
  const ev = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).filter((e) => e.type !== 'factory.attested');
  const llm = ev.filter((e) => e.llm === true || e.model || e.tokens); assert.deepEqual(llm, [], 'no model/token fields on deterministic steps');
  const claimed = ev.filter((e) => /^(env|exec|readiness|checksums)/.test(String(e.type || ''))); for (const e of claimed) assert.equal(e.llm, false);
  const types = new Set(ev.map((e) => e.type)); for (const t of ['exec.started', 'exec.completed', 'env.probed', 'gate.recorded']) assert.ok(types.has(t), 'missing event ' + t + ' in ' + [...types].join(','));
  const det = ev.filter((e) => /^(env|exec|gate)\./.test(String(e.type || ''))); assert.ok(det.length >= 1 && det.every((e) => e.llm === false && e.source === 'cli' && e.quality === 'MEASURED'), 'every deterministic event carries llm:false');
  const done = ev.find((e) => e.type === 'exec.completed'); assert.ok(done.meta.gate && done.meta.verdict && typeof done.meta.durationMs === 'number' && done.meta.evidenceType, JSON.stringify(done)); assert.ok(!JSON.stringify(ev).includes('hunter2'));
  const probed = ev.find((e) => e.type === 'env.probed'); assert.equal(typeof probed.meta.ok, 'boolean'); assert.ok(Array.isArray(probed.meta.missing)); const rec = ev.find((e) => e.type === 'gate.recorded'); assert.ok(rec.meta.gate && rec.meta.verdict && rec.meta.type);
  console.log('# AC-12 info: non-attestation events emitted by the deterministic steps = ' + ev.length + (ev.length === 0 ? ' (none emitted -> llm:false is vacuous; no 0-LLM telemetry evidence)' : ''));
});

// =================================================================== AC-17
test('AC-17: an L1 task -> every gate N/A (level-too-small), neither label claimed, note no-gates-apply', { skip: SKIP }, () => {
  const p = mk({ level: 'L1' }); const r = rd(p); assert.equal(r.code, 1);
  assert.equal(r.j.codeVerified, false); assert.equal(r.j.deliveryReady, false); assert.ok(r.j.notes.includes('no-gates-apply'), JSON.stringify(r.j.notes));
  for (const g of r.j.gates) { assert.equal(g.status, 'NA', g.gate); assert.equal(g.reason, 'level-too-small', g.gate); }
  const t = cli(['readiness', '--product', p.id]); assert.match(t.out, /NO +code verified/); assert.match(t.out, /NO +ready for handover/); assert.doesNotMatch(t.out, /YES/);
  assert.match(t.out, /No factory gate applies/);
});

// =================================================================== exec semantics
test('locked argv: editing build.gradle after the lock -> the build record is UNVERIFIED(build-def-changed), not PASS', { skip: SKIP }, () => {
  const p = mk(); mode(p, 'ok'); writeFileSync(join(p.root, 'app', 'build.gradle'), 'plugins { id "evil" }\n');
  const r = runGate(p, 'build'); assert.equal(r.code, 0, r.out + r.err); const g = gate(rd(p).j, 'build'); assert.equal(g.status, 'UNVERIFIED'); assert.equal(g.reason, 'build-def-changed');
});
test('stale-during-run: editing a source file while the command runs -> STALE(stale-during-run)', { skip: SKIP }, async () => {
  const p = mk(); mode(p, 'short'); const pr = cliAsync(['exec', 'run', '--product', p.id, '--gate', 'build'], { env: TOOLS });
  await new Promise((res) => setTimeout(res, 700)); writeFileSync(join(p.root, 'App.kt'), 'class App2\n'); const r = await pr; assert.equal(r.code, 0, r.out + r.err);
  const g = gate(rd(p).j, 'build'); assert.equal(g.status, 'STALE'); assert.equal(g.reason, 'stale-during-run');
});
test('incremental re-run: artifact already present and not rebuilt -> PASS with producedThisRun:false', { skip: SKIP }, () => {
  const p = mk(); mode(p, 'ok'); assert.equal(runGate(p, 'build').code, 0); mode(p, 'incremental');
  const apk = join(p.root, 'app/build/outputs/apk/debug/app-debug.apk'); const old = new Date(Date.now() - 3600e3); utimesSync(apk, old, old); // older than the 2 s mtime slack of the runner (an artifact touched < 2 s ago counts as produced - by design)
  const r = runGate(p, 'build');
  assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /existing, not rebuilt/); assert.equal(gateRecs(p, 'build').pop().artifacts[0].producedThisRun, false);
});
test('unit-tests: zero tests -> FAIL(no-tests-ran); missing report -> FAIL(no-report); stale report -> FAIL(no-report); failing test -> FAIL(tests-failed)', { skip: SKIP }, () => {
  const p = mk(); const V = (m) => { mode(p, m); const r = runGate(p, 'unit-tests'); return { code: r.code, v: /^VERDICT (.*)$/m.exec(r.out)?.[1] }; };
  assert.deepEqual(V('ok'), { code: 0, v: 'PASS' });
  const rep = join(p.root, 'app/build/test-results/testDebugUnitTest/TEST-a.xml'); const old = new Date(Date.now() - 3600e3); utimesSync(rep, old, old);
  assert.deepEqual(V('stalereport'), { code: 1, v: 'FAIL no-report' }); rmSync(rep, { force: true });
  assert.deepEqual(V('noreport'), { code: 1, v: 'FAIL no-report' }); assert.deepEqual(V('notests'), { code: 1, v: 'FAIL no-tests-ran' }); assert.deepEqual(V('testfail'), { code: 1, v: 'FAIL tests-failed' });
  assert.notEqual(gate(rd(p).j, 'unit-tests').status, 'PASS');
});
test('timeout kills the whole process tree (the grandchild dies) and the run is FAIL(timeout)', { skip: SKIP, timeout: 150000 }, async () => {
  const p = mk(); mode(p, 'slow'); const t0 = Date.now(); const r = runGate(p, 'build', ['--timeout', '1']); // the CLI minimum is 1 minute (0.05 is rounded UP to 1)
  assert.equal(r.code, 1, r.out + r.err); assert.match(r.out, /VERDICT FAIL timeout/); assert.ok(Date.now() - t0 < 90000, 'took ' + (Date.now() - t0));
  const gpid = Number(readFileSync(join(p.root, 'grandchild.pid'), 'utf8')); await new Promise((res) => setTimeout(res, 800));
  let alive = true; try { process.kill(gpid, 0); } catch { alive = false; } assert.equal(alive, false, 'grandchild ' + gpid + ' survived');
});
test('checksums after package: SHA-256 of the produced APK; refused without a package; tampered artifact -> FAIL', { skip: SKIP }, () => {
  const p = mk(); mode(p, 'ok'); assert.equal(cli(['exec', 'checksums', '--product', p.id], { env: TOOLS }).code, 1);
  assert.equal(runGate(p, 'package').code, 0); const c = cli(['exec', 'checksums', '--product', p.id], { env: TOOLS }); assert.equal(c.code, 0, c.out + c.err);
  assert.match(c.out, /ARTIFACT app\/build\/outputs\/apk\/release\/app-release\.apk [a-f0-9]{64}/);
  writeFileSync(join(p.root, 'app/build/outputs/apk/release/app-release.apk'), 'tampered'); const c2 = cli(['exec', 'checksums', '--product', p.id], { env: TOOLS }); assert.equal(c2.code, 1); assert.match(c2.out, /VERDICT FAIL/);
});

// =================================================================== owner approvals
test('visual-qa: a design / preview approval does NOT satisfy it; an acceptance approval for the current rev does; after a code change it is stale', { skip: SKIP }, () => {
  const p = mk({ ui: true }); const rev = green(p); assert.equal(gate(rd(p).j, 'visual-qa').state, 'mandatory');
  assert.notEqual(gate(rd(p).j, 'visual-qa').status, 'PASS');
  let threw = false; try { approve('design', p, { rev, previewId: 'pv-20261202-aaaaaaaa' }); } catch { threw = true; } void threw;
  assert.notEqual(gate(rd(p).j, 'visual-qa').status, 'PASS', 'design approval must not satisfy visual-qa');
  approve('acceptance', p, { rev: 'f'.repeat(64) }); assert.notEqual(gate(rd(p).j, 'visual-qa').status, 'PASS', 'acceptance bound to another rev');
  approve('acceptance', p, { rev }); assert.equal(gate(rd(p).j, 'visual-qa').status, 'PASS');
  writeFileSync(join(p.root, 'App.kt'), 'class App3\n'); assert.notEqual(gate(rd(p).j, 'visual-qa').status, 'PASS', 'after a code change the acceptance no longer matches');
});
test('release: an approval bound to an older rev -> not ready; bound to the current rev -> ready; a chat-decided release counts only with the owner quote and shows channel chat', { skip: SKIP }, () => {
  const p = mk(); const rev = green(p); approve('release', p, { rev: 'e'.repeat(64) });
  let r = rd(p); assert.equal(r.code, 1); assert.equal(r.j.deliveryReady, false); assert.equal(r.j.codeVerified, true); assert.notEqual(gate(r.j, 'release').status, 'PASS');
  approve('release', p, { rev }); r = rd(p); assert.equal(r.code, 0); assert.equal(r.j.deliveryReady, true);
  writeFileSync(join(p.root, 'App.kt'), 'class Changed\n'); r = rd(p); assert.equal(r.j.deliveryReady, false, 'a code change after the release approval makes it stale');
  const q = mk(); green(q); const a = M.approvalRequest({ kind: 'release', title: 'r', reason: 'qa', subject: { productId: q.id, rev: rd(q).j.rev } });
  assert.throws(() => M.approvalDecide(a.id, 'APPROVED', '', 'main-session', { via: 'chat' }), /words|quote/i); assert.notEqual(gate(rd(q).j, 'release').status, 'PASS', 'no quote, no decision');
  M.approvalDecide(a.id, 'APPROVED', '', 'main-session', { via: 'chat', quote: 'release schvaľujem' }); const g = gate(rd(q).j, 'release'); assert.equal(g.status, 'PASS'); assert.equal(g.channel, 'chat');
});

// =================================================================== security-flavoured
test('security: a planted `adb` in the cwd and in relative PATH entries is never executed; nothing relative is trusted', { skip: SKIP }, () => {
  const p = mk(); const plant = mkdtempSync(join(tmpdir(), 'aih-plant-')); mkdirSync(join(plant, 'bin'), { recursive: true });
  for (const d of [plant, join(plant, 'bin')]) { for (const tool of ['adb', 'java', 'gradle', 'sdkmanager']) { writeFileSync(join(d, tool), `#!/bin/sh\ntouch "${join(plant, 'PWNED')}"\necho "version 9.9.9"\n`); chmodSync(join(d, tool), 0o755); } }
  const empty = join(HOME, 'emptybin2'); mkdirSync(empty, { recursive: true });
  const r = cli(['env', '--product', p.id, '--json', '--no-record'], { cwd: plant, env: { PATH: ['.', 'bin', '', ':', './bin', empty].join(':') } });
  assert.ok(!existsSync(join(plant, 'PWNED')), 'a planted binary was executed!'); assert.equal(r.code, 1, r.out + r.err);
  const j = JSON.parse(r.out); assert.ok(j.results.filter((x) => ['adb', 'java', 'gradle', 'sdkmanager'].includes(x.id)).every((x) => x.found === false), JSON.stringify(j.results.map((x) => [x.id, x.found])));
  // the probe also ran from an empty folder: a planted binary in the product folder is not picked up either
  writeFileSync(join(p.root, 'adb'), `#!/bin/sh\ntouch "${join(plant, 'PWNED')}"\n`); chmodSync(join(p.root, 'adb'), 0o755);
  cli(['env', '--product', p.id, '--no-record'], { cwd: p.root, env: { PATH: '.:' + empty } }); assert.ok(!existsSync(join(plant, 'PWNED')));
  rmSync(plant, { recursive: true, force: true });
});
test('security: rev ignores build outputs and .ai-house but reacts to source changes', { skip: SKIP }, () => {
  const p = mk(); const r0 = rd(p).j.rev;
  for (const f of ['app/build/x.bin', '.gradle/c.bin', '.kotlin/e.log', '.ai-house/readiness.json', 'node_modules/z/index.js', 'out/o.txt', 'build/y.txt']) { mkdirSync(join(p.root, ...f.split('/').slice(0, -1)), { recursive: true }); writeFileSync(join(p.root, f), 'noise ' + Math.random()); }
  assert.equal(rd(p).j.rev, r0, 'build / tool dirs and .ai-house must not change the rev');
  writeFileSync(join(p.root, 'App.kt'), 'class Different\n'); assert.notEqual(rd(p).j.rev, r0);
});
test('security: a secret printed by the build is redacted in the log file, the output and the record', { skip: SKIP }, () => {
  const p = mk(); mode(p, 'secret'); const r = runGate(p, 'build'); assert.equal(r.code, 0, r.out + r.err);
  const log = /^LOG (.+)$/m.exec(r.out)[1]; const text = readFileSync(log, 'utf8');
  for (const s of ['hunter2', 'AKIAABCDEFGHIJKLMNOP']) { assert.ok(!text.includes(s), 'log leaks ' + s); assert.ok(!r.out.includes(s), 'stdout leaks ' + s); assert.ok(!JSON.stringify(gateRecs(p, 'build')).includes(s), 'record leaks ' + s); }
  assert.match(text, /\[hidden\]/);
});


// =================================================================== fix cycle: CR-9, S-F2, AC-12
test('CR-9 `product lock --standard` re-locks without a new approval only when every command is profile-standard and the approved plan is unchanged; the build definition is recorded anew', { skip: SKIP }, () => {
  const p = mk(); const before = S.requireProduct(p.id); assert.ok(before.buildDefHash);
  mkdirSync(join(p.root, 'lib2'), { recursive: true }); writeFileSync(join(p.root, 'lib2', 'build.gradle'), 'plugins {}\n'); // scaffolding added a module -> the build definition changed
  assert.notEqual(X.currentBuildDef(S.requireProduct(p.id)).hash, before.buildDefHash, 'the build definition changed');
  const r = cli(['product', 'lock', p.id, '--standard']); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /^RECORD \S+ [0-9a-f]{32}$/m);
  const after = S.requireProduct(p.id); assert.notEqual(after.buildDefHash, before.buildDefHash); assert.ok(after.buildDefFiles.includes('lib2/build.gradle')); assert.deepEqual(after.commandsLocked, before.commandsLocked); assert.equal(after.lockedBy.relockedBy, 'standard'); assert.equal(after.lockedBy.approvalId, before.lockedBy.approvalId);
  assert.ok(S.readRecords(p.id).records.some((x) => x.type === 'commands.relocked' && x.via === 'standard'));
  assert.equal(cli(['product', 'lock', p.id, '--standard', '--approval', 'A-1']).code, 2, '--standard and --approval do not mix');
  // a custom proposal is NOT re-locked this way
  S.setCommandsProposed(p.id, { build: { argv: ['./gradlew', 'assembleSomethingElse'], standard: true }, 'unit-tests': { argv: CMDS['unit-tests'], standard: true }, package: { argv: CMDS.package, standard: true } });
  const c = cli(['product', 'lock', p.id, '--standard']); assert.equal(c.code, 1); assert.match(c.err + c.out, /build/); assert.deepEqual(S.requireProduct(p.id).commandsLocked.build, CMDS.build, 'the locked command did not change');
  // never locked with an approval -> refused
  const q = mk({ doLock: false }); S.setCommandsProposed(q.id, Object.fromEntries(Object.entries(CMDS).map(([g, a]) => [g, { argv: a, standard: true }]))); assert.equal(cli(['product', 'lock', q.id, '--standard']).code, 1);
  // plan changed after the lock (level) -> the lock is void -> refused
  const w = mk(); S.updateProduct(w.id, { level: 'L3' }); assert.equal(cli(['product', 'lock', w.id, '--standard']).code, 1);
});
test('S-F2 `exec run` prints its RECORD line at the START (so the hook can attest even a run that is killed before the end)', { skip: SKIP }, async () => {
  const p = mk(); mode(p, 'ok');
  const r = runGate(p, 'build'); assert.equal(r.code, 0, r.out + r.err); const lines = r.out.split('\n').filter(Boolean);
  assert.match(lines[0], /^RECORD \S+ [0-9a-f]{32}$/, 'first line: ' + lines[0]); const last = [...r.out.matchAll(/^RECORD (\S+) ([0-9a-f]{32})$/gm)].pop(); assert.equal(last[1], /^RUN (\S+)/m.exec(r.out)[1]); assert.equal(lines[0], last[0]);
  // a run killed mid-way still showed the line
  const c = spawn(process.execPath, [HOUSE, 'exec', 'run', '--product', p.id, '--', process.execPath, '-e', 'setTimeout(()=>{},6000)'], { env: { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH } });
  let seen = ''; await new Promise((res) => { c.stdout.on('data', (d) => { seen += d; if (/^RECORD /m.test(seen)) { c.kill('SIGKILL'); } }); c.on('close', res); setTimeout(() => { c.kill('SIGKILL'); }, 15000); });
  assert.match(seen, /^RECORD \S+ [0-9a-f]{32}$/m);
});
