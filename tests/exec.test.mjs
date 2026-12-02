// Exec runner (Extension 4, slice P1c, plan 3.1-3.3): spawn rules (pure), report parsers, success checks, locked vs adhoc, buildDefHash, timeout + process-group kill,
// heartbeat + runner-lost, redaction of the log, incremental builds, the CLI (foreground, detached start/wait/status), checksums.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, rmSync, utimesSync, statSync, readdirSync, chmodSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { REPO, IS_WIN, tempHome, run } from './helpers.mjs';

const HOME = tempHome('aih-exec-'); const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const X = await import('../ai-house/lib/exec-runner.mjs');
const F = await import('../ai-house/lib/factory.mjs');
const FIX = join(REPO, 'tests', 'fixtures', 'factory-exec');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const gradle = () => (IS_WIN ? 'gradlew.bat' : './gradlew');
const CMDS = () => ({ build: [gradle(), ':app:assembleDebug'], 'unit-tests': [gradle(), ':app:testDebugUnitTest', '--rerun'], package: [gradle(), ':app:assembleRelease'] });

let n = 0;
// an android product with the Gradle test double; commands locked like `product lock` would (planLocked, commandsLocked, buildDefHash)
function mkProduct({ lock = true, level = 'L2' } = {}) {
  const root = join(HOME, 'work', 'a' + ++n); mkdirSync(join(root, 'app'), { recursive: true });
  for (const f of ['fake-gradle.mjs', 'gradlew', 'gradlew.bat']) copyFileSync(join(FIX, f), join(root, f));
  if (!IS_WIN) chmodSync(join(root, 'gradlew'), 0o755);
  writeFileSync(join(root, 'app', 'build.gradle'), 'plugins {}\n'); writeFileSync(join(root, 'settings.gradle'), 'include ":app"\n'); writeFileSync(join(root, 'App.kt'), 'class App\n');
  const { product } = S.productInit({ name: 'App ' + n, root, targets: ['android'], level });
  if (lock) lockIt(product.id);
  return S.requireProduct(product.id);
}
function lockIt(id, commands = CMDS()) {
  const f = join(S.productDir(id), 'product.json'); const p = JSON.parse(readFileSync(f, 'utf8'));
  const bd = X.currentBuildDef(p);
  Object.assign(p, { commandsLocked: commands, commandsProposed: Object.fromEntries(Object.entries(commands).map(([g, a]) => [g, { argv: a, standard: true }])), buildDefHash: bd.hash, buildDefFiles: bd.files, planLocked: { ...S.planInputsOf(p), planHash: S.hashPlan(p) }, lockedBy: { via: 'gui', approvalId: 'A-test', at: new Date().toISOString() } });
  p.commandsHash = S.hashCommands(p.commandsProposed); S.writeAtomic(f, p);
}
const mode = (p, m) => writeFileSync(join(p.root, 'fake-mode.txt'), m);
const go = async (p, gate, argv, opts = {}) => { const job = X.prepareRun(S.requireProduct(p.id), { gate, argv }); Object.assign(job, opts.job || {}); return { job, ...(await X.executeRun(job, { heartbeatMs: 50, ...(opts.run || {}) })) }; };

// ---------------------------------------------------------------- pure
test('timeouts per gate class: 30 / 60 / 30 default, explicit up to 180, never more', () => {
  assert.equal(X.timeoutMinutes('build'), 30); assert.equal(X.timeoutMinutes('unit-tests'), 30); assert.equal(X.timeoutMinutes('package'), 60); assert.equal(X.timeoutMinutes('adhoc'), 30);
  assert.equal(X.timeoutMinutes('build', 90), 90); assert.equal(X.timeoutMinutes('build', 180), 180);
  assert.throws(() => X.timeoutMinutes('build', 181), (e) => e.code === 'EXEC_BAD_TIMEOUT'); assert.throws(() => X.timeoutMinutes('build', 0)); assert.throws(() => X.timeoutMinutes('build', 'x'));
});
test('Windows quoting: .cmd/.bat go through the command interpreter; % ! ^ & | < > " CR LF are refused, never escaped', () => {
  const env = { ComSpec: 'C:\\Windows\\System32\\cmd.exe', PATH: 'C:\\Program Files\\nodejs', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  const present = new Set(['C:\\proj\\gradlew.bat', 'C:\\Program Files\\nodejs\\npm.cmd', 'C:\\Program Files\\dotnet\\dotnet.exe']);
  const exists = (p) => present.has(p);
  const s = X.buildSpawn(['gradlew.bat', ':app:assembleDebug', 'a b'], { platform: 'win32', cwd: 'C:\\proj', env, exists });
  assert.equal(s.cmd, 'C:\\Windows\\System32\\cmd.exe'); assert.equal(s.windowsVerbatimArguments, true);
  assert.deepEqual(s.args.slice(0, 3), ['/d', '/s', '/c']); assert.equal(s.args[3], '"' + '"C:\\proj\\gradlew.bat" ":app:assembleDebug" "a b"' + '"');
  for (const bad of ['a%PATH%', 'a!b', 'a^b', 'a&b', 'a|b', 'a<b', 'a>b', 'a"b', 'a\nb', 'a\rb']) assert.deepEqual(X.buildSpawn(['gradlew.bat', bad], { platform: 'win32', cwd: 'C:\\proj', env, exists }), { refused: 'unsafe-char' }, JSON.stringify(bad));
  assert.equal(X.buildSpawn(['npm', 'run', 'build'], { platform: 'win32', cwd: 'C:\\proj', env, exists }).args[3], '""C:\\Program Files\\nodejs\\npm.cmd" "run" "build""', 'npm resolves to npm.cmd through PATHEXT');
  const exe = X.buildSpawn(['dotnet', 'build', '-c', 'Release'], { platform: 'win32', cwd: 'C:\\proj', env: { ...env, PATH: 'C:\\Program Files\\dotnet' }, exists });
  assert.deepEqual(exe, { cmd: 'C:\\Program Files\\dotnet\\dotnet.exe', args: ['build', '-c', 'Release'], windowsVerbatimArguments: false }, 'an .exe is started directly, without the shell');
  assert.deepEqual(X.buildSpawn(['nothing'], { platform: 'win32', cwd: 'C:\\proj', env, exists }), { refused: 'not-found' });
  assert.equal(X.quoteWinArg('ok arg'), '"ok arg"'); assert.equal(X.quoteWinArg('a%b'), null);
});
test('POSIX spawn: ./ paths are resolved against the product folder, bare names stay bare, no shell', () => {
  const s = X.buildSpawn(['./gradlew', 'x'], { platform: 'linux', cwd: '/work/p' }); assert.deepEqual(s, { cmd: '/work/p/gradlew', args: ['x'], windowsVerbatimArguments: false });
  assert.equal(X.buildSpawn(['npm', 'test'], { platform: 'linux', cwd: '/work/p' }).cmd, 'npm');
});
test('report parsers: JUnit XML, TRX, TAP / node --test, Jest, Vitest', () => {
  assert.deepEqual(X.parseJUnit('<testsuite name="a" tests="5" failures="1" errors="1" skipped="0"></testsuite>'), { tests: 5, failures: 2 });
  assert.deepEqual(X.parseJUnit('<testsuites tests="9" failures="0"><testsuite tests="4"/><testsuite tests="5"/></testsuites>'), { tests: 9, failures: 0 });
  assert.deepEqual(X.parseJUnit('<testsuite tests="2" failures="0"/><testsuite tests="3" failures="0"/>'), { tests: 5, failures: 0 });
  assert.equal(X.parseJUnit('garbage'), null);
  assert.deepEqual(X.parseTrx('<TestRun><ResultSummary><Counters total="7" executed="7" passed="6" failed="1" error="0"/></ResultSummary></TestRun>'), { tests: 7, failures: 1 }); assert.equal(X.parseTrx('<x/>'), null);
  assert.deepEqual(X.parseTap('# tests 12\n# pass 11\n# fail 1\n'), { tests: 12, failures: 1 });
  assert.deepEqual(X.parseTap('ℹ tests 4\nℹ pass 4\nℹ fail 0\n'), { tests: 4, failures: 0 });
  assert.deepEqual(X.parseTap('1..3\nok 1\nnot ok 2\nok 3\n'), { tests: 3, failures: 1 });
  assert.deepEqual(X.parseJest('Tests:       1 failed, 2 skipped, 5 passed, 8 total\nSnapshots: 0 total'), { tests: 6, failures: 1 });
  assert.deepEqual(X.parseJest('Tests:       3 passed, 3 total'), { tests: 3, failures: 0 });
  assert.deepEqual(X.parseVitest(' Tests  1 failed | 4 passed (5)'), { tests: 5, failures: 1 }); assert.deepEqual(X.parseVitest(' Tests  4 passed (4)'), { tests: 4, failures: 0 });
  assert.equal(X.parseLogSummary('nothing here'), null);
});
test('globFiles: *, ** and nested patterns; regular files only; node_modules and .git skipped', () => {
  const d = join(HOME, 'glob'); for (const f of ['a/b/c.apk', 'a/c.apk', 'x/bin/Release/net8/app.exe', 'node_modules/p/z.apk', 'top.apk']) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), '1'); }
  assert.deepEqual(X.globFiles(d, 'a/*.apk'), ['a/c.apk']); assert.deepEqual(X.globFiles(d, '**/*.apk'), ['a/b/c.apk', 'a/c.apk', 'top.apk']);
  assert.deepEqual(X.globFiles(d, '**/bin/Release/**/*.exe'), ['x/bin/Release/net8/app.exe']); assert.deepEqual(X.globFiles(d, 'nothing/*'), []);
});
test('evaluateSuccess: artifact rules, existing artifact accepted with producedThisRun false, report rules (missing / stale / unparseable / zero tests / failures)', () => {
  const d = join(HOME, 'succ'); mkdirSync(join(d, 'out'), { recursive: true });
  const entry = { artifacts: ['out/*.apk'], report: 'junit-xml', reports: ['rep/*.xml'] };
  assert.deepEqual(X.evaluateSuccess({ gate: 'build', entry, dir: d, startMs: Date.now(), exitCode: 2 }).reason, 'exit-code');
  assert.equal(X.evaluateSuccess({ gate: 'build', entry, dir: d, startMs: Date.now(), exitCode: 0 }).reason, 'no-artifact');
  writeFileSync(join(d, 'out', 'a.apk'), 'x'); const old = new Date(Date.now() - 3600e3); utimesSync(join(d, 'out', 'a.apk'), old, old);
  const r = X.evaluateSuccess({ gate: 'build', entry, dir: d, startMs: Date.now(), exitCode: 0 });
  assert.equal(r.verdict, 'PASS'); assert.equal(r.artifacts[0].producedThisRun, false); assert.equal(r.artifacts[0].sha256, sha('x'));
  assert.equal(X.evaluateSuccess({ gate: 'build', entry: { artifacts: [] }, dir: d, startMs: 0, exitCode: 0 }).warnings[0], 'no-artifact-check');
  mkdirSync(join(d, 'rep'), { recursive: true }); const ut = (o) => X.evaluateSuccess({ gate: 'unit-tests', entry, dir: d, startMs: Date.now() - 1000, exitCode: 0, ...o });
  assert.deepEqual([ut().reason, ut().detail], ['no-report', 'missing']);
  writeFileSync(join(d, 'rep', 't.xml'), '<testsuite tests="3" failures="0"/>'); utimesSync(join(d, 'rep', 't.xml'), old, old);
  assert.deepEqual([ut().reason, ut().detail], ['no-report', 'stale'], 'a report older than the run start does not count');
  const now = new Date(); utimesSync(join(d, 'rep', 't.xml'), now, now); const ok = ut(); assert.equal(ok.verdict, 'PASS'); assert.equal(ok.testCount, 3); assert.equal(ok.report.sha256, sha('<testsuite tests="3" failures="0"/>'));
  writeFileSync(join(d, 'rep', 't.xml'), 'garbage'); assert.deepEqual([ut().reason, ut().detail], ['no-report', 'unparseable']);
  writeFileSync(join(d, 'rep', 't.xml'), '<testsuite tests="0" failures="0"/>'); assert.equal(ut().reason, 'no-tests-ran');
  writeFileSync(join(d, 'rep', 't.xml'), '<testsuite tests="4" failures="2"/>'); assert.equal(ut().reason, 'tests-failed');
  const lg = (text, report = 'tap') => X.evaluateSuccess({ gate: 'unit-tests', entry: { report }, dir: d, startMs: 0, exitCode: 0, logTail: text });
  assert.equal(lg('# tests 3\n# fail 0\n').verdict, 'PASS'); assert.equal(lg('no summary').reason, 'no-report'); assert.equal(lg('# tests 0\n# fail 0\n').reason, 'no-tests-ran');
  const none = X.evaluateSuccess({ gate: 'unit-tests', entry: { report: 'none' }, dir: d, startMs: 0, exitCode: 0 }); assert.equal(none.verdict, 'PASS'); assert.equal(none.testCount, null); assert.deepEqual(none.warnings, ['no-report-parser']);
});
test('evidenceTypeFor: only the locked argv is local-build; anything else is adhoc; Windows target on a macOS/Linux host is cross-build', () => {
  const p = { divisions: ['android'], targets: [], commandsLocked: { build: ['./gradlew', ':app:assembleDebug'] } };
  assert.equal(X.evidenceTypeFor(p, 'build', ['./gradlew', ':app:assembleDebug'], 'darwin'), 'local-build');
  assert.equal(X.evidenceTypeFor(p, 'build', ['true'], 'darwin'), 'adhoc'); assert.equal(X.evidenceTypeFor(p, 'build', ['./gradlew', ':app:assembleDebug', '-x', 'test'], 'darwin'), 'adhoc');
  assert.equal(X.evidenceTypeFor({ ...p, commandsLocked: null }, 'build', ['./gradlew', ':app:assembleDebug'], 'darwin'), 'adhoc');
  const w = { divisions: ['windows'], targets: [], commandsLocked: { build: ['dotnet', 'build', '-c', 'Release'] } };
  assert.equal(X.evidenceTypeFor(w, 'build', ['dotnet', 'build', '-c', 'Release'], 'darwin'), 'cross-build'); assert.equal(X.evidenceTypeFor(w, 'build', ['dotnet', 'build', '-c', 'Release'], 'win32'), 'local-build');
});

// ---------------------------------------------------------------- runs
test('a locked build PASSES: artifact hashed, rev unchanged by the Gradle-like writes to build/ + .kotlin/ (incremental fixture), log in evidence/, recId = runId', async () => {
  const p = mkProduct(); mode(p, 'ok');
  const r = await go(p, 'build'); assert.equal(r.verdict, 'PASS', JSON.stringify(r.fields));
  const f = r.fields; assert.equal(f.evidenceType, 'local-build'); assert.equal(f.writer, 'exec-runner'); assert.equal(f.revStart, f.revEnd); assert.equal(f.staleDuringRun, false);
  assert.equal(f.artifacts.length, 1); assert.equal(f.artifacts[0].path, 'app/build/outputs/apk/debug/app-debug.apk'); assert.equal(f.artifacts[0].producedThisRun, true); assert.match(f.artifacts[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(r.record.recId, r.job.runId); assert.equal(r.record.nonceHash, S.nonceHash(r.job.nonce)); assert.equal(f.argvHash, X.argvHash(CMDS().build));
  const logf = join(S.productDir(p.id), f.logRef.path); assert.ok(existsSync(logf)); assert.match(readFileSync(logf, 'utf8'), /fake gradle :app:assembleDebug/); assert.equal(sha(readFileSync(logf)), f.logRef.sha256);
  assert.equal(S.verifyChain(p.id).ok, true);
});
test('an incremental build that produces no new file still passes when the artifact exists (producedThisRun false)', async () => {
  const p = mkProduct(); mode(p, 'ok'); await go(p, 'build'); mode(p, 'incremental');
  const old = new Date(Date.now() - 3600e3); utimesSync(join(p.root, 'app/build/outputs/apk/debug/app-debug.apk'), old, old);
  const r = await go(p, 'build'); assert.equal(r.verdict, 'PASS'); assert.equal(r.fields.artifacts[0].producedThisRun, false);
});
test('build failures: non-zero exit, no artifact, command not found', async () => {
  const p = mkProduct(); mode(p, 'fail'); let r = await go(p, 'build'); assert.deepEqual([r.verdict, r.reason, r.exitCode], ['FAIL', 'exit-code', 1]);
  mode(p, 'noartifact'); r = await go(p, 'build'); assert.deepEqual([r.verdict, r.reason], ['FAIL', 'no-artifact']);
  const q = mkProduct({ lock: false }); r = await go(q, 'adhoc', ['definitely-not-a-command-xyz']); assert.deepEqual([r.verdict, r.reason], ['FAIL', 'command-not-found']); assert.equal(r.fields.evidenceType, 'adhoc');
});
test('unit-tests: report required; missing / stale / unparseable -> FAIL(no-report); zero tests -> FAIL(no-tests-ran); failing test with exit 0 -> FAIL; PASS records testCount + report sha', async () => {
  const p = mkProduct(); const T = async (m) => { mode(p, m); return go(p, 'unit-tests'); };
  let r = await T('ok'); assert.equal(r.verdict, 'PASS'); assert.equal(r.fields.testCount, 3); assert.match(r.fields.report.sha256, /^[a-f0-9]{64}$/); assert.equal(r.fields.report.path, 'app/build/test-results/testDebugUnitTest/TEST-a.xml');
  const rep = join(p.root, r.fields.report.path); const old = new Date(Date.now() - 3600e3); utimesSync(rep, old, old);
  r = await T('stalereport'); assert.deepEqual([r.verdict, r.reason, r.fields.detail], ['FAIL', 'no-report', 'stale']);
  rmSync(rep); r = await T('noreport'); assert.deepEqual([r.reason, r.fields.detail], ['no-report', 'missing']);
  r = await T('garbage'); assert.deepEqual([r.reason, r.fields.detail], ['no-report', 'unparseable']);
  r = await T('notests'); assert.equal(r.reason, 'no-tests-ran'); r = await T('testfail'); assert.equal(r.reason, 'tests-failed');
});
test('`exec -- true` and `exec -- node -e 0` are adhoc: recorded with the argv, never counted for a mandatory gate', async () => {
  const p = mkProduct();
  for (const argv of [[process.execPath, '-e', '0']]) {
    const r = await go(p, 'build', argv); assert.equal(r.fields.evidenceType, 'adhoc'); assert.equal(r.verdict, 'PASS'); assert.equal(r.fields.locked, false); assert.deepEqual(r.fields.argv, argv);
  }
  const r2 = await go(p, undefined, [process.execPath, '-e', '0']); assert.equal(r2.fields.gate, 'adhoc');
  const { records, integrity } = S.readRecords(p.id); const rd = F.readiness({ product: S.requireProduct(p.id), integrity, records, rev: r2.fields.revEnd });
  const b = rd.gates.find((g) => g.gate === 'build'); assert.equal(b.status, 'MISSING'); assert.equal(b.reason, 'evidence-not-accepted'); assert.equal(rd.deliveryReady, false); assert.equal(rd.codeVerified, false);
  if (!IS_WIN) { const t = await go(p, 'build', ['true']); assert.equal(t.fields.evidenceType, 'adhoc'); }
});
test('argv that merely looks like the locked one (extra argument) is adhoc; an empty argv falls back to the locked command', async () => {
  const p = mkProduct(); mode(p, 'ok');
  const j1 = X.prepareRun(S.requireProduct(p.id), { gate: 'build', argv: [...CMDS().build, '--info'] }); assert.equal(j1.evidenceType, 'adhoc');
  const j2 = X.prepareRun(S.requireProduct(p.id), { gate: 'build' }); assert.equal(j2.evidenceType, 'local-build'); assert.deepEqual(j2.argv, CMDS().build);
  assert.throws(() => X.prepareRun(S.requireProduct(mkProduct({ lock: false }).id), { gate: 'build' }), (e) => e.code === 'EXEC_NO_COMMAND');
  assert.throws(() => X.prepareRun(p, { gate: 'nope', argv: ['x'] }), (e) => e.code === 'UNKNOWN_GATE');
  assert.throws(() => X.prepareRun(p, { gate: 'build', argv: ['a\nb'] }), (e) => e.code === 'EXEC_BAD_ARGV');
});
test('buildDefHash: a change of a build file after the lock makes the run unverified for readiness; re-lock makes it valid again', async () => {
  const p = mkProduct(); mode(p, 'ok'); const before = X.buildDefChanges(S.requireProduct(p.id)); assert.equal(before.ok, true);
  writeFileSync(join(p.root, 'app', 'build.gradle'), 'plugins { id "x" }\n'); const after_ = X.buildDefChanges(S.requireProduct(p.id)); assert.equal(after_.ok, false);
  const r = await go(p, 'build'); assert.equal(r.verdict, 'PASS'); assert.notEqual(r.fields.buildDefHash, r.fields.lockedBuildDefHash);
  const view = (rev) => { const { records, integrity } = S.readRecords(p.id); return F.readiness({ product: S.requireProduct(p.id), integrity, records, rev }).gates.find((g) => g.gate === 'build'); };
  let g = view(r.fields.revEnd); assert.deepEqual([g.status, g.reason], ['UNVERIFIED', 'build-def-changed']);
  lockIt(p.id); const r2 = await go(p, 'build'); g = view(r2.fields.revEnd); assert.equal(g.status, 'PASS');
  const a = X.currentBuildDef(S.requireProduct(p.id)); assert.ok(a.files.includes('app/build.gradle') && a.files.includes('settings.gradle'));
  writeFileSync(join(p.root, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', scripts: { build: 'a' } })); const h1 = X.currentBuildDef(S.requireProduct(p.id)).hash;
  writeFileSync(join(p.root, 'package.json'), JSON.stringify({ name: 'x', version: '2.0.0', scripts: { build: 'a' } })); assert.equal(X.currentBuildDef(S.requireProduct(p.id)).hash, h1, 'only the scripts section of package.json counts');
  writeFileSync(join(p.root, 'package.json'), JSON.stringify({ name: 'x', version: '2.0.0', scripts: { build: 'b' } })); assert.notEqual(X.currentBuildDef(S.requireProduct(p.id)).hash, h1);
});
test('the log is redacted while streaming; the full log is capped, the record keeps only the reference', async () => {
  const p = mkProduct(); mode(p, 'secret'); const r = await go(p, 'build');
  const text = readFileSync(join(S.productDir(p.id), r.fields.logRef.path), 'utf8'); assert.ok(!text.includes('hunter2') && !text.includes('AKIAABCDEFGHIJKLMNOP'), text); assert.match(text, /\[hidden\]/);
  assert.ok(!r.tail.includes('hunter2')); assert.ok(!JSON.stringify(r.fields).includes('hunter2'));
  assert.ok(X.TAIL_BYTES === 256 * 1024 && X.MAX_LOG_BYTES === 5 * 1024 * 1024);
});
test('a locked argv containing a secret is redacted in the stored argv but the hash still matches the lock', async () => {
  const p = mkProduct({ lock: false }); const argv = [process.execPath, '-e', '0', '--password', 'hunter2'];
  const r = await go(p, 'adhoc', argv); assert.deepEqual(r.fields.argv.slice(-2), ['--password', '[hidden]']); assert.equal(r.fields.argvHash, X.argvHash(argv));
});
test('the process group is killed on timeout (a grandchild dies too) and the run is FAIL(timeout)', { timeout: 60000 }, async () => {
  const p = mkProduct(); mode(p, 'slow'); const t0 = Date.now();
  const r = await go(p, 'build', undefined, { job: { timeoutMin: 0.04 } }); // ~2.4 s
  assert.deepEqual([r.verdict, r.reason], ['FAIL', 'timeout']); assert.ok(Date.now() - t0 < 30000);
  const gpid = Number(readFileSync(join(p.root, 'grandchild.pid'), 'utf8')); await new Promise((res) => setTimeout(res, 800));
  let alive = true; try { process.kill(gpid, 0); } catch { alive = false; } assert.equal(alive, false, 'the grandchild must be gone');
});
test('stale-during-run: a source file edited while the command runs gives revStart != revEnd (readiness counts it half)', async () => {
  const p = mkProduct(); mode(p, 'short');
  const pr = go(p, 'build'); await new Promise((res) => setTimeout(res, 600)); writeFileSync(join(p.root, 'App.kt'), 'class App2\n'); const r = await pr;
  assert.equal(r.fields.staleDuringRun, true); assert.notEqual(r.fields.revStart, r.fields.revEnd);
  const { records, integrity } = S.readRecords(p.id); const g = F.readiness({ product: S.requireProduct(p.id), integrity, records, rev: r.fields.revEnd }).gates.find((x) => x.gate === 'build'); assert.deepEqual([g.status, g.s, g.reason], ['STALE', 0.5, 'stale-during-run']);
});
test('heartbeat: the run file is rewritten while the command runs and carries pid + child pid', async () => {
  const p = mkProduct(); mode(p, 'short'); const job = X.prepareRun(S.requireProduct(p.id), { gate: 'build' }); const seen = new Set();
  const done = X.executeRun(job, { heartbeatMs: 100 });
  for (let i = 0; i < 12; i++) { await new Promise((res) => setTimeout(res, 100)); const j = X.readRun(p.id, job.runId); if (j && j.state === 'running') seen.add(j.hb); }
  const r = await done; assert.ok(seen.size >= 3, 'heartbeats seen: ' + seen.size); assert.equal(r.verdict, 'PASS');
  const fin = X.readRun(p.id, job.runId); assert.equal(fin.state, 'done'); assert.ok(!('nonce' in fin), 'the nonce is not kept after the final record');
});
test('runner-lost: no heartbeat for 60 s -> FAIL(runner-lost) written once under the attested id; idempotent', () => {
  const p = mkProduct(); const job = X.prepareRun(S.requireProduct(p.id), { gate: 'build' });
  S.writeAtomic(X.runFile(p.id, job.runId), { ...job, state: 'running', pid: 2147483000, childPid: null, hb: Date.now() - 61000, revStart: 'a'.repeat(64), startedAt: new Date(Date.now() - 70000).toISOString() });
  assert.equal(X.runStatus(p.id, job.runId, { finalizeLost: false }).state, 'lost');
  const a = X.runStatus(p.id, job.runId); assert.deepEqual([a.state, a.verdict, a.reason], ['done', 'FAIL', 'runner-lost']);
  const b = X.runStatus(p.id, job.runId); assert.equal(b.state, 'done');
  const recs = S.readRecords(p.id, { type: 'gate' }).records.filter((r) => r.recId === job.runId); assert.equal(recs.length, 1); assert.equal(recs[0].reason, 'runner-lost'); assert.equal(recs[0].nonceHash, S.nonceHash(job.nonce));
  const fresh = X.prepareRun(S.requireProduct(p.id), { gate: 'build' }); S.writeAtomic(X.runFile(p.id, fresh.runId), { ...fresh, state: 'running', pid: process.pid, hb: Date.now() - 5000 });
  assert.equal(X.runStatus(p.id, fresh.runId).state, 'running', 'a recent heartbeat is fine');
  assert.equal(X.runStatus(p.id, 'R-20260101-deadbeef').state, 'unknown');
});
test('checksums gate: SHA-256 of the latest package artifacts; a changed artifact -> FAIL; needs a package run', async () => {
  const p = mkProduct(); mode(p, 'ok');
  assert.throws(() => X.runChecksums(S.requireProduct(p.id)), (e) => e.code === 'EXEC_NO_PACKAGE');
  const pk = await go(p, 'package'); assert.equal(pk.verdict, 'PASS', JSON.stringify(pk.fields)); assert.equal(pk.fields.artifacts[0].path, 'app/build/outputs/apk/release/app-release.apk');
  const c = X.runChecksums(S.requireProduct(p.id)); assert.equal(c.verdict, 'PASS'); assert.equal(c.artifacts[0].sha256, pk.fields.artifacts[0].sha256);
  assert.match(readFileSync(join(S.productDir(p.id), c.file), 'utf8'), new RegExp(pk.fields.artifacts[0].sha256 + '  app/build/outputs/apk/release/app-release.apk'));
  const rec = S.readRecords(p.id, { type: 'gate' }).records.find((r) => r.recId === c.recId); assert.equal(rec.gate, 'checksums'); assert.equal(rec.writer, 'exec-runner'); assert.equal(S.isWriterAllowed(rec.evidenceType, rec.writer, 'checksums'), true);
  writeFileSync(join(p.root, 'app/build/outputs/apk/release/app-release.apk'), 'tampered'); const c2 = X.runChecksums(S.requireProduct(p.id)); assert.deepEqual([c2.verdict, c2.reason], ['FAIL', 'artifact-changed']);
});
test('a package gate on a mixed run: build -> unit-tests -> package -> checksums with readiness codeVerified pieces', async () => {
  const p = mkProduct(); mode(p, 'ok'); await go(p, 'build'); await go(p, 'unit-tests'); await go(p, 'package'); X.runChecksums(S.requireProduct(p.id));
  const { records, integrity } = S.readRecords(p.id); const rev = records.filter((r) => r.gate === 'checksums').pop().revEnd;
  const rd = F.readiness({ product: S.requireProduct(p.id), integrity, records, rev });
  for (const g of ['build', 'unit-tests', 'package', 'checksums']) assert.equal(rd.gates.find((x) => x.gate === g).status, 'PASS', g);
});

// ---------------------------------------------------------------- CLI
const cli = (args, extra = {}) => run(HOUSE, args, { home: HOME, env: { AI_HOUSE_ROOT: AIH, ...extra } });
test('CLI exec run (foreground): RUN / VERDICT / LOG / RECORD lines, exit 0 on PASS and 1 on FAIL, adhoc explained', () => {
  const p = mkProduct(); mode(p, 'ok');
  let r = cli(['exec', 'run', '--product', p.id, '--gate', 'build', '--claimed-by', 'android-developer']);
  assert.equal(r.code, 0, r.err + r.out); assert.match(r.out, /^RUN R-/m); assert.match(r.out, /VERDICT PASS/); assert.match(r.out, /GATE build EVIDENCE local-build/); assert.match(r.out, /ARTIFACT app\/build\/outputs\/apk\/debug\/app-debug\.apk [a-f0-9]{64}/);
  const m = /^RECORD (\S+) ([0-9a-f]{32})$/m.exec(r.out); assert.ok(m); assert.equal(m[1], /^RUN (\S+)/m.exec(r.out)[1]);
  const rec = S.readRecords(p.id, { type: 'gate' }).records.find((x) => x.recId === m[1]); assert.equal(rec.nonceHash, S.nonceHash(m[2])); assert.equal(rec.claimedBy, 'android-developer');
  mode(p, 'fail'); r = cli(['exec', 'run', '--product', p.id, '--gate', 'build']); assert.equal(r.code, 1); assert.match(r.out, /VERDICT FAIL exit-code/);
  r = cli(['exec', 'run', '--product', p.id, '--gate', 'build', '--', process.execPath, '-e', '0']); assert.equal(r.code, 0); assert.match(r.out, /EVIDENCE adhoc/); assert.match(r.out, /satisfies no gate/);
  r = cli(['exec', 'run', '--product', p.id, '--gate', 'build', '--timeout', '999']); assert.equal(r.code, 1); assert.match(r.err, /180/);
  r = cli(['exec', 'run']); assert.equal(r.code, 2); r = cli(['exec', 'bogus', '--product', p.id]); assert.equal(r.code, 2);
});
test('CLI exec start / status / wait (detached fallback): the runner survives the CLI, the record is written under the id printed by start', { timeout: 90000 }, () => {
  const p = mkProduct(); mode(p, 'short');
  const s = cli(['exec', 'start', '--product', p.id, '--gate', 'build']); assert.equal(s.code, 0, s.err); const id = /^RUN (\S+)/m.exec(s.out)[1]; const m = /^RECORD (\S+) ([0-9a-f]{32})$/m.exec(s.out); assert.equal(m[1], id);
  let st = cli(['exec', 'status', id, '--product', p.id]); assert.ok([0, 4].includes(st.code), st.out + st.err); assert.match(st.out, /STATE (running|starting|done)/);
  const w = cli(['exec', 'wait', id, '--product', p.id, '--max', '60']); assert.equal(w.code, 0, w.out + w.err); assert.match(w.out, /STATE done PASS/);
  const rec = S.readRecords(p.id, { type: 'gate' }).records.find((x) => x.recId === id); assert.equal(rec.verdict, 'PASS'); assert.equal(rec.nonceHash, S.nonceHash(m[2])); assert.equal(rec.evidenceType, 'local-build');
  const fin = X.readRun(p.id, id); assert.equal(fin.state, 'done'); assert.ok(!('nonce' in fin));
  assert.equal(cli(['exec', 'status', 'R-20260101-aaaaaaaa', '--product', p.id]).code, 1);
});
test('CLI exec checksums + the product lock stores the build-definition hash', () => {
  const p = mkProduct(); mode(p, 'ok');
  assert.equal(cli(['exec', 'checksums', '--product', p.id]).code, 1);
  assert.equal(cli(['exec', 'run', '--product', p.id, '--gate', 'package']).code, 0);
  const r = cli(['exec', 'checksums', '--product', p.id]); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /VERDICT PASS/); assert.match(r.out, /RECORD /);
});

// ---------------------------------------------------------------- fix cycle (CR-2, CR-4, CR-8, CR-12, CR-10, S-F3, S-F6, S-F7, CR-3)
const NODE = process.execPath;
test('CR-2 a grandchild that inherited stdout cannot keep the run open: the run ends after the exit grace, the exit code is kept, warning orphan-output-holder', { skip: IS_WIN }, async () => {
  const p = mkProduct({ lock: false });
  const script = "require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},9000)'],{stdio:'inherit',detached:true}).unref();console.log('parent done');process.exit(0)";
  const t0 = Date.now(); const r = await go(p, 'adhoc', [NODE, '-e', script]);
  assert.ok(Date.now() - t0 < 7000, 'ended in ' + (Date.now() - t0) + ' ms');
  assert.equal(r.verdict, 'PASS'); assert.equal(r.exitCode, 0); assert.ok(r.fields.warnings.includes('orphan-output-holder'), JSON.stringify(r.fields.warnings));
  assert.match(readFileSync(join(S.productDir(p.id), r.fields.logRef.path), 'utf8'), /parent done/);
});
test('CR-2 a timeout resolves after the SIGKILL grace even when the command ignores SIGTERM and a grandchild holds the output', { skip: IS_WIN }, async () => {
  const p = mkProduct({ lock: false });
  const script = "process.on('SIGTERM',()=>{});require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},12000)'],{stdio:'inherit',detached:true}).unref();setTimeout(()=>{},30000)";
  const t0 = Date.now(); const r = await go(p, 'adhoc', [NODE, '-e', script], { job: { timeoutMin: 0.03 } });
  assert.equal(r.verdict, 'FAIL'); assert.equal(r.reason, 'timeout'); assert.ok(Date.now() - t0 < 14000, 'ended in ' + (Date.now() - t0) + ' ms');
});
test('CR-4 a record stores the rev mode at start and end; a run file keeps it too', async () => {
  const p = mkProduct(); const r = await go(p, 'adhoc', [NODE, '-e', '0']);
  assert.ok(['git', 'walk'].includes(r.fields.revMode)); assert.equal(r.fields.revModeStart, r.fields.revMode); assert.equal(r.fields.staleDuringRun, false);
  assert.equal(X.readRun(p.id, r.fields.logRef.path.split('/')[1].replace('.log', '')).revMode, r.fields.revMode);
});
test('CR-12 --timeout is a whole number of minutes 1-180 (fractions and junk are refused)', () => {
  for (const bad of ['1.5', '0', '181', 'abc', '-3', '1e1', ' ', '0x10', '30m']) assert.throws(() => X.timeoutMinutes('build', bad), (e) => e.code === 'EXEC_BAD_TIMEOUT', bad);
  assert.equal(X.timeoutMinutes('build', '45'), 45); assert.equal(X.timeoutMinutes('build', 7), 7); assert.equal(X.timeoutMinutes('package'), 60); assert.equal(X.timeoutMinutes('build', '180'), 180);
  const r = run(HOUSE, ['exec', 'run', '--product', 'prd-00000000', '--timeout', '1.5', '--', 'true'], { home: HOME, env: { AI_HOUSE_ROOT: AIH } }); assert.notEqual(r.code, 0);
});
test('CR-8 JUnit: skipped tests do not count, only LEAF suites count, comments are ignored, single quotes work', () => {
  assert.deepEqual(X.parseJUnit('<testsuite name="a" tests="3" skipped="3" failures="0" errors="0"><testcase name="x"><skipped/></testcase></testsuite>'), { tests: 0, failures: 0 });
  assert.deepEqual(X.parseJUnit('<testsuites><testsuite name="all" tests="5" failures="1" errors="0"><testsuite name="A" tests="3" failures="1" errors="0"/><testsuite name="B" tests="2" failures="0" errors="0"/></testsuite></testsuites>'), { tests: 5, failures: 1 });
  assert.deepEqual(X.parseJUnit("<testsuite name='a' tests='4' failures='0'></testsuite>"), { tests: 4, failures: 0 });
  assert.deepEqual(X.parseJUnit('<!-- <testsuite tests="99"> --><testsuite tests="1" failures="0"/>'), { tests: 1, failures: 0 });
  assert.deepEqual(X.parseJUnit('<testsuite tests="2" failures="0" errors="1"/>'), { tests: 2, failures: 1 });
  assert.deepEqual(X.parseJUnit('<testsuites name="x" tests="2" failures="1"></testsuites>'), { tests: 2, failures: 1 }); assert.equal(X.parseJUnit('<nothing/>'), null);
});
test('CR-8 TRX: executed tests count (a run where nothing executed is 0), outcome Failed never passes', () => {
  const c = (a, o = 'Completed') => `<ResultSummary outcome="${o}"><Counters ${a}/></ResultSummary>`;
  assert.deepEqual(X.parseTrx(c('total="3" executed="0" passed="0" failed="0" error="0"')), { tests: 0, failures: 0 });
  assert.deepEqual(X.parseTrx(c('total="3" executed="3" passed="2" failed="1" error="0"', 'Failed')), { tests: 3, failures: 1 });
  assert.deepEqual(X.parseTrx(c("total='2' executed='2' passed='2' failed='0'")), { tests: 2, failures: 0 });
  assert.equal(X.parseTrx(c('total="0" executed="0" failed="0"', 'Failed')).failures, 1);
});
test('CR-8 log summaries: ANSI colours are stripped; a stray "1..2" does not hide a Jest summary', () => {
  assert.deepEqual(X.parseVitest('\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m5 passed\x1b[39m\x1b[22m\x1b[90m (5)\x1b[39m'), { tests: 5, failures: 0 });
  assert.deepEqual(X.parseJest('\x1b[1mTests:\x1b[22m       \x1b[1m\x1b[32m5 passed\x1b[39m\x1b[22m, 5 total'), { tests: 5, failures: 0 });
  assert.deepEqual(X.parseLogSummary('range 1..2\nTests:       1 failed, 4 total'), { tests: 4, failures: 1 });
  assert.deepEqual(X.parseLogSummary('# tests 2\n# pass 1\n# fail 0\n# cancelled 1'), { tests: 2, failures: 1 });
});
test('S-F3 the lost-runner kill checks the process identity first (a reused pid is never killed)', async () => {
  const hb = Date.now() - 120000; const base = { runId: 'R-20261202-aaaaaaaa', pid: 4242, childPid: 4343, argv: ['./gradlew', ':app:x'], hb };
  const cmds = { 4242: NODE + ' /x/house.mjs exec _runner prd-1 R-20261202-aaaaaaaa', 4343: '/bin/sh ./gradlew :app:x' };
  const inspect = (pid) => cmds[pid] || null; const boot = Date.now() - 86400000;
  assert.deepEqual(X.killableLeftovers(base, { inspect, bootMs: boot }), { runner: true, child: true });
  assert.deepEqual(X.killableLeftovers(base, { inspect: () => 'sleep 30', bootMs: boot }), { runner: false, child: false }, 'unrelated command lines');
  assert.deepEqual(X.killableLeftovers({ ...base, runId: 'R-20261202-bbbbbbbb' }, { inspect, bootMs: boot }).runner, false, 'another run id');
  assert.deepEqual(X.killableLeftovers({ ...base, hb: Date.now() - X.LOST_FAR_MS - 5000 }, { inspect, bootMs: boot }), { runner: false, child: false }, 'a heartbeat far older than the limit');
  assert.deepEqual(X.killableLeftovers(base, { inspect, bootMs: Date.now() - 1000 }), { runner: false, child: false }, 'the machine rebooted after the last heartbeat');
  assert.deepEqual(X.killableLeftovers(base, { inspect: () => null, bootMs: boot }), { runner: false, child: false }, 'unknown process');
  if (IS_WIN) return;
  const decoy = spawn('sleep', ['30'], { stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 100));
  try {
    const p = mkProduct({ lock: false }); const runId = 'R-20261202-cccccccc';
    mkdirSync(X.runsDir(p.id), { recursive: true });
    S.writeAtomic(X.runFile(p.id, runId), { runId, nonce: S.newNonce(), productId: p.id, gate: 'adhoc', argv: ['node', 'x'], argvHash: X.argvHash(['node', 'x']), evidenceType: 'adhoc', locked: false, state: 'running', pid: decoy.pid, childPid: decoy.pid, hb });
    const st = X.runStatus(p.id, runId); assert.equal(st.reason, 'runner-lost');
    assert.doesNotThrow(() => process.kill(decoy.pid, 0), 'the unrelated process (same pid) must survive');
  } finally { decoy.kill('SIGKILL'); }
});
test('S-F6 Windows: only gradlew/mvnw are taken from the project folder; other names come from PATH only, never from the project / temp / node_modules / relative entries', () => {
  const have = new Set(['C:\\proj\\gradlew.bat', 'C:\\proj\\dotnet.exe', 'C:\\proj\\bin\\dotnet.exe', 'C:\\tmp\\x\\dotnet.exe', 'C:\\Program Files\\dotnet\\dotnet.exe', 'C:\\proj\\node_modules\\.bin\\npm.cmd', 'C:\\tools\\mvnw.cmd']);
  const exists = (f) => have.has(f); const env = { PATH: 'C:\\proj\\bin;C:\\proj;rel\\dir;C:\\tmp\\x;C:\\proj\\node_modules\\.bin;C:\\Program Files\\dotnet', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  const r = (n) => X.resolveWinBinary(n, { cwd: 'C:\\proj', env, exists, tmpDirs: ['C:\\tmp'] });
  assert.equal(r('gradlew'), 'C:\\proj\\gradlew.bat', 'the project wrapper is found in the product folder');
  assert.equal(r('dotnet'), 'C:\\Program Files\\dotnet\\dotnet.exe', 'a planted dotnet.exe in the project / temp is skipped');
  assert.equal(r('npm'), null, 'a planted npm.cmd under node_modules is not used');
  assert.equal(r('mvnw'), null, 'mvnw is looked up in the product folder only (not on this PATH)');
  assert.equal(X.buildSpawn(['dotnet', 'build'], { platform: 'win32', cwd: 'C:\\proj', env, exists, tmpDirs: ['C:\\tmp'] }).cmd, 'C:\\Program Files\\dotnet\\dotnet.exe');
});
test('S-F7 the detached runner re-derives argv hash, evidence type and the lock from the store and refuses a job file that disagrees', () => {
  const p = mkProduct(); const job = X.prepareRun(p, { gate: 'build' }); assert.equal(job.evidenceType, 'local-build');
  const ok = X.verifiedJob(structuredClone(job), p); assert.equal(ok.runId, job.runId); assert.equal(ok.nonce, job.nonce); assert.equal(ok.argvHash, job.argvHash);
  const bad = (patch) => assert.throws(() => X.verifiedJob({ ...structuredClone(job), ...patch }, p), (e) => e.code === 'EXEC_JOB_REFUSED');
  bad({ argvHash: 'f'.repeat(64) }); bad({ productId: 'prd-ffffffff' });
  bad({ argv: ['node', '-e', 'process.exit(0)'] }); // same gate + other argv but still claiming locked / the old hash
  const adhoc = X.prepareRun(p, { gate: 'adhoc', argv: ['node', '-e', '0'] });
  assert.equal(X.verifiedJob({ ...structuredClone(adhoc), gate: 'build' }, p).evidenceType, 'adhoc', 'another argv under a gate stays adhoc - it satisfies nothing');
  assert.throws(() => X.verifiedJob({ ...structuredClone(adhoc), evidenceType: 'local-build', locked: true }, p), (e) => e.code === 'EXEC_JOB_REFUSED');
});
test('CR-10 checksums of a cross-built package count: cross-build may satisfy checksums and the record keeps the honest type', () => {
  assert.equal(S.isWriterAllowed('cross-build', 'exec-runner', 'checksums'), true); assert.equal(S.isWriterAllowed('cross-build', 'exec-runner', 'visual-qa'), false);
  const p = mkProduct(); mkdirSync(join(p.root, 'out'), { recursive: true }); writeFileSync(join(p.root, 'out', 'app.exe'), 'EXE');
  S.appendRecord(p.id, { type: 'gate', gate: 'package', verdict: 'PASS', evidenceType: 'cross-build', writer: 'exec-runner', artifacts: [{ path: 'out/app.exe', sha256: sha('EXE'), bytes: 3, producedThisRun: true }], revStart: 'x', revEnd: 'x' });
  const r = X.runChecksums(S.requireProduct(p.id)); assert.equal(r.verdict, 'PASS');
  const rec = S.readRecords(p.id, { type: 'gate' }).records.filter((x) => x.gate === 'checksums').pop(); assert.equal(rec.evidenceType, 'cross-build');
  assert.ok(F.chosenRecords(S.readRecords(p.id).records).some((x) => x.gate === 'checksums'), 'readiness judges it');
});
test('CR-3 the run file exists with a heartbeat before the rev is computed, and the finished run keeps state/rev info', async () => {
  const p = mkProduct(); const r = await go(p, 'adhoc', [NODE, '-e', '0']); const run = X.readRun(p.id, r.record.recId);
  assert.equal(run.state, 'done'); assert.ok(run.hb > 0); assert.equal(typeof run.revStart, 'string');
});
test('CR-15 the build-definition skip list and the rev exclude names come from one list', async () => {
  const R = await import('../ai-house/lib/rev.mjs'); const p = mkProduct(); mkdirSync(join(p.root, 'dist'), { recursive: true }); writeFileSync(join(p.root, 'dist', 'package.json'), '{}');
  assert.ok(!X.buildDefFiles(p.root).includes('dist/package.json')); assert.ok(R.EXCL.includes('dist'));
});

// ---------------------------------------------------------------- last round (CR M-1, SEC N1, SEC L4)
test('CR M-1 log parsers do not count skipped / todo tests as run (an all-skipped suite is no-tests-ran)', () => {
  assert.deepEqual(X.parseJest('Tests:       3 skipped, 3 total'), { tests: 0, failures: 0 });
  assert.deepEqual(X.parseJest('Tests:       1 failed, 2 skipped, 1 todo, 5 passed, 9 total'), { tests: 6, failures: 1 });
  assert.deepEqual(X.parseTap('# tests 4\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 3\n# todo 0'), { tests: 1, failures: 0 });
  assert.deepEqual(X.parseTap('ℹ tests 3\nℹ pass 0\nℹ fail 0\nℹ skipped 1\nℹ todo 2'), { tests: 0, failures: 0 });
  assert.deepEqual(X.parseVitest(' Tests  2 failed | 5 passed | 1 skipped | 1 todo (9)'), { tests: 7, failures: 2 });
  assert.deepEqual(X.parseVitest(' Tests  3 skipped (3)'), { tests: 0, failures: 0 });
  const ev = X.evaluateSuccess({ gate: 'unit-tests', entry: { report: 'jest' }, dir: HOME, startMs: 0, exitCode: 0, logTail: 'Tests:       3 skipped, 3 total' });
  assert.equal(ev.verdict, 'FAIL'); assert.equal(ev.reason, 'no-tests-ran');
});
test('SEC N1 killTree: groupOnly never kills on Windows and on POSIX kills only the process group (no per-pid fallback)', { skip: IS_WIN }, async () => {
  assert.equal(X.killTree(4242, { platform: 'win32', groupOnly: true, env: { SystemRoot: 'C:\\nonexistent' } }), false, 'win32: nothing is killed');
  const victim = spawn('sleep', ['20'], { stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 100)); // NOT a group leader: -pid has no group
  try { assert.equal(X.killTree(victim.pid, { groupOnly: true }), false); assert.doesNotThrow(() => process.kill(victim.pid, 0), 'no per-pid fallback'); } finally { victim.kill('SIGKILL'); }
  const leader = spawn('sleep', ['20'], { stdio: 'ignore', detached: true }); await new Promise((r) => setTimeout(r, 100));
  assert.equal(X.killTree(leader.pid, { groupOnly: true, signal: 'SIGKILL' }), true); await new Promise((r) => leader.on('close', r));
});
test('SEC L4 artifacts are hashed by streaming: a file above 2 GB gets its hash and is never treated as vanished', { skip: IS_WIN }, async () => {
  const { truncateSync } = await import('node:fs'); const d = join(HOME, 'bigart'); mkdirSync(d, { recursive: true }); const f = join(d, 'big.apk'); writeFileSync(f, ''); truncateSync(f, 2 * 1024 ** 3 + 4096);
  const e = X.fileEntry(d, 'big.apk'); assert.match(e.sha256, /^[a-f0-9]{64}$/); assert.equal(e.bytes, 2 * 1024 ** 3 + 4096);
  writeFileSync(join(d, 'small.txt'), 'abc'); assert.equal(X.fileEntry(d, 'small.txt').sha256, sha('abc'));
  rmSync(f);
});
