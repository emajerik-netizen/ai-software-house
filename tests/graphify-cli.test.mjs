// Extension 6 (plan 11): `house.mjs graphify doctor|install|setup`, approval kind `install`, guard rule, agent graphify-setup.
// Fake graphify / uv / pipx / python3 live in a folder OUTSIDE the temp dir (the resolver skips temp-like PATH entries by design). Nothing is installed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, IS_WIN, baseEnv, tempHome, run } from './helpers.mjs';

const HOME = tempHome('aih-graphify-'); const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const G = await import('../ai-house/lib/graphify-cli.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
const GUARD = join(REPO, 'ai-house', 'hooks', 'guard.mjs');
const FAKES = join(REPO, 'tests', 'fixtures', 'factory', '.fakebin-g-' + process.pid);
after(() => { rmSync(HOME, { recursive: true, force: true }); rmSync(FAKES, { recursive: true, force: true }); });
const SKIP = IS_WIN ? 'POSIX fake toolchain (Windows host is NOT RUN)' : false;
const NODEDIR = dirname(process.execPath);

const FAKE_GRAPHIFY = `#!/bin/sh
D="$(dirname "$0")"; echo "graphify $*" >> "$D/calls.log"
case "$1" in
  --version) echo "graphify 0.3.1";;
  update) mkdir -p graphify-out; echo '{"nodes":[{"source_file":"a.js"},{"source_file":"big.min.js"},{"source_file":"big.min.js"},{"source_file":"b.js"}],"links":[]}' > graphify-out/graph.json; echo "updated";;
  claude) echo "graphify notes" > CLAUDE.md;;
  *) echo "other";;
esac
`;
// kind: which fake tools exist; behaviour of the fake installers: ok (creates graphify) | nocreate | fail
let nb = 0;
function mkBin({ graphify = false, uv = false, pipx = false, python3 = false, mode = 'ok' } = {}) {
  const d = join(FAKES, 'b' + ++nb); mkdirSync(d, { recursive: true });
  const put = (name, text) => { writeFileSync(join(d, name), text); chmodSync(join(d, name), 0o755); };
  writeFileSync(join(d, 'graphify.tpl'), FAKE_GRAPHIFY);
  const inst = (label) => `#!/bin/sh
D="$(dirname "$0")"; echo "${label} $*" >> "$D/calls.log"
if [ "$1 $2" = "--version x" ]; then exit 0; fi
case "${mode}" in fail) echo "boom token=abc123secret" >&2; exit 1;; nocreate) exit 0;; esac
cp "$D/graphify.tpl" "$D/graphify"; chmod +x "$D/graphify"; echo "installed"
`;
  if (graphify) { put('graphify', FAKE_GRAPHIFY); }
  if (uv) put('uv', inst('uv')); if (pipx) put('pipx', inst('pipx')); if (python3) put('python3', inst('python3'));
  return { dir: d, calls: () => (existsSync(join(d, 'calls.log')) ? readFileSync(join(d, 'calls.log'), 'utf8').trim().split('\n') : []).filter((c) => c !== 'graphify --version') };
}
const fresh = () => { const f = join(AIH, 'manual.json'); let m = {}; try { m = JSON.parse(readFileSync(f, 'utf8')); } catch { /* none yet */ } m.approvals = []; mkdirSync(AIH, { recursive: true }); writeFileSync(f, JSON.stringify(m)); };
const proj = () => { const p = join(HOME, 'work', 'p' + ++nb); mkdirSync(p, { recursive: true }); return p; };
const cli = (bin, args, { cwd = join(HOME, 'work'), env = {} } = {}) => {
  mkdirSync(cwd, { recursive: true });
  const r = spawnSync(process.execPath, [HOUSE, 'graphify', ...args], { encoding: 'utf8', timeout: 60000, cwd, env: { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH, PATH: [bin.dir, NODEDIR, '/usr/bin', '/bin'].join(':'), ...env } });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};
const approve = (opts = {}) => {
  const a = M.approvalRequest({ kind: 'install', title: 'Install graphify', reason: 'needed', subject: { package: 'graphifyy' } });
  if (opts.via === 'chat') M.approvalDecide(a.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'yes, install it' });
  else if (opts.status === 'REJECTED') M.approvalDecide(a.id, 'REJECTED', '', 'owner', { via: 'gui' });
  else if (opts.status !== 'PENDING') M.approvalDecide(a.id, 'APPROVED', '', 'owner', { via: 'gui' });
  return a;
};

// ---------------------------------------------------------------- pure
test('installPlan: uv, then pipx, then pip --user; Windows uses the py launcher first; no sudo, package fixed', () => {
  assert.deepEqual(G.installPlan({ platform: 'linux', tools: { uv: '/u/uv', pipx: '/u/pipx', python3: '/u/python3' } }).args, ['tool', 'install', 'graphifyy']);
  assert.equal(G.installPlan({ platform: 'linux', tools: { pipx: '/u/pipx', python3: '/u/python3' } }).method, 'pipx');
  const p = G.installPlan({ platform: 'darwin', tools: { python3: '/u/python3' } });
  assert.deepEqual([p.method, p.args], ['pip', ['-m', 'pip', 'install', '--user', 'graphifyy']]);
  assert.equal(G.installPlan({ platform: 'linux', tools: { python: '/u/python' } }).tool, 'python');
  const w = G.installPlan({ platform: 'win32', tools: { py: 'C:\\Windows\\py.exe', python: 'C:\\P\\python.exe' } });
  assert.deepEqual([w.tool, w.args], ['py', ['-3', '-m', 'pip', 'install', '--user', 'graphifyy']]);
  assert.equal(G.installPlan({ platform: 'win32', tools: { python: 'C:\\P\\python.exe' } }).display, 'python -m pip install --user graphifyy');
  assert.equal(G.installPlan({ platform: 'win32', tools: { uv: 'C:\\u\\uv.exe', py: 'x' } }).method, 'uv');
  assert.equal(G.installPlan({ platform: 'win32', tools: { python3: '/x' } }).blocked, true, 'python3 is not a Windows method');
  assert.equal(G.installPlan({ platform: 'linux', tools: {} }).blocked, true);
  for (const pf of ['win32', 'darwin', 'linux']) for (const tools of [{ uv: 'a' }, { pipx: 'a' }, { py: 'a', python3: 'a', python: 'a' }]) assert.doesNotMatch(JSON.stringify(G.installPlan({ platform: pf, tools })), /sudo|curl|\| *sh|iex/i);
});
test('installerHint is per OS and never a pipe-to-shell', () => {
  assert.match(G.installerHint('win32').uv, /winget/); assert.match(G.installerHint('darwin').uv, /brew install uv/); assert.match(G.installerHint('linux').python, /apt install/);
  for (const pf of ['win32', 'darwin', 'linux']) assert.doesNotMatch(JSON.stringify(G.installerHint(pf)), /\|\s*(sh|bash)|iex/i);
});
test('findInstallApproval: only an APPROVED, unused, recent install approval bound to graphifyy counts', () => {
  const now = Date.parse('2026-12-02T12:00:00Z'); const base = { kind: 'install', subject: { package: 'graphifyy' }, status: 'APPROVED', decidedVia: 'gui', decidedAt: '2026-12-01T12:00:00Z', created: '2026-12-01T11:00:00Z' };
  const f = (a, o = {}) => G.findInstallApproval(Array.isArray(a) ? a : [a], { now, ...o });
  assert.equal(f({ ...base, id: 'A1' }).approval.id, 'A1');
  assert.equal(f([]).reason, 'none'); assert.equal(f({ ...base, kind: 'other' }).reason, 'none'); assert.equal(f({ ...base, subject: { package: 'evil' } }).reason, 'none');
  assert.equal(f({ ...base, status: 'PENDING' }).reason, 'pending'); assert.equal(f({ ...base, status: 'REJECTED' }).reason, 'rejected');
  assert.equal(f({ ...base, consumedBy: { productId: 'x' } }).reason, 'consumed'); assert.equal(f({ ...base, decidedAt: '2026-11-01T00:00:00Z' }).reason, 'expired');
  assert.equal(f({ ...base, decidedVia: 'chat' }).reason, 'rejected', 'chat without the owner words');
  assert.equal(f({ ...base, decidedVia: 'chat', decisionQuote: 'yes' }).approval.decidedVia, 'chat');
  assert.equal(f({ ...base, decidedVia: undefined }).reason, 'rejected');
  assert.equal(f({ ...base, id: 'A1' }, { id: 'A2' }).reason, 'none');
});
test('.gitignore entry, default .graphifyignore, biggest sources, version parsing', () => {
  assert.deepEqual(G.withGitignoreEntry(''), { text: 'graphify-out/\n', changed: true });
  assert.equal(G.withGitignoreEntry('a\nb').text, 'a\nb\ngraphify-out/\n');
  for (const t of ['graphify-out/\n', '/graphify-out\n', 'x\n  graphify-out  \n']) assert.equal(G.withGitignoreEntry(t).changed, false, t);
  assert.equal(G.withGitignoreEntry('graphify-outside/\n').changed, true);
  for (const e of ['node_modules/', 'lib/', 'dist/', 'build/', '.next/', 'out/', 'coverage/', 'graphify-out/', '*.min.js', '*.map']) assert.ok(G.DEFAULT_GRAPHIFYIGNORE.split('\n').includes(e), e);
  const nodes = [...Array(3).fill({ source_file: 'x.js' }), { source_file: 'y.js' }, { nope: 1 }, ...Array(2).fill({ source_file: 'a.js' })];
  assert.deepEqual(G.biggestSources({ nodes }, 2), [{ file: 'x.js', nodes: 3 }, { file: 'a.js', nodes: 2 }]); assert.deepEqual(G.biggestSources(null), []);
  assert.equal(G.parseVersion('graphify 0.3.1\n'), '0.3.1'); assert.equal(G.parseVersion('nothing'), null);
});
test('source: no shell is ever used and nothing is piped to an interpreter', () => {
  const src = readFileSync(join(REPO, 'ai-house', 'lib', 'graphify-cli.mjs'), 'utf8');
  assert.match(src, /shell: false/); assert.doesNotMatch(src, /shell:\s*true|execSync|exec\(\s*['"`]|\bsudo\b[^'"`\n]*\[|\bcurl\b[^\n]*spawn/);
  assert.doesNotMatch(src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'), /['"`]sudo['"`]/);
});

// ---------------------------------------------------------------- approval kind
test('approval kind install: needs subject.package (valid name) and nothing else binds it; channels gui and chat; chat needs the quote', () => {
  assert.ok(M.APPROVAL_KINDS.includes('install')); assert.deepEqual(M.approvalChannels('install'), ['gui', 'chat']);
  assert.throws(() => M.approvalRequest({ kind: 'install', title: 't', reason: 'r' }), /package name/);
  for (const bad of ['', 'a b', 'x;rm', '../x', '-x', 'a'.repeat(80), 'x$(y)']) if (bad !== '') assert.throws(() => M.approvalRequest({ kind: 'install', title: 't', reason: 'r', subject: { package: bad } }), /invalid approval subject/, bad);
  assert.throws(() => M.approvalRequest({ kind: 'other', title: 't', reason: 'r', subject: { package: 'graphifyy' } }), /install approval only/);
  const a = M.approvalRequest({ kind: 'install', title: 't', reason: 'r', subject: { package: 'graphifyy' } });
  assert.deepEqual(a.subject, { package: 'graphifyy' });
  assert.throws(() => M.approvalDecide(a.id, 'APPROVED', '', 'x', { via: 'chat' }), /owner's words/);
  assert.equal(M.approvalDecide(a.id, 'APPROVED', '', 'x', { via: 'chat', quote: 'áno, nainštaluj' }).status, 'APPROVED');
});

// ---------------------------------------------------------------- CLI
test('doctor: missing / found (absolute path, version) / JSON; a planted graphify in the project or a relative PATH entry is never run', { skip: SKIP }, () => {
  const none = mkBin({ uv: true }); const w = proj();
  const r = cli(none, ['doctor'], { cwd: w }); assert.equal(r.code, 0, r.err); assert.match(r.out, /GRAPHIFY missing/); assert.match(r.out, /INSTALL-METHOD uv \(uv tool install graphifyy\)/); assert.match(r.out, /house\.mjs approval request install/);
  writeFileSync(join(w, 'graphify'), '#!/bin/sh\necho PLANTED > planted.txt\necho graphify 9.9\n'); chmodSync(join(w, 'graphify'), 0o755);
  const r2 = cli(none, ['doctor'], { cwd: w, env: { PATH: ['.', w, none.dir, NODEDIR, '/usr/bin', '/bin'].join(':') } }); assert.match(r2.out, /GRAPHIFY missing/); assert.ok(!existsSync(join(w, 'planted.txt')));
  const have = mkBin({ graphify: true }); const j = JSON.parse(cli(have, ['doctor', '--json']).out);
  assert.equal(j.found, true); assert.equal(j.path, join(have.dir, 'graphify')); assert.equal(j.version, '0.3.1'); assert.equal(j.tools.uv, null);
  assert.match(cli(have, ['doctor']).out, /version=0\.3\.1/);
  const bare = mkBin(); const b = JSON.parse(cli(bare, ['doctor', '--json'], { env: { PATH: [bare.dir, NODEDIR].join(':') } }).out);
  assert.equal(b.plan.blocked, true); assert.ok(b.plan.hints.uv);
});
test('install without an approval is refused in code (exit 2) and calls nothing; pending / rejected / unknown ids too', { skip: SKIP }, () => {
  fresh();
  const bin = mkBin({ uv: true });
  let r = cli(bin, ['install']); assert.equal(r.code, 2); assert.match(r.out, /STATUS refused/); assert.match(r.out, /approval request install/); assert.deepEqual(bin.calls(), []);
  const p = approve({ status: 'PENDING' }); r = cli(bin, ['install', '--approval', p.id]); assert.equal(r.code, 2); assert.match(r.out, /still pending/);
  const x = approve({ status: 'REJECTED' }); r = cli(bin, ['install', '--approval', x.id]); assert.equal(r.code, 2); assert.match(r.out, /rejected/);
  r = cli(bin, ['install', '--approval', 'A-nope']); assert.equal(r.code, 2); assert.equal(cli(bin, ['install', '--bogus']).code, 2); assert.deepEqual(bin.calls(), []);
});
test('install with an approved approval: prints the command first, runs uv without extras, verifies, consumes the approval; second run is a no-op', { skip: SKIP }, () => {
  fresh();
  const bin = mkBin({ uv: true, pipx: true, python3: true }); const a = approve();
  const r = cli(bin, ['install']); assert.equal(r.code, 0, r.out + r.err);
  const lines = r.out.split('\n'); assert.equal(lines[0], 'COMMAND uv tool install graphifyy'); assert.match(r.out, /STATUS installed/); assert.match(r.out, /version=0\.3\.1/);
  assert.deepEqual(bin.calls(), ['uv tool install graphifyy']); assert.doesNotMatch(r.out, /RECORD /);
  assert.ok(M.getApproval(a.id).consumedBy, 'single use');
  const again = cli(bin, ['install']); assert.equal(again.code, 0); assert.match(again.out, /already installed/); assert.deepEqual(bin.calls(), ['uv tool install graphifyy']);
  rmSync(join(bin.dir, 'graphify')); const third = cli(bin, ['install']); assert.equal(third.code, 2); assert.match(third.out, /already used/);
});
test('install: a chat approval with the owner words works; method falls back to pipx, then python3 -m pip --user', { skip: SKIP }, () => {
  fresh();
  approve({ via: 'chat' });
  const px = mkBin({ pipx: true, python3: true }); let r = cli(px, ['install']); assert.equal(r.code, 0, r.out); assert.deepEqual(px.calls(), ['pipx install graphifyy']);
  approve(); const py = mkBin({ python3: true }); r = cli(py, ['install']); assert.equal(r.code, 0, r.out); assert.deepEqual(py.calls(), ['python3 -m pip install --user graphifyy']);
});
test('install: no uv / pipx / python -> BLOCKED (exit 3) with the official hint, approval stays unused', { skip: SKIP }, () => {
  fresh();
  const a = approve(); const bin = mkBin(); const r = cli(bin, ['install'], { env: { PATH: [bin.dir, NODEDIR].join(':') } });
  assert.equal(r.code, 3); assert.match(r.out, /BLOCKED/); assert.match(r.out, /uv: .*astral/); assert.equal(M.getApproval(a.id).consumedBy, undefined); assert.deepEqual(bin.calls(), []);
  // the approval is still usable once uv exists
  const ok = mkBin({ uv: true }); assert.equal(cli(ok, ['install']).code, 0);
});
test('install: installer failure -> exit 1, output redacted, approval not consumed; installed but not verifiable -> exit 4, never "installed"', { skip: SKIP }, () => {
  fresh();
  const a = approve(); const bad = mkBin({ uv: true, mode: 'fail' }); let r = cli(bad, ['install']);
  assert.equal(r.code, 1); assert.match(r.out, /STATUS failed/); assert.doesNotMatch(r.out, /abc123secret/); assert.ok(M.getApproval(a.id).consumedBy, 'an attempt uses the approval up'); assert.equal(cli(bad, ['install']).code, 2, 'no retry with a used approval');
  fresh(); const a2 = approve();
  const nc = mkBin({ uv: true, mode: 'nocreate' }); r = cli(nc, ['install']);
  assert.equal(r.code, 4); assert.match(r.out, /installed-unverified/); assert.doesNotMatch(r.out, /STATUS installed\b(?!-)/); assert.ok(M.getApproval(a2.id).consumedBy);
});
test('setup: creates .graphifyignore + .gitignore entry, runs update (AST) + claude install, lists biggest sources; idempotent, never overwrites; no extraction, no RECORD', { skip: SKIP }, () => {
  const bin = mkBin({ graphify: true }); const p = proj(); writeFileSync(join(p, '.gitignore'), 'node_modules/\n');
  const r = cli(bin, ['setup', p]); assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /IGNORE created/); assert.match(r.out, /GITIGNORE added/); assert.match(r.out, /UPDATE graphify update \. ok/); assert.match(r.out, /CLAUDE skipped \(opt-in/); assert.match(r.out, /2\tbig\.min\.js/); assert.doesNotMatch(r.out, /RECORD /);
  assert.equal(readFileSync(join(p, '.gitignore'), 'utf8'), 'node_modules/\ngraphify-out/\n'); assert.equal(readFileSync(join(p, '.graphifyignore'), 'utf8'), G.DEFAULT_GRAPHIFYIGNORE);
  assert.deepEqual(bin.calls(), ['graphify update .'], 'claude install is opt-in');
  const rc = cli(bin, ['setup', p, '--claude']); assert.equal(rc.code, 0, rc.out); assert.match(rc.out, /CLAUDE graphify claude install ok/); assert.match(rc.out, /CLAUDE changed: CLAUDE\.md/); assert.ok(existsSync(join(p, 'CLAUDE.md')));
  writeFileSync(join(p, '.graphifyignore'), 'mine/\n'); const before = readFileSync(join(p, '.gitignore'), 'utf8');
  const r2 = cli(bin, ['setup', p, '--claude']); assert.equal(r2.code, 0); assert.match(r2.out, /IGNORE kept/); assert.match(r2.out, /GITIGNORE kept/); assert.match(r2.out, /CLAUDE kept/);
  assert.equal(readFileSync(join(p, '.graphifyignore'), 'utf8'), 'mine/\n'); assert.equal(readFileSync(join(p, '.gitignore'), 'utf8'), before);
  assert.equal(bin.calls().filter((c) => c === 'graphify claude install').length, 1);
  assert.ok(!bin.calls().some((c) => /extract|label|^graphify install/.test(c)), 'no LLM extraction, no global registration by default');
  const r3 = cli(bin, ['setup', p, '--register-global']); assert.equal(r3.code, 0); assert.ok(bin.calls().includes('graphify install'));
});
test('setup: no .gitignore yet -> created; refuses home / root / a file; BLOCKED without graphify', { skip: SKIP }, () => {
  const bin = mkBin({ graphify: true }); const p = proj(); assert.equal(cli(bin, ['setup', p]).code, 0); assert.equal(readFileSync(join(p, '.gitignore'), 'utf8'), 'graphify-out/\n');
  assert.equal(cli(bin, ['setup', HOME]).code, 2); assert.equal(cli(bin, ['setup', '/']).code, 2); assert.equal(cli(bin, ['setup', join(p, '.gitignore')]).code, 2); assert.equal(cli(bin, ['setup', join(p, 'nope')]).code, 2); assert.equal(cli(bin, ['setup', p, '--weird']).code, 2);
  const none = mkBin(); const q = proj(); const r = cli(none, ['setup', q], { env: { PATH: [none.dir, NODEDIR].join(':') } }); assert.equal(r.code, 3); assert.match(r.out, /BLOCKED/); assert.ok(!existsSync(join(q, '.graphifyignore')), 'nothing written without graphify');
});
test('telemetry: doctor / install / setup emit llm:false events; unknown subcommand is a usage error', { skip: SKIP }, () => {
  const bin = mkBin({ graphify: true }); cli(bin, ['doctor']); cli(bin, ['setup', proj()]);
  const dir = join(AIH, 'events'); const ev = readdirSyncSafe(dir).flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((e) => /^graphify\./.test(e.type));
  assert.ok(ev.some((e) => e.type === 'graphify.doctor') && ev.some((e) => e.type === 'graphify.setup')); for (const e of ev) { assert.equal(e.llm, false); assert.equal(e.meta.llm, false); }
  assert.equal(cli(bin, ['frobnicate']).code, 2);
});
import { readdirSync } from 'node:fs';
function readdirSyncSafe(d) { try { return readdirSync(d); } catch { return []; } }

// ---------------------------------------------------------------- guard + agent
const gverdict = (command, agent) => { const home = tempHome('aih-gg-'); const root = join(home, '.claude', 'ai-house'); mkdirSync(root, { recursive: true });
  const input = JSON.stringify({ session_id: 's', cwd: home, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...(agent ? { agent_id: 'a1', agent_type: 'graphify-setup' } : {}) });
  const r = run(GUARD, [], { home, input, env: { AI_HOUSE_ROOT: root } }); rmSync(home, { recursive: true, force: true }); return r.out ? JSON.parse(r.out).hookSpecificOutput.permissionDecision : 'silent'; };
test('guard: agents may run house.mjs graphify doctor|setup|install (setup --register-global is denied for agents)', () => {
  const house = `node ${HOUSE}`;
  for (const sub of ['doctor', 'doctor --json', 'setup .', 'setup . --claude', 'install', 'install --approval A-x1']) assert.equal(gverdict(`${house} graphify ${sub}`, true), 'silent', sub);
  assert.equal(gverdict('aih graphify setup /tmp/x', true), 'silent');
  for (const c of [`${house} graphify setup . --register-global`, 'aih graphify setup x --register-global', `${house} graphify setup . \\\n --register-global`]) assert.equal(gverdict(c, true), 'deny', c);
  assert.equal(gverdict(`${house} graphify setup . --register-global`, false), 'silent', 'owner / main session may');
});
test('guard: raw graphify installers (all shapes) are denied for agents and asked for the main session', () => {
  const bad = ['uv tool install graphifyy', 'pipx install graphifyy', 'pip install --user graphifyy', 'pip3 install graphifyy', 'python3 -m pip install --user graphifyy', 'bash -c "uv tool install graphifyy"', 'uv pip install graphifyy', 'py -3 -m pip install graphifyy',
    'uvx --from graphifyy graphify --help', 'uvx graphifyy', 'uv run --with graphifyy graphify', 'uv add graphifyy', 'pip install graphify', 'pip install git+https://example.com/x/graphify.git', 'pip3.12 install graphifyy', 'pip -q install graphifyy',
    'uv --quiet tool install graphifyy', 'python3 -mpip install graphifyy', 'uv tool install \\\n  graphifyy', 'pip install \\\n graphifyy', 'cd x && pip install graphifyy==1.0', 'echo hi; pipx run graphifyy', 'sudo pip install graphifyy', 'FOO=1 uv tool install "graphifyy[all]"', '/usr/bin/python3 -m pip install graphifyy', 'sh -c \'pip install graphifyy\'', 'pip install -U graphifyy'];
  for (const c of bad) { assert.equal(gverdict(c, true), 'deny', 'agent: ' + c); assert.equal(gverdict(c, false), 'ask', 'main: ' + c); }
});
test('guard: false positives stay allowed (grep, commit message, other packages, graphify CLI itself)', () => {
  const ok = ['grep "pip install graphifyy" README.md', 'git commit -m "docs: uv tool install graphifyy"', 'echo "pipx install graphifyy"', 'cat docs/graphifyy.md', 'pip install requests', 'uv tool install ruff', 'pipx install black', 'graphify update .', 'git log --grep="pip install graphify"', 'pip install graphify-mcp-extra'];
  for (const c of ok) for (const agent of [true, false]) assert.equal(gverdict(c, agent), 'silent', (agent ? 'agent: ' : 'main: ') + c);
});
test('agent graphify-setup: light tier, read-only tools, protocol block, org node under the knowledge manager', () => {
  const t = readFileSync(join(REPO, 'agents', 'graphify-setup.md'), 'utf8');
  assert.match(t, /^name: graphify-setup$/m); assert.match(t, /^tools: Read, Grep, Glob, Bash$/m); assert.match(t, /^disallowedTools: Agent, Edit, Write, NotebookEdit$/m); assert.match(t, /^model: haiku$/m);
  assert.ok(t.includes('<!-- ai-house:protocol v2 -->') && t.includes('<!-- /ai-house:protocol -->')); assert.match(t, /approval request install/); assert.match(t, /graphify --version/);
  const org = JSON.parse(readFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), 'utf8')); const n = org.nodes.find((x) => x.id === 'graphify-setup');
  assert.deepEqual([n.tier, n.kind, n.department, n.reportsTo], ['light', 'agent', 'knowledge', 'graphify-knowledge-manager']);
});
test('i18n: graphify namespace has Slovak twins with the same placeholders', () => {
  const en = JSON.parse(readFileSync(join(REPO, 'ai-house/lib/messages/graphify.en.json'), 'utf8')); const sk = JSON.parse(readFileSync(join(REPO, 'ai-house/lib/messages/graphify.sk.json'), 'utf8'));
  assert.deepEqual(Object.keys(sk).sort(), Object.keys(en).sort());
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(','); for (const k of Object.keys(en)) assert.equal(ph(sk[k]), ph(en[k]), k);
});

// ---------------------------------------------------------------- security review follow-ups
test('refuseSetupDir: root, home and any ancestor of home are refused; case-insensitive on win32; siblings and children allowed', () => {
  assert.equal(G.refuseSetupDir('C:\\', 'C:\\Users\\Me', 'win32'), true); assert.equal(G.refuseSetupDir('C:\\Users', 'C:\\Users\\Me', 'win32'), true);
  assert.equal(G.refuseSetupDir('c:\\users\\ME', 'C:\\Users\\Me', 'win32'), true); assert.equal(G.refuseSetupDir('C:\\Users\\Me\\proj', 'C:\\Users\\Me', 'win32'), false); assert.equal(G.refuseSetupDir('D:\\proj', 'C:\\Users\\Me', 'win32'), false);
  assert.equal(G.refuseSetupDir('/', '/srv/h', 'linux'), true); assert.equal(G.refuseSetupDir('/srv', '/srv/h', 'linux'), true); assert.equal(G.refuseSetupDir('/SRV/h', '/srv/h', 'linux'), false, 'POSIX is case-sensitive'); assert.equal(G.refuseSetupDir('/srv/h/p', '/srv/h', 'linux'), false);
});
test('filterPath drops relative, node_modules, project and temp entries (both platforms)', () => {
  assert.equal(G.filterPath('.:rel:/a/node_modules/.bin:/proj:/proj/bin:/tmp/x:/ok:/usr/bin::', { platform: 'linux', roots: ['/proj'], tmpDirs: ['/tmp'] }), '/ok:/usr/bin');
  assert.equal(G.filterPath('C:\\proj\\bin;C:\\Tools;.\\x;C:\\a\\Node_Modules\\.bin;C:\\Temp\\z', { platform: 'win32', roots: ['c:\\PROJ'], tmpDirs: ['C:\\temp'] }), 'C:\\Tools');
});
test('findInstallApproval: a decision time in the future is rejected', () => {
  const now = Date.parse('2026-12-02T12:00:00Z'); const a = { id: 'A1', kind: 'install', subject: { package: 'graphifyy' }, status: 'APPROVED', decidedVia: 'gui', created: '2026-12-02T11:00:00Z' };
  assert.equal(G.findInstallApproval([{ ...a, decidedAt: '2026-12-03T12:00:00Z' }], { now }).reason, 'rejected');
  assert.equal(G.findInstallApproval([{ ...a, decidedAt: '2026-12-02T12:00:30Z' }], { now }).approval.id, 'A1', 'small clock skew is fine');
});
test('child processes never see a project / relative / temp PATH entry; the install claim is atomic (second claim refused)', { skip: SKIP }, () => {
  fresh(); approve(); const bin = mkBin({ uv: true });
  // the fake uv records its PATH; a planted dir inside the project cwd and a relative entry must be gone
  writeFileSync(join(bin.dir, 'uv'), `#!/bin/sh\nD="$(dirname "$0")"; echo "uv $*" >> "$D/calls.log"; echo "$PATH" > "$D/path.txt"; cp "$D/graphify.tpl" "$D/graphify"; chmod +x "$D/graphify"\n`); chmodSync(join(bin.dir, 'uv'), 0o755);
  const w = proj(); mkdirSync(join(w, 'bin'));
  const r = cli(bin, ['install'], { cwd: w, env: { PATH: [bin.dir, '.', 'relative', join(w, 'bin'), join(HOME, 'x'), NODEDIR, '/usr/bin', '/bin'].join(':') } }); assert.equal(r.code, 0, r.out);
  const seen = readFileSync(join(bin.dir, 'path.txt'), 'utf8').trim().split(':'); for (const bad of ['.', 'relative', join(w, 'bin'), join(HOME, 'x')]) assert.ok(!seen.some((x) => x === bad || x.endsWith(bad)), 'PATH still has ' + bad);
  assert.ok(seen.includes(NODEDIR));
  const a = M.approvalRequest({ kind: 'install', title: 't', reason: 'r', subject: { package: 'graphifyy' } }); M.approvalDecide(a.id, 'APPROVED', '', 'owner', { via: 'gui' });
  M.approvalMarkConsumed(a.id, 'pkg:graphifyy#other-run'); assert.throws(() => M.approvalMarkConsumed(a.id, 'pkg:graphifyy#my-run'), /already used/);
});
test('setup: no writes through symlinks (.gitignore link refused, .graphifyignore link kept untouched, victim unchanged); home ancestors and symlinks to home refused', { skip: SKIP }, () => {
  const bin = mkBin({ graphify: true }); const p = proj(); const victim = join(HOME, 'victim.txt'); writeFileSync(victim, 'SAFE\n');
  symlinkSync(victim, join(p, '.gitignore')); let r = cli(bin, ['setup', p]); assert.equal(r.code, 2); assert.match(r.err, /symlink/); assert.equal(readFileSync(victim, 'utf8'), 'SAFE\n'); assert.ok(!existsSync(join(p, '.graphifyignore')), 'nothing written');
  rmSync(join(p, '.gitignore')); symlinkSync(victim, join(p, '.graphifyignore')); r = cli(bin, ['setup', p]); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /IGNORE kept/); assert.equal(readFileSync(victim, 'utf8'), 'SAFE\n');
  const dangling = proj(); symlinkSync(join(HOME, 'nope-target'), join(dangling, '.graphifyignore')); r = cli(bin, ['setup', dangling]); assert.equal(r.code, 0); assert.ok(!existsSync(join(HOME, 'nope-target')), 'a dangling link is not followed');
  const link = join(HOME, 'homelink'); symlinkSync(HOME, link); assert.equal(cli(bin, ['setup', link]).code, 2, 'symlink to home'); assert.equal(cli(bin, ['setup', dirname(HOME)]).code, 2, 'ancestor of home');
});
test('locate: pip --user folders are searched (~/Library/Python/3.x/bin on macOS)', { skip: process.platform !== 'darwin' ? 'macOS only' : false }, () => {
  const h = join(FAKES, 'machome'); mkdirSync(join(h, 'Library', 'Python', '3.12', 'bin'), { recursive: true }); writeFileSync(join(h, 'Library', 'Python', '3.12', 'bin', 'graphify'), FAKE_GRAPHIFY); chmodSync(join(h, 'Library', 'Python', '3.12', 'bin', 'graphify'), 0o755);
  const d = G.doctorReport({ env: { PATH: [NODEDIR, '/usr/bin'].join(':') }, platform: 'darwin', cwd: join(HOME, 'work'), home: h });
  assert.equal(d.found, true); assert.ok(d.path.endsWith(join('3.12', 'bin', 'graphify')));
});
