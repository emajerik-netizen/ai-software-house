// AI Software House - Graphify helper (Extension 6, plan 11): `house.mjs graphify doctor|install|setup`. No LLM, no network of its own.
//   doctor [--json]          is the `graphify` CLI available (absolute path, version), which installers exist, which method `install` would use. Read-only.
//   install [--approval <id>] installs the PyPI package `graphifyy` - ONLY with an APPROVED approval of kind `install` (subject.package = graphifyy), single use.
//   setup [<dir>] [--claude] [--register-global]
//                            idempotent project setup: .graphifyignore (never overwritten, never through a symlink), graphify-out/ in .gitignore, `graphify update` (AST only),
//                            the biggest sources of the graph. `--claude` (opt-in) also runs `graphify claude install` (writes CLAUDE.md + .claude/settings.json hooks; the changed files are printed).
// Safety: every child process is spawned WITHOUT a shell from an absolute path (PATH entries that are relative, inside the project, node_modules or a temp folder
// are skipped, as in env-probe), with a timeout and a scrubbed environment; never sudo; nothing is downloaded and executed; uv/pipx/python are never installed here
// (the owner gets the official hint). Output is redacted.
// Attestation: these commands write NO factory-store record, so they print NO `RECORD <recId> <nonce>` line (the store is bound to a product; this tool is not).
// Machine-read lines stay English (GRAPHIFY found|missing, COMMAND ..., STATUS ...); texts for the owner come from messages/graphify.{en,sk}.json.
// Exit codes: 0 ok · 1 failed · 2 usage / refused (no approval) · 3 BLOCKED (installer or graphify missing) · 4 installed but not verifiable.
import { existsSync, readFileSync, writeFileSync, statSync, lstatSync, readdirSync, realpathSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { resolveBinary, probeInvocation, probeEnv } from './env-probe.mjs';
import { redactLog } from './redact.mjs';
import { pathApi, pathKey, isInside } from './platform.mjs';
import { t } from './i18n.mjs';
import * as M from './manage.mjs';

export const PACKAGE = 'graphifyy';
export const DEFAULT_GRAPHIFYIGNORE = ['node_modules/', 'lib/', 'lib-commonjs/', 'dist/', 'temp/', 'release/', 'sharepoint/', 'build/', '.next/', 'out/', 'coverage/', 'graphify-out/', '*.min.js', '*.map', ''].join('\n');
const INSTALL_TIMEOUT = 300000; const UPDATE_TIMEOUT = 600000; const QUICK_TIMEOUT = 20000;
const APPROVAL_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
// proxies / CA bundle only: needed by installers behind a company proxy. Index overrides (PIP_INDEX_URL, UV_INDEX_URL ...) are deliberately NOT passed on.
const NET_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE'];

// ---------- pure helpers (unit-tested) ----------
// -> { method, cmdName, args, display } | { blocked: true, missing: [...] }. tools = { uv, pipx, py, python3, python } (absolute paths or null)
export function installPlan({ platform = process.platform, tools = {} } = {}) {
  if (tools.uv) return { method: 'uv', tool: 'uv', bin: tools.uv, args: ['tool', 'install', PACKAGE], display: `uv tool install ${PACKAGE}` };
  if (tools.pipx) return { method: 'pipx', tool: 'pipx', bin: tools.pipx, args: ['install', PACKAGE], display: `pipx install ${PACKAGE}` };
  if (platform === 'win32') {
    if (tools.py) return { method: 'pip', tool: 'py', bin: tools.py, args: ['-3', '-m', 'pip', 'install', '--user', PACKAGE], display: `py -3 -m pip install --user ${PACKAGE}` };
    if (tools.python) return { method: 'pip', tool: 'python', bin: tools.python, args: ['-m', 'pip', 'install', '--user', PACKAGE], display: `python -m pip install --user ${PACKAGE}` };
  } else {
    const py = tools.python3 ? ['python3', tools.python3] : tools.python ? ['python', tools.python] : null;
    if (py) return { method: 'pip', tool: py[0], bin: py[1], args: ['-m', 'pip', 'install', '--user', PACKAGE], display: `${py[0]} -m pip install --user ${PACKAGE}` };
  }
  return { blocked: true, missing: ['uv', 'pipx', 'python'] };
}
// official ways to get the installers (printed for the owner; never executed by this tool)
export function installerHint(platform = process.platform) {
  if (platform === 'win32') return { uv: 'winget install --id=astral-sh.uv -e   (https://docs.astral.sh/uv/getting-started/installation/)', pipx: 'py -m pip install --user pipx   (https://pipx.pypa.io/stable/installation/)', python: 'winget install Python.Python.3.12   (https://www.python.org/downloads/)' };
  if (platform === 'darwin') return { uv: 'brew install uv   (https://docs.astral.sh/uv/getting-started/installation/)', pipx: 'brew install pipx   (https://pipx.pypa.io/stable/installation/)', python: 'brew install python   (https://www.python.org/downloads/)' };
  return { uv: 'https://docs.astral.sh/uv/getting-started/installation/ (or your distribution package)', pipx: 'your distribution package, e.g. apt install pipx   (https://pipx.pypa.io/stable/installation/)', python: 'your distribution package, e.g. apt install python3 python3-pip' };
}
// approvals -> { approval } | { reason: none|pending|rejected|consumed|expired }. Only kind install bound to graphifyy counts; gui, or chat with the owner's words.
export function findInstallApproval(approvals, { id, now = Date.now() } = {}) {
  const c = (approvals || []).filter((a) => a && a.kind === 'install' && a.subject?.package === PACKAGE && (!id || a.id === id));
  if (!c.length) return { reason: 'none' };
  let reason = 'none'; const rank = ['none', 'pending', 'rejected', 'consumed', 'expired'];
  const bump = (r) => { if (rank.indexOf(r) > rank.indexOf(reason)) reason = r; };
  for (const a of [...c].sort((x, y) => String(y.decidedAt || y.created).localeCompare(String(x.decidedAt || x.created)))) {
    if (a.status === 'PENDING') { bump('pending'); continue; }
    if (a.status !== 'APPROVED') { bump('rejected'); continue; }
    if (a.consumedBy) { bump('consumed'); continue; }
    const via = a.decidedVia; if (!['gui', 'chat'].includes(via) || (via === 'chat' && !a.decisionQuote)) { bump('rejected'); continue; }
    const at = Date.parse(a.decidedAt || ''); if (!Number.isFinite(at) || at > now + 60000) { bump('rejected'); continue; } // a decision time in the future is not a valid decision
    if (now - at > APPROVAL_MAX_AGE_MS) { bump('expired'); continue; }
    return { approval: a };
  }
  return { reason };
}
// .gitignore text -> { text, changed }: graphify-out/ added once (an existing /graphify-out or graphify-out/ line counts)
export function withGitignoreEntry(text) {
  const cur = String(text || '');
  if (/^\s*\/?graphify-out\/?\s*$/m.test(cur)) return { text: cur, changed: false };
  const sep = cur === '' || cur.endsWith('\n') ? '' : '\n';
  return { text: cur + sep + 'graphify-out/\n', changed: true };
}
// graph.json object -> [{ file, nodes }] the n source files with the most nodes (a bundle or a backup shows up here)
export function biggestSources(graph, n = 5) {
  const count = new Map();
  for (const x of (graph && Array.isArray(graph.nodes) ? graph.nodes : [])) { const f = x && typeof x.source_file === 'string' ? x.source_file : null; if (f) count.set(f, (count.get(f) || 0) + 1); }
  return [...count].map(([file, nodes]) => ({ file, nodes })).sort((a, b) => b.nodes - a.nodes || (a.file < b.file ? -1 : 1)).slice(0, n);
}
// Is `dir` a place graphify setup must never run in: the filesystem root, the home folder, or any ancestor of home? (real paths; case-insensitive on win32)
export function refuseSetupDir(dir, home, platform = process.platform) {
  const api = pathApi(platform); const d = api.resolve(dir); const h = api.resolve(home);
  return pathKey(d, platform) === pathKey(api.parse(d).root, platform) || pathKey(d, platform) === pathKey(h, platform) || isInside(d, h, platform);
}
// PATH for a child process: the same rules as the binary resolver - drop relative entries, node_modules, the project and temp folders
export function filterPath(pathStr, { platform = process.platform, roots = [], tmpDirs = [] } = {}) {
  const api = pathApi(platform); const rs = roots.filter(Boolean); const ts = tmpDirs.filter(Boolean);
  const under = (dir, bases) => bases.some((b) => pathKey(dir, platform) === pathKey(b, platform) || isInside(b, dir, platform));
  return String(pathStr || '').split(platform === 'win32' ? ';' : ':').map((d) => d.replace(/^"(.*)"$/, '$1')).filter((d) => {
    if (!d || !api.isAbsolute(d) || (platform === 'win32' && !/^([A-Za-z]:[\\/]|\\\\)/.test(d))) return false;
    if (api.resolve(d).split(/[\\/]/).some((x) => (platform === 'win32' ? x.toLowerCase() : x) === 'node_modules')) return false;
    return !under(d, rs) && !under(d, ts);
  }).join(platform === 'win32' ? ';' : ':');
}
export const parseVersion = (text) => { const m = /(\d+\.\d+(?:\.\d+)?(?:[-+.\w]*)?)/.exec(String(text || '')); return m ? m[1].slice(0, 40) : null; };

// ---------- process plumbing ----------
const realOr = (p) => { try { return realpathSync.native(p); } catch { return p; } };
function locate(name, { env, platform, cwd, home, isFile }) {
  const extra = platform === 'win32'
    ? [join(home, '.local', 'bin'), env.APPDATA && join(env.APPDATA, 'Python', 'Scripts')].filter(Boolean)
    : [join(home, '.local', 'bin'), join(home, '.cargo', 'bin')];
  const win = platform === 'win32' ? (env.APPDATA ? userScriptsDirs(env.APPDATA) : []) : platform === 'darwin' ? macUserBins(home) : []; // pip --user: %APPDATA%\\Python\\Python3x\\Scripts, ~/Library/Python/3.x/bin
  // a PATH entry through a symlink (macOS /var -> /private/var) must still be recognised as project / temp: compare real paths
  const sep = platform === 'win32' ? ';' : ':'; const key = platform === 'win32' && env.Path != null ? 'Path' : 'PATH';
  const norm = platform === 'win32' ? env : { ...env, [key]: String(env[key] || '').split(sep).map((d) => (d && pathApi(platform).isAbsolute(d) ? realOr(d) : d)).join(sep) };
  const r = resolveBinary(name, { env: norm, platform, productRoots: [cwd, realOr(cwd)], tmpDirs: [realOr(tmpdir()), tmpdir()], extraDirs: [...extra, ...win], isFile });
  return r.path;
}
function macUserBins(home) { try { return readdirSync(join(home, 'Library', 'Python')).filter((d) => /^\d+\.\d+$/.test(d)).map((d) => join(home, 'Library', 'Python', d, 'bin')); } catch { return []; } }
function userScriptsDirs(appdata) { try { return readdirSync(join(appdata, 'Python')).filter((d) => /^Python\d+$/i.test(d)).map((d) => join(appdata, 'Python', d, 'Scripts')); } catch { return []; } }
function childEnv(env, { platform, roots = [], binDir } = {}) {
  const e = probeEnv(env); for (const k of NET_ENV) if (env[k] != null) e[k] = env[k];
  const key = platform === 'win32' && env.Path != null ? 'Path' : 'PATH'; const sep = platform === 'win32' ? ';' : ':';
  const real = String(env[key] || '').split(sep).map((d) => (d && pathApi(platform).isAbsolute(d) ? realOr(d) : d)).join(sep);
  const f = filterPath(real, { platform, roots: roots.flatMap((r) => [r, realOr(r)]), tmpDirs: [tmpdir(), realOr(tmpdir())] });
  delete e.PATH; delete e.Path; e[key] = [binDir, f].filter(Boolean).join(sep); // the tool's own folder first (it was resolved under the same rules)
  return e;
}
// run a resolved binary: no shell, timeout, scrubbed env; -> { ok, status, text (redacted, capped) }
function exec(bin, args, { env, platform, cwd, timeoutMs, roots = [] }) {
  const inv = probeInvocation(bin, args, { platform, env });
  if (!inv) return { ok: false, status: null, text: 'unsafe invocation refused' };
  const r = spawnSync(inv.cmd, inv.args, { cwd, env: childEnv(env, { platform, roots: [cwd, ...roots], binDir: dirname(bin) }), encoding: 'utf8', timeout: timeoutMs, shell: false, windowsHide: true, windowsVerbatimArguments: inv.windowsVerbatimArguments, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 << 20 });
  const raw = ((r.stdout || '') + (r.stderr || '')).trim();
  const text = redactLog(raw).slice(-3000);
  if (r.error) return { ok: false, status: null, text: r.error.code === 'ETIMEDOUT' ? 'timed out' : String(r.error.code || 'not runnable'), timeout: r.error.code === 'ETIMEDOUT' };
  return { ok: r.status === 0, status: r.status, text, raw: raw.slice(0, 4000) };
}
const emitTelemetry = async (type, meta) => {
  try { const { emit } = await import('../hooks/lib.mjs'); emit({ type, llm: false, meta: { ...meta, llm: false }, session_id: process.env.CLAUDE_CODE_SESSION_ID, source: 'cli', quality: 'MEASURED' }); } catch { /* telemetry never blocks */ }
};

// ---------- doctor ----------
export function doctorReport(ctx) {
  const { env, platform, cwd, home, isFile } = ctx; const L = { env, platform, cwd, home, isFile };
  const g = locate('graphify', L);
  let version = null; let runnable = false;
  if (g) { const r = exec(g, ['--version'], { env, platform, cwd: home, timeoutMs: QUICK_TIMEOUT, roots: [cwd] }); runnable = r.ok; version = r.ok ? parseVersion(r.raw) : null; }
  const tools = {}; for (const n of ['uv', 'pipx', 'py', 'python3', 'python']) { if (n === 'py' && platform !== 'win32') continue; tools[n] = locate(n, L); }
  const plan = installPlan({ platform, tools });
  return { found: !!g && runnable, path: g || null, version, runnable, tools, plan: plan.blocked ? { blocked: true, missing: plan.missing, hints: installerHint(platform) } : { method: plan.method, command: plan.display }, platform };
}

// ---------- the command ----------
export async function graphifyCommand({ sub, rest = [], out, error = (m) => console.error(m), env = process.env, platform = process.platform, cwd = process.cwd(), home = homedir(), isFile, approvals } = {}) {
  const O = (s) => out.push(s);
  const ctx = { env, platform, cwd, home, isFile };
  const has = (f) => rest.includes(f);
  const val = (f) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : undefined; };
  if (sub === 'doctor') {
    const d = doctorReport(ctx);
    await emitTelemetry('graphify.doctor', { found: d.found, method: d.plan.method || null });
    if (has('--json')) { O(JSON.stringify(d, null, 2)); return 0; }
    O(`GRAPHIFY ${d.found ? 'found' : 'missing'}`);
    if (d.found) { O(`path=${d.path}`); O(`version=${d.version || 'unknown'}`); }
    else if (d.path) O(t('graphify.notrunnable', { path: d.path }));
    O(`tools: ${Object.entries(d.tools).map(([k, v]) => `${k}=${v || '-'}`).join(' ')}`);
    if (d.plan.blocked) { O('INSTALL-METHOD none'); const h = d.plan.hints; O(t('graphify.hint.head')); for (const k of ['uv', 'pipx', 'python']) O(`  ${k}: ${h[k]}`); }
    else O(`INSTALL-METHOD ${d.plan.method} (${d.plan.command})`);
    if (!d.found) O(t('graphify.doctor.next', { pkg: PACKAGE }));
    return 0;
  }
  if (sub === 'install') {
    const known = new Set(['--approval']); for (let i = 0; i < rest.length; i++) { if (!known.has(rest[i]) && rest[i - 1] !== '--approval') { error(t('graphify.usage')); return 2; } }
    const d = doctorReport(ctx);
    if (d.found) { O(`GRAPHIFY found`); O(`path=${d.path}`); O(`version=${d.version || 'unknown'}`); O(t('graphify.install.already')); return 0; }
    const list = approvals || M.manual().approvals;
    const f = findInstallApproval(list, { id: val('--approval') });
    if (!f.approval) { O('STATUS refused'); O(t('graphify.install.refused', { why: t('graphify.why.' + f.reason), pkg: PACKAGE })); return 2; }
    const tools = d.tools; const plan = installPlan({ platform, tools });
    if (plan.blocked) { O('STATUS BLOCKED'); O(t('graphify.install.blocked')); const h = installerHint(platform); for (const k of ['uv', 'pipx', 'python']) O(`  ${k}: ${h[k]}`); await emitTelemetry('graphify.install', { result: 'blocked' }); return 3; }
    const display = plan.display; O(`COMMAND ${display}`); O(t('graphify.install.running', { cmd: display }));
    // the approval is used up BEFORE anything runs (an attempt counts): parallel or failed runs cannot reuse it; a unique marker makes the second claim fail
    try { M.approvalMarkConsumed(f.approval.id, 'pkg:' + PACKAGE + '#' + process.pid + '-' + Math.random().toString(36).slice(2, 8)); } catch { O('STATUS refused'); O(t('graphify.install.refused', { why: t('graphify.why.consumed'), pkg: PACKAGE })); return 2; }
    const r = exec(plan.bin, plan.args, { env, platform, cwd: home, timeoutMs: INSTALL_TIMEOUT, roots: [cwd] });
    if (r.text) O(r.text);
    if (!r.ok) { O('STATUS failed'); O(t('graphify.install.failed', { cmd: display, status: r.timeout ? 'timeout' : String(r.status) })); await emitTelemetry('graphify.install', { result: 'failed', method: plan.method }); return 1; }
    const v = doctorReport(ctx);
    if (!v.found) { O('STATUS installed-unverified'); O(t('graphify.install.nopath', { method: plan.method })); await emitTelemetry('graphify.install', { result: 'unverified', method: plan.method }); return 4; }
    O('STATUS installed'); O(`path=${v.path}`); O(`version=${v.version || 'unknown'}`); O(t('graphify.install.ok', { version: v.version || '?' }));
    await emitTelemetry('graphify.install', { result: 'installed', method: plan.method });
    return 0;
  }
  if (sub === 'setup') {
    const args = rest.filter((x) => !x.startsWith('--')); const flags = rest.filter((x) => x.startsWith('--'));
    if (flags.some((x) => !['--claude', '--register-global'].includes(x)) || args.length > 1) { error(t('graphify.usage')); return 2; }
    const dir0 = resolve(cwd, args[0] || '.');
    let st; try { st = statSync(dir0); } catch { error(t('graphify.setup.nodir', { dir: dir0 })); return 2; }
    if (!st.isDirectory()) { error(t('graphify.setup.nodir', { dir: dir0 })); return 2; }
    const dir = realOr(dir0);
    if (refuseSetupDir(dir, realOr(home), platform) || refuseSetupDir(dir0, home, platform)) { error(t('graphify.setup.refuse', { dir: dir0 })); return 2; }
    const g = locate('graphify', { ...ctx, cwd: dir });
    if (!g) { O('STATUS BLOCKED'); O(t('graphify.setup.nograph')); return 3; }
    const ign = join(dir, '.graphifyignore'); const gi = join(dir, '.gitignore');
    const kind = (f) => { try { const l = lstatSync(f); return l.isSymbolicLink() ? 'link' : l.isFile() ? 'file' : 'other'; } catch { return 'none'; } };
    if (kind(gi) === 'link' || kind(gi) === 'other') { error(t('graphify.setup.symlink', { file: '.gitignore' })); return 2; } // never write through a symlink
    if (kind(ign) === 'none') { try { writeFileSync(ign, DEFAULT_GRAPHIFYIGNORE, { flag: 'wx' }); O('IGNORE created .graphifyignore'); } catch { O('IGNORE kept .graphifyignore (appeared meanwhile, not changed)'); } }
    else O('IGNORE kept .graphifyignore (existing file or link, not changed)');
    const cur = kind(gi) === 'file' ? readFileSync(gi, 'utf8') : '';
    const w = withGitignoreEntry(cur);
    if (w.changed) { try { writeFileSync(gi, w.text, kind(gi) === 'none' ? { flag: 'wx' } : { flag: constants.O_WRONLY | constants.O_TRUNC | (constants.O_NOFOLLOW || 0) }); O('GITIGNORE added graphify-out/'); } catch { error(t('graphify.setup.symlink', { file: '.gitignore' })); return 2; } }
    else O('GITIGNORE kept (graphify-out/ already listed)');
    const gx = { env, platform, cwd: dir, roots: [cwd] };
    if (has('--register-global')) { const r = exec(g, ['install'], { ...gx, timeoutMs: UPDATE_TIMEOUT }); O(`GLOBAL graphify install ${r.ok ? 'ok' : 'failed'}`); if (!r.ok && r.text) O(r.text); }
    const up = exec(g, ['update', '.'], { ...gx, timeoutMs: UPDATE_TIMEOUT }); // AST only: no LLM extraction is ever started by this command
    O(`UPDATE graphify update . ${up.ok ? 'ok' : 'failed'}`); if (up.text) O(up.text.split('\n').slice(-8).join('\n'));
    let code = up.ok ? 0 : 1;
    if (has('--claude')) {
      const files = ['CLAUDE.md', join('.claude', 'settings.json'), join('.claude', 'settings.local.json')];
      const snap = () => Object.fromEntries(files.map((f) => { try { return [f, readFileSync(join(dir, f), 'utf8')]; } catch { return [f, null]; } }));
      const before = snap();
      if (Object.values(before).some((x) => x != null && /graphify/i.test(x))) O('CLAUDE kept (graphify hooks / notes already present)');
      else {
        const c = exec(g, ['claude', 'install'], { ...gx, timeoutMs: QUICK_TIMEOUT * 3 }); O(`CLAUDE graphify claude install ${c.ok ? 'ok' : 'failed'}`); if (!c.ok && c.text) O(c.text); if (!c.ok) code = code || 1;
        const after = snap(); const changed = files.filter((f) => before[f] !== after[f]);
        O(changed.length ? `CLAUDE changed: ${changed.map((f) => f.replace(/\\/g, '/')).join(', ')}` : 'CLAUDE changed: (no files)');
      }
    } else O('CLAUDE skipped (opt-in: rerun with --claude to let graphify write CLAUDE.md and .claude/settings.json hooks)');
    const gj = join(dir, 'graphify-out', 'graph.json');
    if (existsSync(gj)) {
      try { const top = biggestSources(JSON.parse(readFileSync(gj, 'utf8')), 5); O(t('graphify.setup.biggest')); for (const x of top) O(`  ${x.nodes}\t${x.file}`); }
      catch { O(t('graphify.setup.badgraph')); }
    } else O(t('graphify.setup.nograph2'));
    O(t('graphify.setup.done', { dir }));
    await emitTelemetry('graphify.setup', { update: up.ok, graph: existsSync(gj), claude: has('--claude') });
    return code;
  }
  error(t('graphify.usage')); return 2;
}
