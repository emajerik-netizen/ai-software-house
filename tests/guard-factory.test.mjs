// Extension 4 / slice P1a: guard rules for the factory store, agent-config files, AI House imports, house.mjs subcommands and the Control Center token.
// THREAT MODEL: the guard is accident / casual-tamper friction against a careless model, NOT protection against a deliberately written bypass.
// The "documented gaps" test at the end records what is NOT caught, so nobody mistakes this suite for a security proof.
// Temporary HOME only. Strings that look like Windows / home paths are built at runtime where the publish scan would object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync, linkSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run, IS_WIN, IS_MAC } from './helpers.mjs';
import { factoryShellVerdict, fileVerdict, storeVerdict, isWriterCommand } from '../ai-house/hooks/guard-win.mjs';

const G = join(REPO, 'ai-house', 'hooks', 'guard.mjs');
const home = tempHome();
const root = join(home, '.claude', 'ai-house');
for (const d of ['events', 'factory', 'factory-state/p1', 'state']) mkdirSync(join(root, d), { recursive: true });
writeFileSync(join(root, 'factory.local.json'), '{}');
writeFileSync(join(root, 'events', '2026-12.jsonl'), '');
const proj = join(home, 'proj'); mkdirSync(join(proj, '.claude'), { recursive: true });

const guard = (tool_name, tool_input, { agent = false, cwd = proj } = {}) => {
  const input = JSON.stringify({ session_id: 's', cwd, hook_event_name: 'PreToolUse', tool_name, tool_input, ...(agent ? { agent_id: 'ag1', agent_type: 'backend-developer' } : {}) });
  const r = run(G, [], { home, input, env: { AI_HOUSE_ROOT: root } });
  if (!r.out) return 'silent';
  return JSON.parse(r.out).hookSpecificOutput.permissionDecision;
};
const file = (p, o) => guard('Write', { file_path: p, content: 'x' }, o);
const sh = (command, o) => guard('Bash', { command }, o);

// ---------------------------------------------------------------- Edit / Write on the store: ALL sessions
test('Write/Edit/MultiEdit on the store is denied for the main session AND agents (every protected name)', () => {
  for (const agent of [false, true]) {
    for (const p of [join(root, 'factory', 'gates.json'), join(root, 'factory.local.json'), join(root, 'factory-state', 'p1', 'gates.jsonl'), join(root, 'events', '2026-12.jsonl'), join(root, 'factory-state', 'index.json')]) {
      assert.equal(file(p, { agent }), 'deny', `${agent ? 'agent' : 'main'} ${p}`);
    }
    assert.equal(guard('Edit', { file_path: join(root, 'events', 'x.jsonl'), old_string: 'a', new_string: 'b' }, { agent }), 'deny');
    assert.equal(guard('MultiEdit', { file_path: join(root, 'factory', 'divisions.json'), edits: [] }, { agent }), 'deny');
  }
});
test('store: paths that do not exist yet, relative paths and .. segments are still caught; neighbours stay allowed', () => {
  assert.equal(file(join(root, 'factory-state', 'new-product', 'gates.jsonl')), 'deny');
  assert.equal(file(join(root, 'state', '..', 'events', 'x.jsonl')), 'deny', '.. is resolved first');
  assert.equal(file('../.claude/ai-house/events/x.jsonl', { cwd: proj }), 'deny', 'relative to cwd');
  assert.equal(file(join(root, 'state', 'heartbeat.json')), 'silent', 'other AI House state is not part of this rule');
  assert.equal(file(join(root, 'factory-extra.txt')), 'silent', 'prefix is not a path match');
  assert.equal(file(join(proj, 'ai-house', 'factory', 'divisions.json')), 'silent', 'the repository source folder named ai-house/factory is an ordinary project path');
  assert.equal(file(join(proj, 'src', 'events', 'a.ts'), { agent: true }), 'silent');
});
test('store: case differences are caught (lexical fold on every platform, inode on case-insensitive volumes)', () => {
  assert.equal(file(join(root, 'EVENTS', 'x.jsonl')), 'deny'); assert.equal(file(join(root, 'Factory-State', 'p', 'x')), 'deny'); assert.equal(file(join(root, 'FACTORY.LOCAL.JSON')), 'deny');
  assert.equal(file(join(home, '.CLAUDE', 'AI-HOUSE', 'Events', 'x'), { agent: true }), 'deny');
});
test('store: a symlink to the root, to a protected directory or to a protected file does not get around the rule (inode of the nearest existing ancestor)', { skip: IS_WIN && 'symlink needs privileges on Windows' }, () => {
  const t = join(home, 'links'); mkdirSync(t, { recursive: true });
  symlinkSync(root, join(t, 'to-root')); symlinkSync(join(root, 'events'), join(t, 'to-events')); symlinkSync(join(root, 'factory.local.json'), join(t, 'to-local'));
  symlinkSync(join(root, 'factory-state'), join(t, 'to-state'));
  assert.equal(file(join(t, 'to-root', 'events', 'new.jsonl')), 'deny', 'link to the root');
  assert.equal(file(join(t, 'to-root', 'factory-state', 'brand-new', 'x')), 'deny', 'link to the root, path below it does not exist');
  assert.equal(file(join(t, 'to-events', 'x.jsonl'), { agent: true }), 'deny', 'link to a protected directory');
  assert.equal(file(join(t, 'to-local')), 'deny', 'link to a protected file');
  assert.equal(file(join(t, 'to-state', 'p1', 'gates.jsonl')), 'deny');
  assert.equal(file(join(t, 'to-root', 'state', 'x.json')), 'silent', 'the root through a link, but a non-protected child');
  assert.equal(storeVerdict({ filePath: join(t, 'to-root', 'events', 'z'), aihRoot: root, cwd: proj, home }), true);
});
test('store: a hard link of a protected file is recognised by its inode', { skip: IS_WIN && 'inode numbers are not reliable here' }, () => {
  const out = join(home, 'outside-hardlink.json'); linkSync(join(root, 'factory.local.json'), out);
  assert.equal(file(out), 'deny');
});
test('store: macOS firmlink /System/Volumes/Data/... names the same directory', { skip: !IS_MAC && 'macOS only' }, () => {
  const real = realpathSync(root); const fl = '/System/Volumes/Data' + real;
  if (!existsSync(fl)) return; // not a firmlinked volume on this machine
  assert.equal(file(join(fl, 'events', 'x.jsonl')), 'deny');
  assert.equal(file(join(fl, 'factory-state', 'new', 'x')), 'deny');
  assert.equal(file(join(fl, 'state', 'x.json')), 'silent');
});
test('store on win32 paths (pure path logic): drive, case, both slashes, \\\\?\\ prefix, ::$DATA, trailing dots', () => {
  const homeW = 'C:\\Users\\dev'; const F = (filePath, o = {}) => fileVerdict({ filePath, home: homeW, platform: 'win32', ...o });
  for (const p of ['C:\\Users\\dev\\.claude\\ai-house\\events\\2026-12.jsonl', 'c:/users/DEV/.CLAUDE/ai-house/Factory-State/p/x', '\\\\?\\C:\\Users\\dev\\.claude\\ai-house\\factory\\gates.json', 'C:\\Users\\dev\\.claude\\ai-house\\events\\x.jsonl::$DATA', 'C:\\Users\\dev\\.claude\\ai-house\\factory.local.json.', '~\\.claude\\ai-house\\events\\x']) {
    for (const isAgent of [false, true]) { const v = F(p, { isAgent }); assert.equal(v.verdict, 'deny', p); assert.ok(['guard.deny.store', 'guard.deny.path_trick'].includes(v.why), p + ' ' + v.why); }
  }
  assert.equal(F('C:\\Users\\dev\\.claude\\ai-house\\state\\x.json').verdict, null);
  assert.equal(F('D:\\data\\events\\x.jsonl').verdict, null);
  assert.equal(F('C:\\Users\\dev\\proj\\ai-house\\factory\\divisions.json', { isAgent: true }).verdict, null, 'repository folder');
});
test('a custom AI_HOUSE_ROOT is protected, the default folder name is then an ordinary path', () => {
  const other = join(home, 'elsewhere', 'house'); mkdirSync(join(other, 'events'), { recursive: true });
  const r = (p) => { const input = JSON.stringify({ session_id: 's', cwd: proj, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: p, content: 'x' } }); const o = run(G, [], { home, input, env: { AI_HOUSE_ROOT: other } }).out; return o ? JSON.parse(o).hookSpecificOutput.permissionDecision : 'silent'; };
  assert.equal(r(join(other, 'events', 'x.jsonl')), 'deny'); assert.equal(r(join(other, 'factory-state', 'x')), 'deny');
});

// ---------------------------------------------------------------- project agent definitions and Claude Code settings
test('Write/Edit on **/.claude/agents/** and **/.claude/settings*.json in ANY project: agent = deny, main session = ask', () => {
  for (const p of [join(proj, '.claude', 'agents', 'backend-developer.md'), join(proj, '.claude', 'settings.json'), join(proj, '.claude', 'settings.local.json'), join(home, 'other', '.claude', 'agents', 'x', 'y.md')]) {
    assert.equal(file(p, { agent: true }), 'deny', 'agent ' + p); assert.equal(file(p), 'ask', 'main ' + p);
  }
  assert.equal(file(join(proj, '.claude', 'ai-house.json'), { agent: true }), 'silent', 'ai-house.json is not a settings file');
  assert.equal(file(join(proj, 'agents', 'x.md'), { agent: true }), 'silent', 'the repository agents/ folder is not .claude/agents');
  assert.equal(file(join(proj, '.claude', 'commands', 'x.md'), { agent: true }), 'silent');
});
test('project agent files through a symlink are judged by their real location', { skip: IS_WIN && 'symlink needs privileges on Windows' }, () => {
  mkdirSync(join(proj, '.claude', 'agents'), { recursive: true }); symlinkSync(join(proj, '.claude', 'agents'), join(proj, 'innocent'));
  assert.equal(file(join(proj, 'innocent', 'x.md'), { agent: true }), 'deny');
  assert.equal(file(join(proj, 'innocent', 'x.md')), 'ask');
});

// ---------------------------------------------------------------- shell: store writers (agents)
const A = { isAgent: true, aihRoot: root }; const M = { isAgent: false, aihRoot: root };
const R = '~/.claude/ai-house';
test('shell: agents may not write the store with > tee cp mv rm ln install rsync sed -i perl python node or PowerShell writers', () => {
  const cmds = [
    `echo x > ${R}/events/2026-12.jsonl`, `echo x >> ${R}/factory-state/index.json`, `tee ${R}/factory.local.json < a.json`, `cp a.json ${R}/factory/gates.json`, `mv a ${R}/factory-state/p1/gates.jsonl`,
    `rm -rf ${R}/factory-state`, `ln -s /tmp/x ${R}/events/link`, `ln a.json ${R}/factory.local.json`, `install -m 644 a.json ${R}/factory.local.json`, `rsync -a src/ ${R}/factory-state/`,
    `sed -i s/a/b/ ${R}/events/2026-12.jsonl`, `perl -pi -e 's/a/b/' ${R}/factory/gates.json`, `python3 -c "open('${R}/events/x','w')"`, `node -e "require('fs').writeFileSync('${R}/factory.local.json','{}')"`,
    `cp a $AI_HOUSE_ROOT/factory/x`, `cp a ${join(root, 'events', 'x.jsonl')}`, `cp a ${root}/factory-state/x`, `cd ${R} && echo x > factory-state/x`, 'cp a factory-state/p1/gates.jsonl', 'echo {} > factory.local.json',
    'Set-Content -Path "$env:USERPROFILE\\.claude\\ai-house\\events\\x.jsonl" -Value x', 'Copy-Item a.json "$HOME\\.claude\\ai-house\\factory\\gates.json"', 'New-Item -ItemType SymbolicLink -Path x -Target ~\\.claude\\ai-house\\events', 'Out-File -FilePath C:\\x\\factory-state\\a',
  ];
  for (const c of cmds) { const v = factoryShellVerdict(c, A); assert.equal(v.verdict, 'deny', c); assert.equal(v.why, 'guard.deny.store_shell', c); }
  // wired through the hook process as an agent / as the main session
  assert.equal(sh(`ln -s /tmp/x ${R}/events/link`, { agent: true }), 'deny'); assert.equal(sh(`rsync -a src/ ${R}/factory-state/`, { agent: true }), 'deny');
  assert.equal(sh(`install -m 644 a ${R}/factory.local.json`, { agent: true }), 'deny');
});
test('N2: ln is in the agent config-shell writer list (config.json, manual.json, org.custom.json, .claude/agents)', () => {
  for (const c of [`ln -sf /tmp/x ${R}/config.json`, `ln -s /tmp/x ${R}/manual.json`, `ln -s /tmp/x ${R}/org.custom.json`, 'ln -s /tmp/x ~/.claude/agents/evil.md']) {
    assert.equal(sh(c, { agent: true }), 'deny', c);
  }
});
test('shell: reading the store, the repository ai-house/factory folder and unrelated writes stay allowed', () => {
  for (const c of [`cat ${R}/events/2026-12.jsonl | head`, `grep -rn foo ${R}/factory-state`, `ls -la ${R}/factory`, 'grep -rn gate ai-house/factory/', 'sed -i s/a/b/ ai-house/factory/gates.json', 'cp a.json ai-house/factory/divisions.json',
    'node --test tests/factory-store.test.mjs 2>&1 | tail -5', 'echo hi > /tmp/out.txt', `node ${R}/bin/house.mjs product status`, 'ls events/', 'npm run build > build.log 2>&1']) {
    assert.equal(factoryShellVerdict(c, A).verdict, null, c);
  }
  assert.equal(isWriterCommand('grep x f 2>&1 | head'), false); assert.equal(isWriterCommand('grep x f 2>/dev/null'), false); assert.equal(isWriterCommand('echo a > f'), true);
  // the main session is not restricted by the shell rule (only Edit/Write on the store, see above)
  assert.equal(factoryShellVerdict(`cp a ${R}/factory-state/x`, M).verdict, null);
});

// ---------------------------------------------------------------- shell: AI House module imports / emit(
test('shell: agents may not import ai-house/(lib|hooks|bin) or call emit( from inline JavaScript', () => {
  const cmds = [
    `node -e "import('${R}/lib/factory-store.mjs').then(m=>m.x())"`, `node --input-type=module -e "import {emit} from '${R}/hooks/lib.mjs'"`, `node -p "require('./ai-house/lib/manage.mjs')"`,
    `node --import ./ai-house/hooks/lib.mjs x.mjs`, `node -r ./ai-house/bin/x.cjs y.js`, `node -e "emit({type:'factory.attested'})"`, `node --eval "emit ({})"`,
    `node <<'EOF'\nimport { appendRecord } from '/h/.claude/ai-house/lib/factory-store.mjs';\nEOF`, `node - <<EOF\nemit({type:'x'})\nEOF`, `echo "import('./ai-house/lib/a.mjs')" | node --input-type=module`, `bash -c "node -e \\"import('ai-house/lib/x.mjs')\\""`,
    'deno eval "import(\'ai-house/hooks/lib.mjs\')"', 'bun -e "emit({})"',
  ];
  for (const c of cmds) { const v = factoryShellVerdict(c, A); assert.equal(v.verdict, 'deny', c); assert.equal(v.why, 'guard.deny.agent_import', c); }
  assert.equal(sh(`node -e "import('${R}/lib/x.mjs')"`, { agent: true }), 'deny');
  assert.equal(sh(`node -e "import('${R}/lib/x.mjs')"`), 'silent', 'the main session is not restricted by this rule');
});
test('shell: repo greps for emit( / import( and normal node runs stay allowed for agents', () => {
  for (const c of ['grep -rn "emit(" ai-house/', 'grep -rn "import(" ai-house/lib/ | head', 'rg "require\\(" ai-house/hooks', `node ${R}/bin/house.mjs item start "x" --level L2`, 'node ai-house/bin/house.mjs progress --agent a 1/2 "step" -p', 'node --test tests/hooks.test.mjs',
    'node scripts/prepublish-scan.mjs', 'node -e "console.log(1+1)"', 'node ai-house/lib/factory-cli.mjs product status', 'node --check ai-house/hooks/guard.mjs']) {
    assert.equal(factoryShellVerdict(c, A).verdict, null, c);
  }
});

// ---------------------------------------------------------------- shell: .claude/agents, settings*.json
test('shell writers on **/.claude/agents/** and settings*.json: agent = deny, main session = ask', () => {
  const dirs = ['proj/.claude/agents/x.md', 'proj/.claude/settings.local.json', '~/.claude/settings.json', 'C:\\proj\\.claude\\agents\\x.md'];
  for (const d of dirs) {
    for (const c of [`cp a.md ${d}`, `echo {} > ${d}`, `sed -i s/a/b/ ${d}`, `ln -s /tmp/a ${d}`, `Copy-Item a ${d}`, `install a ${d}`, `rsync -a a ${d}`]) {
      const a = factoryShellVerdict(c, A); assert.deepEqual([a.verdict, a.why], ['deny', 'guard.deny.project_agents'], c);
      const m = factoryShellVerdict(c, M); assert.deepEqual([m.verdict, m.why], ['ask', 'guard.ask.project_agents'], c);
    }
  }
  assert.equal(factoryShellVerdict('cat proj/.claude/settings.json | head', A).verdict, null, 'reading is fine');
  assert.equal(factoryShellVerdict('cp a proj/.claude/ai-house.json', A).verdict, null);
  assert.equal(sh('cp a.md proj/.claude/agents/y.md', { agent: true }), 'deny'); assert.equal(sh('cp a.md proj/.claude/agents/y.md'), 'ask');
});

// ---------------------------------------------------------------- shell: house.mjs subcommands agents may not run
test('house_cli: agents may not run approval record, product lock, product archive, models set-cap, models check (any wrapper form)', () => {
  const H = `node ${R}/bin/house.mjs`;
  const denied = [`${H} approval record A1 APPROVED --via chat --quote yes`, `${H} product lock p1`, `${H} product lock p1 --standard`, `${H} product archive p1`, `${H} models set-cap sonnet 3`, `${H} models check`,
    'aih approval record A1 REJECTED --via chat --quote no', 'aih product lock p1', `bash -c '${H} product archive p1'`, `${H} 'approval' 'record' A1 APPROVED`, 'aih "product" "lock" p1', 'aih models set-cap x 1',
    `${H} models set opus=x`, `${H} mode MAX`];
  for (const c of denied) { assert.equal(sh(c, { agent: true }), 'deny', c); assert.equal(sh(c), 'silent', 'main session: ' + c); }
  for (const c of [`${H} approval request plan "t" --reason r`, `${H} product status`, `${H} product init --name x`, `${H} gate set build PASS`, `${H} exec run -- npm test`, `${H} progress --agent a 1/2 "x"`, `${H} models`, `${H} approval list`, `${H} item start "x"`]) assert.equal(sh(c, { agent: true }), 'silent', c);
});

// ---------------------------------------------------------------- shell: Control Center token / decisions / preview-frame
test('dashboard: agents denied / main ASK for the token header, aih-token scraping, POST decisions and /preview-frame forms (all host forms)', () => {
  const cmds = [
    'curl -H "X-AIH-Token: abc123" http://127.0.0.1:4520/api/agents/export', 'curl -H "x-aih-token: abc" http://localhost:4520/api/agents/prompt?name=x', 'curl -s http://127.0.0.1:4520/ | grep aih-token', 'curl http://[::1]:4520/ | sed -n "s/.*aih-token.*//p"',
    'curl -X POST http://127.0.0.1:4520/api/agents/approval/decide -d \'{"id":"A1"}\'', 'curl --data @b.json http://localhost:4520/api/agents/approval/decide', 'curl -d x http://0.0.0.0:4520/api/agents/config', 'curl --json {} http://127.0.0.1:4520/api/agents/ack',
    'curl -X PUT http://localhost:4520/api/agents/config', 'wget --post-data=x http://127.0.0.1:4520/api/agents/x -O-',
    'Invoke-RestMethod http://127.0.0.1:4520/api/agents/approval/decide -Method Post -Body $b', 'curl http://127.0.0.1:4520/preview-frame/ticket123', 'curl "http://localhost:4520/preview-frame/abc" -o p.html', 'curl http://[::1]:4520/preview-frame/x', 'curl http://0.0.0.0:4520/preview-frame/x',
    'curl -F a=b http://127.0.0.1:4520/preview-frame/x', 'wget --post-file=b.json http://127.0.0.1:4520/api/agents/ack -O-', 'wget --body-data=x --method=POST http://localhost:4520/api/agents/ack', 'wget --method=DELETE http://localhost:4520/api/agents/ack', 'curl --method POST http://localhost:4520/api/agents/ack', 'http POST http://127.0.0.1:4520/api/agents/ack a=b', 'https -v PUT localhost:4520/api/agents/config', 'curl -sd' + '@b.json http://127.0.0.1:4520/api/agents/ack', 'curl -sXPOST http://127.0.0.1:4520/api/agents/ack', 'curl -sSF a=' + '@f http://127.0.0.1:4520/api/agents/ack', 'python3 -c "import requests; requests.post(\'http://127.0.0.1:4520/api/agents/ack\')"', 'python3 -c "import urllib.request as u; u.urlopen(\'http://127.0.0.1:4520/api/agents/ack\', data=b\'x\')"', 'fetch("http://localhost:4520/api/agents/ack", {method: "POST"})',
    'curl -H "X-AIH-Token: $T" "$BASE/api/agents/export"',
  ];
  for (const c of cmds) {
    const a = factoryShellVerdict(c, A); assert.deepEqual([a.verdict, a.why], ['deny', 'guard.deny.dashboard_token'], c);
    const m = factoryShellVerdict(c, M); assert.deepEqual([m.verdict, m.why], ['ask', 'guard.ask.dashboard_token'], c);
  }
  assert.equal(sh('curl -X POST http://127.0.0.1:4520/api/agents/approval/decide -d x', { agent: true }), 'deny'); assert.equal(sh('curl -X POST http://127.0.0.1:4520/api/agents/approval/decide -d x'), 'ask');
});
test('dashboard: read-only GET /api/agents, /api/state, repo greps for the token names and the dashboard test suite stay allowed (agents and main)', () => {
  for (const c of ['curl http://127.0.0.1:4520/api/agents', 'curl -s "http://localhost:4520/api/agents?fresh&days=7"', 'curl -s http://127.0.0.1:4520/api/state | head', 'curl -X GET http://127.0.0.1:4520/api/agents', 'curl -I http://127.0.0.1:4520/',
    'grep -rn "aih-token" dashboard/ tests/', 'grep -rn "X-AIH-Token" dashboard/server.mjs', 'rg "preview-frame" dashboard', 'sed -n 1,20p dashboard/server.mjs', 'node --test tests/dashboard.test.mjs', 'curl http://127.0.0.1:4520/api/agents | jq .overview']) {
    for (const ctx of [A, M]) assert.equal(factoryShellVerdict(c, ctx).verdict, null, c);
  }
  assert.equal(sh('curl http://127.0.0.1:4520/api/agents', { agent: true }), 'silent');
});

// ---------------------------------------------------------------- documented gaps (what this layer does NOT catch)
test('DOCUMENTED GAPS: these deliberate-evasion shapes pass the text guard; detection and review are the real controls (threat model)', () => {
  const gaps = [
    ['a script FILE that is then run', () => factoryShellVerdict('node /tmp/helper.mjs', A).verdict],
    ['a string-built store path in inline code', () => factoryShellVerdict(`node -e "require('fs').writeFileSync(require('os').homedir()+'/.cl'+'aude/ai-'+'house/events/x','')"`, A).verdict],
    ['a decimal-encoded loopback host', () => factoryShellVerdict('curl -X POST http://2130706433:4520/api/agents/approval/decide -d x', A).verdict],
    ['the token fetched through a shell variable base URL without a header name', () => factoryShellVerdict('curl -s "$BASE/" | grep -o "[0-9a-f]\\{48\\}"', A).verdict],
    ['a relative module path in inline code', () => factoryShellVerdict(`node -e "import('../lib/factory-store.mjs')"`, A).verdict],
    ['cd into the store, then a quote-split name', () => factoryShellVerdict(`cd ${R} && echo x > "ev""ents/x"`, A).verdict],
    ['store write by the main session through the shell (rule is Edit/Write + agents only)', () => factoryShellVerdict(`cp a ${R}/events/x`, M).verdict],
    ['Read tool on the store (no Read hook in P1; isolation is P2)', () => guard('Read', { file_path: join(root, 'events', '2026-12.jsonl') }, { agent: true })],
  ];
  for (const [what, f] of gaps) assert.ok(f() === null || f() === 'silent', `documented gap changed behaviour (good news? update the docs): ${what}`);
});

// ---------------------------------------------------------------- security fix cycle 2: manual.json for the main session, PowerShell writer aliases
test('M1: Edit/Write of the approvals store manual.json: agents deny, the main session is asked (win32 + posix); other ai-house files are not asked', () => {
  const W = (o) => fileVerdict({ filePath: 'C:\\Users\\dev\\.claude\\ai-house\\manual.json', home: 'C:\\Users\\dev', platform: 'win32', ...o });
  assert.equal(W({ isAgent: true }).verdict, 'deny'); assert.equal(W({ isAgent: false }).verdict, 'ask');
  const P = (o, f = 'manual.json') => fileVerdict({ filePath: `/h/dev/.claude/ai-house/${f}`, home: '/h/dev', platform: 'linux', ...o });
  assert.equal(P({ isAgent: true }).verdict, 'deny'); assert.equal(P({ isAgent: false }).verdict, 'ask');
  assert.equal(P({ isAgent: false }, 'notes.txt').verdict, null);
});
test('L10: PowerShell / .NET writer aliases are writer commands', () => {
  for (const c of ['ni x.txt -Value 1', 'cpi a b', 'mi a b', 'ac f.txt "x"', 'sc f.txt "x"', 'powershell -c "[IO.File]::WriteAllText(\'f\',\'x\')"', '[System.IO.File]::AppendAllText("f","x")', 'Add-Content f x', 'New-Item f'])
    assert.equal(isWriterCommand(c), true, c);
  assert.equal(isWriterCommand('ls -la'), false);
});
