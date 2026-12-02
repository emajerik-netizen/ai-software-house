// AI Software House - exec runner (Extension 4, slice P1c, plan 3.1-3.4). The only writer of local-build / cross-build / adhoc evidence.
// Spawns WITHOUT a shell. The argv must be exactly the locked argv of the gate, otherwise the run is recorded as `adhoc` and satisfies nothing.
// Windows .cmd/.bat go through the absolute command interpreter with strict quoting (unsafe characters are refused, never escaped).
// Output is redacted while it streams (lib/redact.mjs): the full log (at most 5 MB) goes to <product>/evidence/<runId>.log, 256 KB of it is kept as the display tail.
// A run records revStart, revEnd and the rev mode (lib/rev.mjs); a heartbeat file runs/<runId>.json is rewritten every 10 s - also while the rev, the globs and the
// build-definition hash are computed (no heartbeat for 60 s = runner-lost; the lost-runner kill first checks that the pid still is OUR runner).
import { spawn, spawnSync } from 'node:child_process';
import { uptime, tmpdir } from 'node:os';
import { mkdirSync, openSync, writeSync, closeSync, readFileSync, statSync, lstatSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve as presolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
import * as S from './factory-store.mjs';
import { LogRedactor, redactArgv, redactNote } from './redact.mjs';
import { computeRev, globToRe, hashFile, EXCL } from './rev.mjs';
import { pathApi, comSpec, taskkillArgs, taskkillPath, unsafeEmbeddedChars, isInside, pathKey } from './platform.mjs';

export const HEARTBEAT_MS = 10000;
export const LOST_MS = 60000;
export const MAX_LOG_BYTES = 5 * 1024 * 1024;
export const TAIL_BYTES = 256 * 1024;
export const MAX_TIMEOUT_MIN = 180;
export const GATE_TIMEOUT_MIN = { build: 30, 'unit-tests': 30, package: 60 };
const MTIME_SLACK_MS = 2000; // file systems with 1-2 s timestamp granularity
export const KILL_GRACE_MS = 5000; // SIGTERM -> SIGKILL
export const STREAM_GRACE_MS = 3000; // after the process exited (or was killed): how long an inherited stdout/stderr may stay open
export const LOST_FAR_MS = 10 * LOST_MS; // a heartbeat this old: the pid has probably been reused, never kill it
const tmpdirSafe = () => { try { return tmpdir(); } catch { return ''; } };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const err = (code, message, vars) => new S.StoreError(code, message, vars);

export function timeoutMinutes(gate, requested) {
  const def = GATE_TIMEOUT_MIN[gate] ?? 30;
  if (requested == null) return def;
  if (!/^\d{1,4}$/.test(String(requested).trim())) throw err('EXEC_BAD_TIMEOUT', 'the timeout must be a whole number of minutes between 1 and 180', {});
  const n = Number(requested);
  if (n < 1 || n > MAX_TIMEOUT_MIN) throw err('EXEC_BAD_TIMEOUT', 'the timeout must be a whole number of minutes between 1 and 180', {});
  return n;
}
export const argvHash = (argv) => sha256(S.canonical(argv));
export const sameArgv = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

// ---------- spawning without a shell (pure given the platform, env and an `exists` function) ----------
const WIN_UNSAFE = /[%!^&|<>"\r\n\0]/; // the cmd.exe set; platform.mjs unsafeEmbeddedChars covers the quote / backtick / $ part
export const unsafeWinArg = (a) => WIN_UNSAFE.test(String(a)) || unsafeEmbeddedChars(a, 'win32') !== null;
export function quoteWinArg(a) { const s = String(a); if (unsafeWinArg(s)) return null; return `"${s}"`; }
// find argv[0] on Windows: a path (absolute, or relative to cwd), or a bare name. Only the project's own wrappers (gradlew, mvnw) are looked up in the
// product folder first; every other bare name is looked up on PATH only, skipping relative entries and entries inside the product folder, node_modules or a temp folder
// (so a planted dotnet.exe / npm.cmd in the project is never run). Extension by PATHEXT.
const WRAPPER_RE = /^(?:gradlew|mvnw)(?:\.(?:bat|cmd))?$/i;
export function resolveWinBinary(name, { cwd, env = process.env, exists = existsSync, tmpDirs = [] } = {}) {
  const api = pathApi('win32'); const exts = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const hasExt = /\.[A-Za-z0-9]{1,5}$/.test(name);
  const tryBase = (base) => { if (hasExt && exists(base)) return base; for (const e of exts) if (exists(base + e.toLowerCase()) ) return base + e.toLowerCase(); for (const e of exts) if (exists(base + e)) return base + e; return null; };
  if (/[\\/]/.test(name) || api.isAbsolute(name)) return tryBase(api.resolve(cwd || '.', name));
  if (cwd && WRAPPER_RE.test(name)) { const hit = tryBase(api.join(cwd, name)); if (hit) return hit; }
  const bad = (d) => (cwd && (pathKey(d, 'win32') === pathKey(cwd, 'win32') || isInside(cwd, d, 'win32'))) || tmpDirs.some((t) => pathKey(d, 'win32') === pathKey(t, 'win32') || isInside(t, d, 'win32')) || api.resolve(d).toLowerCase().split(/[\\/]/).includes('node_modules');
  for (const d of (env.Path ?? env.PATH ?? '').split(';').filter(Boolean)) { const dir = d.replace(/^"(.*)"$/, '$1'); if (!/^([A-Za-z]:[\\/]|\\\\)/.test(dir) || bad(dir)) continue; const h = tryBase(api.join(dir, name)); if (h) return h; }
  return null;
}
// -> { cmd, args, windowsVerbatimArguments } | { refused: 'unsafe-char'|'not-found' }
export function buildSpawn(argv, { platform = process.platform, cwd, env = process.env, exists = existsSync, tmpDirs } = {}) {
  if (!Array.isArray(argv) || !argv.length) return { refused: 'not-found' };
  if (platform !== 'win32') {
    const first = argv[0]; const cmd = first.includes('/') ? pathApi('linux').resolve(cwd || '.', first) : first;
    return { cmd, args: argv.slice(1), windowsVerbatimArguments: false };
  }
  const full = resolveWinBinary(argv[0], { cwd, env, exists, tmpDirs: tmpDirs || [tmpdirSafe()] }); if (!full) return { refused: 'not-found' };
  if (/\.(cmd|bat)$/i.test(full)) {
    const quoted = [full, ...argv.slice(1)].map(quoteWinArg); if (quoted.some((x) => x === null)) return { refused: 'unsafe-char' };
    return { cmd: comSpec(env), args: ['/d', '/s', '/c', `"${quoted.join(' ')}"`], windowsVerbatimArguments: true };
  }
  if (argv.some(unsafeWinArg)) return { refused: 'unsafe-char' };
  return { cmd: full, args: argv.slice(1), windowsVerbatimArguments: false };
}
// groupOnly (after the process has exited, its pid may be reused): POSIX kills only the process GROUP (-pid), with no per-pid fallback; Windows kills nothing.
export function killTree(pid, { platform = process.platform, signal = 'SIGTERM', env = process.env, groupOnly = false } = {}) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  if (groupOnly) { if (platform === 'win32') return false; try { process.kill(-pid, signal); return true; } catch { return false; } }
  try {
    if (platform === 'win32') { spawnSync(taskkillPath(env), taskkillArgs(pid), { windowsHide: true, stdio: 'ignore', timeout: 15000 }); return true; }
    process.kill(-pid, signal); return true; // the child runs in its own process group
  } catch { try { process.kill(pid, signal); return true; } catch { return false; } }
}

// ---------- globbing + report parsers ----------
export function globFiles(base, pattern, { limit = 30000, beat } = {}) {
  const segs = String(pattern).replace(/\\/g, '/').split('/').filter(Boolean); const out = new Set(); let visited = 0;
  const rec = (abs, rel, i) => {
    if (visited > limit || i >= segs.length) return;
    const seg = segs[i]; let ents; try { ents = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    if (seg === '**') { rec(abs, rel, i + 1); for (const e of ents) if (e.isDirectory() && e.name !== '.git' && e.name !== 'node_modules') { visited++; if (beat && visited % 500 === 0) beat(); rec(join(abs, e.name), rel + e.name + '/', i); } return; }
    const re = globToRe(seg); const last = i === segs.length - 1;
    for (const e of ents) { visited++; if (beat && visited % 500 === 0) beat(); if (!re.test(e.name)) continue; if (last) { if (e.isFile()) out.add(rel + e.name); } else if (e.isDirectory()) rec(join(abs, e.name), rel + e.name + '/', i + 1); }
  };
  rec(base, '', 0);
  return [...out].sort();
}
const num = (s) => (s == null ? 0 : Number(s));
const stripXml = (x) => String(x).replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
const attrOf = (tag, name) => { const m = new RegExp('\\b' + name + '\\s*=\\s*(["\'])(\\d+)\\1').exec(tag); return m ? Number(m[2]) : null; };
const stripAnsi = (x) => String(x).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
// JUnit XML: only LEAF suites count (a parent suite repeats its children), skipped tests are not "tests that ran"; XML comments / CDATA are ignored; both quote styles work
export function parseJUnit(xml) {
  const text = stripXml(xml);
  const stack = []; let tests = 0; let failures = 0; let any = false;
  const leaf = (tag) => { const t = attrOf(tag, 'tests'); if (t == null) return; any = true; tests += Math.max(0, t - num(attrOf(tag, 'skipped')) - num(attrOf(tag, 'disabled'))); failures += num(attrOf(tag, 'failures')) + num(attrOf(tag, 'errors')); };
  const re = /<testsuite\b[^>]*>|<\/testsuite\s*>/g; let m;
  while ((m = re.exec(text))) {
    if (m[0].startsWith('</')) { const top = stack.pop(); if (top && !top.child) leaf(top.tag); continue; }
    if (stack.length) stack[stack.length - 1].child = true;
    if (/\/\s*>$/.test(m[0])) leaf(m[0]); else stack.push({ tag: m[0], child: false });
  }
  if (any) return { tests, failures };
  const suites = /<testsuites\b[^>]*>/.exec(text);
  if (suites && attrOf(suites[0], 'tests') != null) return { tests: Math.max(0, attrOf(suites[0], 'tests') - num(attrOf(suites[0], 'skipped'))), failures: num(attrOf(suites[0], 'failures')) + num(attrOf(suites[0], 'errors')) };
  return null;
}
// TRX: the tests that were EXECUTED count (a not-executed run is "no tests ran"); a run with outcome Failed never passes
export function parseTrx(xml) {
  const text = stripXml(xml); const m = /<Counters\b[^>]*>/.exec(text); if (!m) return null;
  const executed = attrOf(m[0], 'executed'); const total = attrOf(m[0], 'total'); const tests = executed != null ? executed : total; if (tests == null) return null;
  let failures = num(attrOf(m[0], 'failed')) + num(attrOf(m[0], 'error')) + num(attrOf(m[0], 'timeout')) + num(attrOf(m[0], 'aborted'));
  if (/<ResultSummary\b[^>]*\boutcome\s*=\s*(["'])Failed\1/i.test(text) && failures === 0) failures = 1;
  return { tests, failures };
}
// node --test / TAP: "# tests 12" + "# fail 0" (or the "ℹ tests 12" spec reporter); the TAP plan "1..N" with "not ok" lines is the fallback
function tapCounts(text) {
  const s = stripAnsi(text); const get = (k) => { const re = new RegExp('^\\s*(?:#|ℹ)\\s+' + k + '\\s+(\\d+)\\s*$', 'gm'); let m; let v = null; while ((m = re.exec(s))) v = Number(m[1]); return v; };
  const tests = get('tests'); // skipped / todo tests did not run: an all-skipped suite must end in no-tests-ran
  return tests != null ? { tests: Math.max(0, tests - num(get('skipped')) - num(get('todo'))), failures: num(get('fail')) + num(get('cancelled')) } : null;
}
function tapPlan(text) {
  const s = stripAnsi(text); const plan = /^\s*1\.\.(\d+)\s*$/m.exec(s); if (!plan) return null;
  return { tests: Number(plan[1]), failures: (s.match(/^not ok\b/gm) || []).length };
}
export const parseTap = (text) => tapCounts(text) || tapPlan(text);
export function parseJest(text) {
  const m = /^\s*Tests:\s+(.*)$/m.exec(stripAnsi(text)); if (!m) return null;
  const t = /(\d+) total/.exec(m[1]); if (!t) return null; const f = /(\d+) failed/.exec(m[1]); const sk = /(\d+) skipped/.exec(m[1]); const td = /(\d+) todo/.exec(m[1]);
  return { tests: Math.max(0, Number(t[1]) - (sk ? Number(sk[1]) : 0) - (td ? Number(td[1]) : 0)), failures: f ? Number(f[1]) : 0 };
}
export function parseVitest(text) {
  const m = /^\s*Tests\s+(.*?)\((\d+)\)\s*$/m.exec(stripAnsi(text)); if (!m) return null;
  const f = /(\d+) failed/.exec(m[1]); const sk = /(\d+) skipped/.exec(m[1]); const td = /(\d+) todo/.exec(m[1]);
  return { tests: Math.max(0, Number(m[2]) - (sk ? Number(sk[1]) : 0) - (td ? Number(td[1]) : 0)), failures: f ? Number(f[1]) : 0 };
}
export const parseLogSummary = (text) => tapCounts(text) || parseJest(text) || parseVitest(text) || tapPlan(text);
export const REPORT_FILE_PARSERS = { 'junit-xml': parseJUnit, trx: parseTrx };
export const REPORT_LOG_TYPES = ['tap', 'node-test', 'jest', 'vitest', 'log'];

// streamed hash: any size works (readFileSync would fail above 2 GB and the caller would treat the file as vanished)
export function fileEntry(base, rel) {
  const full = join(base, ...rel.split('/')); const st = lstatSync(full);
  if (!st.isFile()) return null;
  return { path: rel, sha256: hashFile(full, st.size), bytes: st.size, mtimeMs: st.mtimeMs };
}

// -> { verdict: 'PASS'|'FAIL', reason?, artifacts?, report?, testCount?, warnings[] }   (plan 3.2) - pure over the file system
export function evaluateSuccess({ gate, entry, dir, startMs, exitCode, logTail, beat }) {
  const warnings = []; const res = { verdict: 'PASS', warnings };
  if (exitCode !== 0) return { verdict: 'FAIL', reason: 'exit-code', warnings };
  if (gate === 'build' || gate === 'package') {
    const globs = (entry && entry.artifacts) || [];
    if (!globs.length) { warnings.push('no-artifact-check'); return res; }
    const arts = [];
    for (const g of globs) for (const rel of globFiles(dir, g, { beat })) { try { const e = fileEntry(dir, rel); if (e) arts.push(e); } catch { /* vanished */ } }
    const uniq = [...new Map(arts.map((a) => [a.path, a])).values()].slice(0, 50);
    if (!uniq.length) return { verdict: 'FAIL', reason: 'no-artifact', warnings };
    res.artifacts = uniq.map(({ path, sha256: h, bytes, mtimeMs }) => ({ path, sha256: h, bytes, producedThisRun: mtimeMs >= startMs - MTIME_SLACK_MS }));
    return res;
  }
  if (gate === 'unit-tests') {
    const type = entry && entry.report;
    if (!type || type === 'none') { warnings.push('no-report-parser'); res.testCount = null; return res; }
    let sum = null; let reportRef = null;
    if (REPORT_FILE_PARSERS[type]) {
      const found = []; let stale = 0; let bad = 0;
      for (const g of (entry.reports || [])) for (const rel of globFiles(dir, g, { beat })) { try { const e = fileEntry(dir, rel); if (!e) continue; if (e.mtimeMs < startMs - MTIME_SLACK_MS) { stale++; continue; } const p = REPORT_FILE_PARSERS[type](readFileSync(join(dir, ...rel.split('/')), 'utf8')); if (!p) { bad++; continue; } found.push({ e, p }); } catch { bad++; } }
      if (!found.length) return { verdict: 'FAIL', reason: 'no-report', detail: bad ? 'unparseable' : stale ? 'stale' : 'missing', warnings };
      sum = found.reduce((a, f) => ({ tests: a.tests + f.p.tests, failures: a.failures + f.p.failures }), { tests: 0, failures: 0 });
      reportRef = { path: found[0].e.path, sha256: found[0].e.sha256, count: found.length };
    } else if (REPORT_LOG_TYPES.includes(type)) {
      sum = parseLogSummary(logTail || '');
      if (!sum) return { verdict: 'FAIL', reason: 'no-report', detail: 'unparseable', warnings };
      reportRef = { path: 'log', sha256: sha256(logTail || ''), count: 1 };
    } else { warnings.push('no-report-parser'); res.testCount = null; return res; }
    res.testCount = sum.tests; res.report = reportRef;
    if (sum.tests === 0) return { ...res, verdict: 'FAIL', reason: 'no-tests-ran' };
    if (sum.failures > 0) return { ...res, verdict: 'FAIL', reason: 'tests-failed', failures: sum.failures };
    return res;
  }
  return res;
}

// ---------- locating the profile entry and the evidence type of a run ----------
export function profileEntryFor(product, gate, argv) {
  const d = S.loadDivisions(); let first = null;
  for (const id of S.productDivisionIds(product)) {
    const e = d.divisions[id]?.profile?.[gate]; if (!e) continue;
    if (argv && S.profileArgvs(e).some((p) => sameArgv(p, argv))) return { entry: e, division: id };
    if (!first) first = { entry: e, division: id };
  }
  return first || { entry: null, division: null };
}
export function evidenceTypeFor(product, gate, argv, platform = process.platform) {
  const locked = product.commandsLocked && product.commandsLocked[gate];
  if (!locked || !sameArgv(locked, argv)) return 'adhoc';
  const { division } = profileEntryFor(product, gate, argv);
  const local = division && S.loadDivisions().divisions[division]?.evidenceLocal?.[platform];
  return Array.isArray(local) && !local.includes('local-build') ? 'cross-build' : 'local-build';
}

// ---------- files of a run ----------
export const runsDir = (id) => join(S.productDir(id), 'runs');
export const evidenceDir = (id) => join(S.productDir(id), 'evidence');
export const runFile = (id, runId) => join(runsDir(id), runId + '.json');
export const RUN_ID_RE = S.REC_ID_RE;
export function readRun(productId, runId) {
  if (!RUN_ID_RE.test(String(runId))) throw err('EXEC_BAD_RUN', 'invalid run id', {});
  try { return JSON.parse(readFileSync(runFile(productId, runId), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; return null; }
}
const writeRun = (productId, job) => S.writeAtomic(runFile(productId, job.runId), job);

export function productDirOf(product) {
  const real = product.productPath === '.' ? product.root : join(product.root, ...product.productPath.split('/'));
  try { if (!statSync(real).isDirectory()) throw new Error('x'); } catch { throw err('EXEC_NO_DIR', 'the product folder does not exist', {}); }
  return real;
}

// Validates and classifies a run request -> a job (plain JSON, persisted for the detached runner). Throws StoreError.
export function prepareRun(product, { gate, argv, timeoutMin, claimedBy, platform = process.platform } = {}) {
  if (product.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id: product.id });
  const g = gate == null || gate === '' ? 'adhoc' : String(gate);
  if (g !== 'adhoc' && !S.loadGates().gates[g]) throw err('UNKNOWN_GATE', 'unknown gate', { gate: g.slice(0, 30) });
  let use = argv;
  if ((!use || !use.length) && g !== 'adhoc') use = product.commandsLocked && product.commandsLocked[g] ? [...product.commandsLocked[g]] : null; // no argv: the locked command of the gate
  if (!Array.isArray(use) || !use.length) throw err('EXEC_NO_COMMAND', 'there is no command to run (give it after --, or lock the commands first)', {});
  if (use.length > 64 || use.some((a) => typeof a !== 'string' || !a || a.length > 1000 || /[\u0000\r\n]/.test(a))) throw err('EXEC_BAD_ARGV', 'argv must be 1-64 non-empty single-line strings', {});
  const dir = productDirOf(product);
  const evidenceType = g === 'adhoc' ? 'adhoc' : evidenceTypeFor(product, g, use, platform);
  const { entry } = evidenceType === 'adhoc' ? { entry: null } : profileEntryFor(product, g, use);
  return {
    runId: S.newRecId(), nonce: S.newNonce(), productId: product.id, gate: g, argv: use, argvHash: argvHash(use), evidenceType, locked: evidenceType !== 'adhoc',
    timeoutMin: timeoutMinutes(g, timeoutMin), claimedBy: claimedBy ? String(claimedBy).replace(/[^\w.-]/g, '').slice(0, 60) : null, cwd: dir,
    revExclude: S.revExcludeOf(product), profile: entry ? { artifacts: entry.artifacts || [], report: entry.report || null, reports: entry.reports || [] } : null,
    lockedBuildDefHash: product.buildDefHash || null, state: 'created', createdAt: new Date().toISOString(),
  };
}

// ---------- executing ----------
class Sink { // redacted full log (<= 5 MB) + display tail (256 KB)
  constructor(file) { this.fd = openSync(file, 'w', 0o600); this.bytes = 0; this.truncated = false; this.tail = ''; this.hash = createHash('sha256'); this.file = file; this.r = [new LogRedactor(), new LogRedactor()]; }
  _put(s) {
    if (!s) return; this.tail = (this.tail + s).slice(-TAIL_BYTES);
    if (this.truncated) return;
    const b = Buffer.from(s, 'utf8'); const room = MAX_LOG_BYTES - this.bytes;
    if (b.length > room) { const cut = b.subarray(0, Math.max(0, room)); if (cut.length) { writeSync(this.fd, cut); this.hash.update(cut); this.bytes += cut.length; } const m = Buffer.from('\n[log truncated at 5 MB]\n'); writeSync(this.fd, m); this.hash.update(m); this.bytes += m.length; this.truncated = true; return; }
    writeSync(this.fd, b); this.hash.update(b); this.bytes += b.length;
  }
  write(i, chunk) { this._put(this.r[i].write(chunk)); }
  close() { this._put(this.r[0].end()); this._put(this.r[1].end()); try { closeSync(this.fd); } catch { /* ignore */ } return { bytes: this.bytes, sha256: this.hash.digest('hex'), truncated: this.truncated }; }
}

// Runs one prepared job to the end and writes the final chain record under the id runId. -> { record, verdict, reason, tail, exitCode }
// opts: { heartbeatMs, platform, env, installSignals }
// The run ends when the process EXITS (plus a short grace for its output streams): a grandchild that inherited stdout/stderr and outlives the command
// cannot keep the run open - its streams are destroyed, the exit code is kept and the warning `orphan-output-holder` is recorded. After a timeout the run
// ends after the SIGKILL grace for the same reason. The heartbeat is kept alive while the rev, the globs and the build-definition hash are computed.
export async function executeRun(job, opts = {}) {
  const platform = opts.platform || process.platform; const env = opts.env || process.env; const hbMs = opts.heartbeatMs || HEARTBEAT_MS;
  const product = S.requireProduct(job.productId);
  mkdirSync(runsDir(job.productId), { recursive: true, mode: 0o700 }); mkdirSync(evidenceDir(job.productId), { recursive: true, mode: 0o700 });
  const startMs = Date.now(); const startedAt = new Date(startMs).toISOString();
  const revCfg = { root: product.root, productPath: product.productPath, revExclude: job.revExclude || [] };
  const sink = new Sink(join(evidenceDir(job.productId), job.runId + '.log'));
  const state = { ...job, state: 'running', startedAt, pid: process.pid, childPid: null, hb: Date.now(), revStart: null };
  writeRun(job.productId, state); // the heartbeat file exists BEFORE the (possibly slow) rev computation
  const beatNow = () => { state.hb = Date.now(); try { writeRun(job.productId, state); } catch { /* disk hiccup: the next beat retries */ } };
  const pulse = () => { if (Date.now() - state.hb >= Math.min(hbMs, 5000)) beatNow(); }; // called from the synchronous loops
  const hb = setInterval(beatNow, hbMs); hb.unref?.();
  try {
  const rev0 = computeRev({ ...revCfg, beat: pulse }); state.revStart = rev0.rev; state.revMode = rev0.mode; beatNow();
  if (!opts.detached) S.emitEvent('exec.started', { gate: job.gate, evidenceType: job.evidenceType }); // a detached run was announced by `exec start`
  let timedOut = false; let interrupted = false; let spawnFail = null; let exitCode = null; let signal = null; const warnings = [];
  const sp = buildSpawn(job.argv, { platform, cwd: job.cwd, env });
  let child = null;
  if (sp.refused) spawnFail = sp.refused === 'unsafe-char' ? 'unsafe-char' : 'command-not-found';
  else {
    await new Promise((done) => {
      let settled = false; let exited = false; let graceT = null; let hardT = null; let tm = null;
      const settle = () => { if (settled) return; settled = true; clearTimeout(graceT); clearTimeout(hardT); clearTimeout(tm); done(); };
      const orphan = () => { if (settled) return; warnings.push('orphan-output-holder'); try { child.stdout.destroy(); child.stderr.destroy(); } catch { /* ignore */ } killTree(child.pid, { platform, signal: 'SIGKILL', env, groupOnly: true }); settle(); };
      try { child = spawn(sp.cmd, sp.args, { cwd: job.cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], detached: platform !== 'win32', windowsHide: true, windowsVerbatimArguments: sp.windowsVerbatimArguments }); }
      catch (e) { spawnFail = e.code === 'ENOENT' ? 'command-not-found' : 'spawn-failed'; return done(); }
      state.childPid = child.pid; beatNow();
      const feed = (i) => (c) => { sink.write(i, c); };
      child.stdout.on('data', feed(0)); child.stderr.on('data', feed(1));
      child.on('error', (e) => { spawnFail = e.code === 'ENOENT' ? 'command-not-found' : 'spawn-failed'; settle(); });
      child.on('exit', (code, sig) => { exited = true; exitCode = code; signal = sig; graceT = setTimeout(orphan, STREAM_GRACE_MS); });
      child.on('close', (code, sig) => { if (!exited) { exitCode = code; signal = sig; } settle(); });
      const kill = () => { killTree(child.pid, { platform, env }); const t = setTimeout(() => killTree(child.pid, { platform, signal: 'SIGKILL', env, groupOnly: true }), KILL_GRACE_MS); t.unref?.(); clearTimeout(hardT); hardT = setTimeout(orphan, KILL_GRACE_MS + STREAM_GRACE_MS); hardT.unref?.(); };
      tm = setTimeout(() => { timedOut = true; kill(); }, job.timeoutMin * 60000); tm.unref?.();
      if (opts.installSignals) for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => { interrupted = true; kill(); });
    });
  }
  const log = sink.close(); const durationMs = Date.now() - startMs;
  const rev1 = computeRev({ ...revCfg, beat: pulse });
  let ev;
  if (spawnFail) ev = { verdict: 'FAIL', reason: spawnFail, warnings: [] };
  else if (timedOut) ev = { verdict: 'FAIL', reason: 'timeout', warnings: [] };
  else if (interrupted) ev = { verdict: 'FAIL', reason: 'interrupted', warnings: [] };
  else if (job.evidenceType === 'adhoc') ev = { verdict: exitCode === 0 ? 'PASS' : 'FAIL', reason: exitCode === 0 ? undefined : 'exit-code', warnings: [] };
  else ev = evaluateSuccess({ gate: job.gate, entry: job.profile, dir: job.cwd, startMs, exitCode, logTail: sink.tail, beat: pulse });
  const buildDefNow = job.locked ? currentBuildDef(product, { beat: pulse }).hash : null;
  const sameMode = rev0.mode === rev1.mode;
  const fields = {
    type: 'gate', gate: job.gate, verdict: ev.verdict, ...(ev.reason ? { reason: ev.reason } : {}), ...(ev.detail ? { detail: ev.detail } : {}), evidenceType: job.evidenceType, writer: 'exec-runner',
    revStart: rev0.rev, revEnd: rev1.rev, revModeStart: rev0.mode, revMode: rev1.mode, staleDuringRun: sameMode && rev0.rev !== rev1.rev, argv: redactArgv(job.argv), argvHash: job.argvHash, locked: job.locked, exitCode, ...(signal ? { signal } : {}), durationMs, startedAt, host: platform,
    ...(ev.testCount !== undefined ? { testCount: ev.testCount } : {}), ...(ev.report ? { report: ev.report } : {}), ...(ev.artifacts ? { artifacts: ev.artifacts } : {}), ...(ev.failures != null ? { failures: ev.failures } : {}),
    logRef: { path: 'evidence/' + job.runId + '.log', sha256: log.sha256, bytes: log.bytes, truncated: log.truncated }, ...(job.locked ? { buildDefHash: buildDefNow, lockedBuildDefHash: job.lockedBuildDefHash } : {}),
    claimedBy: job.claimedBy || null, warnings: [...ev.warnings, ...warnings], note: redactNote(job.note || ''),
  };
  let record = null; let appendError = null;
  try { record = S.appendRecord(job.productId, fields, { recId: job.runId, nonce: job.nonce }).record; }
  catch (e) { if (e instanceof S.StoreError && e.code === 'DUPLICATE_RECORD') record = S.readRecords(job.productId).records.find((r) => r.recId === job.runId) || null; else appendError = e; }
  S.emitEvent('exec.completed', { verdict: ev.verdict, reason: ev.reason || null, gate: job.gate, evidenceType: job.evidenceType, durationMs });
  const fin = { ...state, state: 'done', hb: Date.now(), finishedAt: new Date().toISOString(), verdict: ev.verdict, reason: ev.reason || null, exitCode, argv: fields.argv, nonce: undefined };
  try { writeRun(job.productId, fin); } catch { /* the chain record is the truth */ }
  if (appendError) throw appendError;
  return { record, verdict: ev.verdict, reason: ev.reason || null, exitCode, tail: sink.tail, fields };
  } finally { clearInterval(hb); }
}

// The detached runner re-derives everything that decides what the run MEANS (argv hash, evidence type, locked flag, cwd, profile, rev excludes) from the
// store and refuses a job file that disagrees - the run file is only a transport for runId / nonce / argv (S-F7).
export function verifiedJob(job, product) {
  if (!job || typeof job !== 'object' || job.productId !== product.id || !Array.isArray(job.argv)) throw err('EXEC_JOB_REFUSED', 'the job file is not valid', {});
  const fresh = prepareRun(product, { gate: job.gate, argv: job.argv, timeoutMin: job.timeoutMin, claimedBy: job.claimedBy });
  if (fresh.argvHash !== job.argvHash || fresh.evidenceType !== job.evidenceType || fresh.locked !== !!job.locked) throw err('EXEC_JOB_REFUSED', 'the job file does not match what the store allows for this command', {});
  return { ...fresh, runId: job.runId, nonce: job.nonce, createdAt: job.createdAt, state: job.state, note: undefined };
}

// ---------- build-definition hash (plan 3.1 step 5) ----------
export const BUILD_DEF_RE = /^(?:package\.json|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle-wrapper\.properties|.+\.csproj|.+\.sln|Directory\.Build\..+)$/;
const BD_SKIP = new Set(EXCL); // the same names the rev ignores (lib/rev.mjs): one list
export function buildDefFiles(dir, { maxDepth = 6, maxFiles = 300, beat } = {}) {
  const out = []; let seen = 0;
  const rec = (abs, rel, depth) => {
    if (depth > maxDepth || out.length >= maxFiles) return; let ents; try { ents = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of ents) {
      if (beat && ++seen % 500 === 0) beat();
      if (e.isDirectory()) { if (!BD_SKIP.has(e.name)) rec(join(abs, e.name), rel + e.name + '/', depth + 1); continue; }
      if (e.isFile() && BUILD_DEF_RE.test(e.name)) out.push(rel + e.name);
    }
  };
  rec(dir, '', 0);
  return out;
}
function fileDefHash(dir, rel) {
  let buf; try { buf = readFileSync(join(dir, ...rel.split('/'))); } catch { return 'missing'; }
  if (rel.endsWith('package.json') || rel === 'package.json') { try { const j = JSON.parse(buf.toString('utf8')); return sha256(S.canonical({ scripts: j.scripts || {} })); } catch { return sha256(buf); } } // only the `scripts` section counts
  return sha256(buf);
}
export function currentBuildDef(product, { beat } = {}) {
  let dir; try { dir = productDirOf(product); } catch { return { hash: null, files: [] }; }
  const files = buildDefFiles(dir, { beat }); const lines = files.map((f) => f + '\0' + fileDefHash(dir, f));
  return { hash: sha256(lines.join('\n')), files, entries: Object.fromEntries(files.map((f, i) => [f, lines[i].split('\0')[1]])) };
}
// which build-definition files differ from the locked set? (the GUI lists them; the owner may accept = re-lock)
export function buildDefChanges(product) {
  const cur = currentBuildDef(product); const locked = product.buildDefFiles || [];
  const lockedSet = new Set(locked); const changed = [];
  for (const f of cur.files) if (!lockedSet.has(f)) changed.push({ file: f, change: 'added' });
  for (const f of locked) if (!cur.files.includes(f)) changed.push({ file: f, change: 'removed' });
  return { ok: !!product.buildDefHash && cur.hash === product.buildDefHash, locked: product.buildDefHash || null, current: cur.hash, changed, note: 'content changes are detected by hash only; the file list shows added/removed files' };
}

// ---------- detached runner (fallback): state of a run ----------
// The command line of a process (POSIX `ps`); null when unknown (Windows: we never kill a recorded pid there - a reused pid must not be killed).
function psPath() { for (const f of ['/bin/ps', '/usr/bin/ps']) if (existsSync(f)) return f; return null; }
export function processCommand(pid) {
  const ps = process.platform === 'win32' ? null : psPath(); if (!ps || !Number.isInteger(pid) || pid <= 1) return null;
  const r = spawnSync(ps, ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}
// Which leftovers of a lost run may be killed? Only a pid that still is OUR process: the runner's command line carries `_runner` and the run id, the command's carries
// argv[0] (and argv[1]); and never when the heartbeat is far older than LOST_MS or the machine rebooted after the last heartbeat (the pid is probably reused).
export function killableLeftovers(run, { now = Date.now(), inspect = processCommand, bootMs = Date.now() - uptime() * 1000 } = {}) {
  const none = { runner: false, child: false };
  const hb = run.hb || 0; if (now - hb > LOST_FAR_MS || bootMs > hb) return none;
  const runner = !!(run.pid && run.pid !== process.pid && (() => { const c = inspect(run.pid); return !!c && c.includes('_runner') && c.includes(String(run.runId)); })());
  const first = Array.isArray(run.argv) && run.argv[0] ? basename(String(run.argv[0]).replace(/\\/g, '/')) : null; const second = Array.isArray(run.argv) && run.argv[1] ? String(run.argv[1]) : null;
  const child = !!(run.childPid && first && (() => { const c = inspect(run.childPid); return !!c && c.includes(first) && (!second || c.includes(second)); })());
  return { runner, child };
}
// status of a run from the run file + the chain; applies the heartbeat rule (no beat for 60 s = runner-lost, recorded once)
export function runStatus(productId, runId, { now = Date.now(), finalizeLost = true, inspect, bootMs } = {}) {
  const rec = S.readRecords(productId, { type: 'gate' }).records.find((r) => r.recId === runId && r.valid);
  if (rec) return { state: 'done', verdict: rec.verdict, reason: rec.reason || null, recId: runId, gate: rec.gate };
  const run = readRun(productId, runId); if (!run) return { state: 'unknown' };
  if (run.state === 'done') return { state: 'done', verdict: run.verdict || null, reason: run.reason || null, recId: runId, gate: run.gate };
  const age = now - (run.hb || 0);
  if (age <= LOST_MS) return { state: run.state === 'running' ? 'running' : 'starting', gate: run.gate, ageMs: age, startedAt: run.startedAt || null, pid: run.pid || null };
  if (!finalizeLost) return { state: 'lost', gate: run.gate, ageMs: age };
  // runner-lost: kill whatever is left (only after checking it is ours), record FAIL once under the attested id (a DUPLICATE_RECORD means the runner finished in the meantime)
  const k = killableLeftovers(run, { now, inspect: inspect || processCommand, ...(bootMs != null ? { bootMs } : {}) });
  if (k.runner) killTree(run.pid);
  if (k.child) killTree(run.childPid);
  const fields = { type: 'gate', gate: run.gate, verdict: 'FAIL', reason: 'runner-lost', evidenceType: run.evidenceType, writer: 'exec-runner', revStart: run.revStart || null, revEnd: null, argv: redactArgv(run.argv), argvHash: run.argvHash, locked: !!run.locked, exitCode: null, startedAt: run.startedAt || null, host: process.platform, claimedBy: run.claimedBy || null, warnings: [], note: '' };
  let wrote = false;
  try { S.appendRecord(productId, fields, { recId: runId, nonce: run.nonce || S.newNonce() }); wrote = true; } catch (e) { if (!(e instanceof S.StoreError && e.code === 'DUPLICATE_RECORD')) throw e; }
  if (wrote) S.emitEvent('exec.completed', { verdict: 'FAIL', reason: 'runner-lost', gate: run.gate, evidenceType: run.evidenceType, durationMs: run.startedAt ? Math.max(0, now - Date.parse(run.startedAt)) : null });
  try { writeRun(productId, { ...run, state: 'done', verdict: 'FAIL', reason: 'runner-lost', nonce: undefined }); } catch { /* ignore */ }
  return { state: 'done', verdict: 'FAIL', reason: 'runner-lost', recId: runId, gate: run.gate };
}

// detached start: the runner is `node house.mjs exec _runner <productId> <runId>` with no stdio, its own session, hidden window
export function startDetached(job, { housePath, platform = process.platform } = {}) {
  mkdirSync(runsDir(job.productId), { recursive: true, mode: 0o700 });
  writeRun(job.productId, { ...job, state: 'starting', hb: Date.now() });
  const child = spawn(process.execPath, [housePath, 'exec', '_runner', job.productId, job.runId], { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
  child.on('error', () => { /* reported by status as runner-lost */ });
  child.unref();
  return { pid: child.pid };
}

// ---------- checksums gate (plan 3.7: written by the exec runner, SHA-256 of the artifacts of the latest `package` record) ----------
export function runChecksums(product, { claimedBy } = {}) {
  if (product.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id: product.id });
  const pk = S.readRecords(product.id, { type: 'gate' }).records.filter((r) => r.valid && r.gate === 'package' && r.verdict === 'PASS' && S.isWriterAllowed(r.evidenceType, r.writer, 'package')).pop();
  if (!pk || !Array.isArray(pk.artifacts) || !pk.artifacts.length) throw err('EXEC_NO_PACKAGE', 'there is no successful package run to take the checksums from', {});
  const dir = productDirOf(product); const revCfg = { root: product.root, productPath: product.productPath, revExclude: S.revExcludeOf(product) };
  const t0 = Date.now(); const r0 = computeRev(revCfg); const rev0 = r0.rev; const arts = []; let reason = null;
  for (const a of pk.artifacts) {
    let e = null; try { e = fileEntry(dir, a.path); } catch { /* missing */ }
    if (!e) { reason = reason || 'artifact-missing'; continue; }
    if (e.sha256 !== a.sha256) reason = reason || 'artifact-changed';
    arts.push({ path: e.path, sha256: e.sha256, bytes: e.bytes, producedThisRun: false });
  }
  const recId = S.newRecId(); const nonce = S.newNonce();
  mkdirSync(evidenceDir(product.id), { recursive: true, mode: 0o700 });
  const rel = 'evidence/' + recId + '-SHA256SUMS.txt'; const text = arts.map((a) => `${a.sha256}  ${a.path}`).join('\n') + '\n';
  const fd = openSync(join(S.productDir(product.id), rel), 'w', 0o600); try { writeSync(fd, text); } finally { closeSync(fd); }
  const r1 = computeRev(revCfg); const rev1 = r1.rev; const rev1m = r1.mode;
  const fields = { type: 'gate', gate: 'checksums', verdict: reason ? 'FAIL' : 'PASS', ...(reason ? { reason } : {}), evidenceType: pk.evidenceType === 'cross-build' ? 'cross-build' : 'local-build', writer: 'exec-runner', revStart: rev0, revEnd: rev1, revModeStart: r0.mode, staleDuringRun: r0.mode === r1.mode && rev0 !== rev1,
    packageRecId: pk.recId, artifacts: arts, logRef: { path: rel, sha256: sha256(text), bytes: Buffer.byteLength(text), truncated: false }, host: process.platform, revMode: rev1m, claimedBy: claimedBy || null, warnings: [], note: '' };
  const r = S.appendRecord(product.id, fields, { recId, nonce });
  S.emitEvent('exec.completed', { verdict: fields.verdict, reason: reason || null, gate: 'checksums', evidenceType: fields.evidenceType, durationMs: Date.now() - t0 });
  return { ...r, verdict: fields.verdict, reason, artifacts: arts, file: rel };
}
