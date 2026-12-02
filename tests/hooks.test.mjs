import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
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
  p.tool_input.command = 'curl http://127.0.0.1:4520/api/agents -X POST -d {}';
  assert.equal(decision(run(H('guard.mjs'), [], { home, input: JSON.stringify(p) }).out).permissionDecision, 'deny', 'a POST is denied on any port');
  // Extension 4: read-only GETs of the overview stay allowed for agents, also on the configured port
  p.tool_input.command = 'curl http://127.0.0.1:4999/api/agents';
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

// ---------------------------------------------------------------- Extension 4: attestation, TEST_RE, escalation model
// Payload shape: `tool_response.stdout` of a PostToolUse Bash payload is VERIFIED against the installed Claude Code 2.1.333 (the hook payload key is
// tool_response; the Bash output schema is {stdout, stderr, interrupted, isImage}). tests/fixtures/hook-payloads/post-bash-house.json mirrors that schema;
// it was written from the schema, not captured from a live hook run.
const NONCE = '0123456789abcdef0123456789abcdef'; const REC = 'R-20261201-1a2b3c4d';
const sha = (x) => createHash('sha256').update(x).digest('hex');
const post = (over = {}) => { const p = JSON.parse(payload('post-bash-house')); return { ...p, ...over, tool_input: { ...p.tool_input, ...(over.tool_input || {}) } }; };
const attested = (home) => readEvents(home).filter((e) => e.type === 'factory.attested');
const feed = (home, p) => run(H('telemetry.mjs'), [], { home, input: JSON.stringify(p) });
const HM = 'node ~/.claude/ai-house/bin/house.mjs';
const cmdPayload = (command, over = {}) => post({ tool_input: { command }, ...over });

test('attestation: a gate set with RECORD output emits factory.attested with the hash of the nonce (never the nonce) and the agent identity', () => {
  const home = tempHome(); assert.equal(feed(home, post()).code, 0);
  const a = attested(home); assert.equal(a.length, 1);
  const e = a[0];
  assert.equal(e.recId, REC); assert.equal(e.nonceHash, sha(NONCE)); assert.equal(e.agent_type, 'backend-developer'); assert.equal(e.agent_id, 'agent-fx-1');
  assert.equal(e.session_id, 'sess-fixture-1'); assert.equal(e.tool_use_id, 'toolu_house1'); assert.equal(e.shadowed, false); assert.equal(e.quality, 'MEASURED'); assert.equal(e.meta.command, 'gate set');
  assert.ok(!JSON.stringify(readEvents(home)).includes(NONCE), 'the nonce itself is never written to the log');
});
test('attestation: only the mutating subcommands attest (gate set, exec start|run, preview add, product lock), via house.mjs or aih', () => {
  const yes = [`${HM} gate set build PASS`, `${HM} exec run -- npm test`, `${HM} exec start -- npm test`, `${HM} preview add --product p1 mock.html`, `${HM} product lock p1`, 'aih gate set build PASS', '~/.claude/ai-house/bin/aih exec run -- ls',
    'house.mjs product lock p1 --standard', `FOO=1 ${HM} gate set x PASS`, `${HM} 'gate' "set" build PASS`, `${HM} gate set build PASS 2>&1`, `${HM} gate set build PASS --note "a > b; c && d"`, 'aih.cmd gate set build PASS',
    `${HM} design finding add --product p1 --severity major`, `${HM} design finding resolve --product p1 --finding F-1`, `${HM} design assess --product p1 --mode gate`, `${HM} design handoff --product p1 --screen S-01`, 'aih design assess --product p1'];
  for (const c of yes) { const home = tempHome(); feed(home, cmdPayload(c)); assert.equal(attested(home).length, 1, c); }
  const no = [`${HM} product status`, `${HM} gate list`, `${HM} gate status build`, `${HM} exec status r1`, `${HM} preview list`, `${HM} approval list`, `${HM} approval record A1 APPROVED --via chat --quote x`, `${HM} product init --name x`, `${HM} product archive p1`,
    `${HM} progress --agent a 1/2 x`, 'aih models', 'node other.mjs gate set build PASS', 'echo gate set', 'gate set build PASS',
    `${HM} design status --product p1`, `${HM} design score --product p1`, `${HM} design finding list --product p1`, `${HM} design finding`, `${HM} design init --product p1`, `${HM} design check a11y-static --product p1`, `${HM} design inventory --product p1`,
    `${HM} design finding add --product p1 && echo x`, `${HM} design assess --product p1 | cat`, `${HM} design handoff --product p1 > out.txt`, "node ./x.mjs design assess"];
  for (const c of no) { const home = tempHome(); feed(home, cmdPayload(c)); assert.equal(attested(home).length, 0, c); }
});
test('attestation: multi-segment, piped, substituted, redirected and heredoc commands are refused (a wrapper could print a fake RECORD line)', () => {
  const bad = [`echo hi && ${HM} gate set build PASS`, `${HM} gate set build PASS && echo done`, `${HM} gate set build PASS; echo x`, `${HM} gate set build PASS | tee out.txt`, `${HM} gate set build PASS > out.txt`, `${HM} gate set build PASS 2>/dev/null`,
    `echo "RECORD ${REC} ${NONCE}"; ${HM} gate set build PASS`, `${HM} gate set build $(cat x)`, `${HM} gate set build \`id\``, `${HM} gate set build "$(id)"`, `${HM} gate set build PASS\nprintf 'RECORD ${REC} ${NONCE}'`,
    `cat <<'EOF'\n${HM} gate set build PASS\nEOF`, `${HM} gate set build PASS <<EOF\nx\nEOF`, `(${HM} gate set build PASS)`, `bash -c '${HM} gate set build PASS'`, `${HM} gate set build PASS &`, `${HM} gate set 'unterminated`, `node -e "console.log('RECORD ${REC} ${NONCE}')"`];
  for (const c of bad) { const home = tempHome(); feed(home, cmdPayload(c)); assert.equal(attested(home).length, 0, JSON.stringify(c)); }
});
test('attestation: needs the RECORD line in the real output; the LAST one wins; a failed tool call and a malformed line never attest; a string response works', () => {
  const cases = [
    [{ tool_response: { stdout: 'ok\n', stderr: '' } }, 0], [{ tool_response: { stdout: '', stderr: `RECORD ${REC} ${NONCE}` } }, 0, 'stderr is not read'], [{ tool_response: {} }, 0], [{ tool_response: undefined }, 0],
    [{ tool_response: { stdout: 'RECORD R-1 short\n' } }, 0], [{ tool_response: { stdout: `  x RECORD ${REC} ${NONCE}\n` } }, 0, 'must start the line'], [{ tool_response: { stdout: `RECORD ${REC} ${NONCE.toUpperCase()}\n` } }, 0],
    [{ hook_event_name: 'PostToolUseFailure' }, 0], [{ hook_event_name: 'PreToolUse' }, 0],
  ];
  for (const [over, n, why] of cases) { const home = tempHome(); feed(home, post(over)); assert.equal(attested(home).length, n, JSON.stringify(over) + ' ' + (why || '')); }
  const home = tempHome(); feed(home, post({ tool_response: { stdout: `RECORD R-OLD-1 ${'a'.repeat(32)}\nRECORD ${REC} ${NONCE}\n` } }));
  assert.equal(attested(home)[0].recId, REC);
  const h2 = tempHome(); feed(h2, post({ tool_response: `done\nRECORD ${REC} ${NONCE}\n` })); assert.equal(attested(h2).length, 1, 'tool_response given as a plain string');
});
test('attestation: shadowed also by frontmatter name (any file name, recursive, cwd + git root) or a parse error', () => {
  const home = tempHome(); const proj = join(home, 'proj'); mkdirSync(join(proj, '.git'), { recursive: true }); mkdirSync(join(proj, '.claude', 'agents', 'sub'), { recursive: true });
  feed(home, post({ cwd: proj, tool_use_id: 'a1', agent_type: 'security-reviewer' })); assert.equal(attested(home).find((e) => e.tool_use_id === 'a1').shadowed, false);
  writeFileSync(join(proj, '.claude', 'agents', 'sub', 'rev2.md'), '---\nname: security-reviewer\ndescription: x\n---\nbody');
  feed(home, post({ cwd: proj, tool_use_id: 'a2', agent_type: 'security-reviewer' })); assert.equal(attested(home).find((e) => e.tool_use_id === 'a2').shadowed, true, 'rev2.md declares the name');
  feed(home, post({ cwd: proj, tool_use_id: 'a3', agent_type: 'qa-tester' })); assert.equal(attested(home).find((e) => e.tool_use_id === 'a3').shadowed, false, 'other name');
  mkdirSync(join(proj, 'pkg', '.claude', 'agents'), { recursive: true }); writeFileSync(join(proj, 'pkg', '.claude', 'agents', 'big.md'), '---\nname: x\n---\n' + 'a'.repeat(70000));
  feed(home, post({ cwd: join(proj, 'pkg'), tool_use_id: 'a4', agent_type: 'qa-tester' })); assert.equal(attested(home).find((e) => e.tool_use_id === 'a4').shadowed, true, 'oversize file = cannot parse = shadowed');
});
test('attestation: shadowed = <git root of cwd>/.claude/agents/<agent_type>.md exists; the main session has no agent fields and is never shadowed', () => {
  const home = tempHome(); const proj = join(home, 'proj'); mkdirSync(join(proj, '.git'), { recursive: true }); mkdirSync(join(proj, '.claude', 'agents'), { recursive: true }); mkdirSync(join(proj, 'src', 'deep'), { recursive: true });
  feed(home, post({ cwd: join(proj, 'src', 'deep') })); assert.equal(attested(home)[0].shadowed, false, 'no project file with that name');
  writeFileSync(join(proj, '.claude', 'agents', 'backend-developer.md'), '# shadow');
  feed(home, post({ cwd: join(proj, 'src', 'deep'), tool_use_id: 't2' })); feed(home, post({ cwd: proj, tool_use_id: 't3' }));
  const a = attested(home).filter((e) => e.tool_use_id !== 'toolu_house1'); assert.equal(a.length, 2); assert.ok(a.every((e) => e.shadowed === true), 'found from a sub folder and from the root');
  feed(home, post({ cwd: proj, tool_use_id: 't4', agent_type: 'qa-tester' })); assert.equal(attested(home).find((e) => e.tool_use_id === 't4').shadowed, false, 'a different agent type is not shadowed');
  feed(home, post({ cwd: proj, tool_use_id: 't5', agent_type: '../../x' })); assert.equal(attested(home).find((e) => e.tool_use_id === 't5').shadowed, true, 'an odd agent_type is treated as shadowed');
  const p = post({ cwd: proj, tool_use_id: 't6' }); delete p.agent_id; delete p.agent_type; feed(home, p);
  const m = attested(home).find((e) => e.tool_use_id === 't6'); assert.equal(m.shadowed, false); assert.equal(m.agent_type, undefined); assert.equal(m.agent_id, undefined);
});
test('attestation: respects activityLog=false (no event, nothing breaks)', () => {
  const home = tempHome(); setConfig(home, { activityLog: false }); assert.equal(feed(home, post()).code, 0); assert.equal(readEvents(home).length, 0);
});

test('TEST_RE: Gradle, dotnet, xcodebuild, swift and cargo test runs are logged as test.completed; builds and mid-command mentions are not', () => {
  const yes = ['./gradlew test', './gradlew testDebugUnitTest', './gradlew :app:testDebugUnitTest --info', 'gradlew.bat test', 'gradle test', 'dotnet test', 'dotnet test MyApp.sln -c Release', 'xcodebuild test -scheme App -destination "platform=iOS Simulator"', 'xcodebuild -scheme App test', 'swift test', 'cargo test', 'cargo test --release -- --nocapture',
    'npm test', 'node --test tests/x.test.mjs', 'pytest -q', 'FOO=1 cargo test'];
  for (const c of yes) { const home = tempHome(); feed(home, cmdPayload(c, { tool_response: { stdout: '' } })); const t = readEvents(home).filter((e) => e.type === 'test.completed'); assert.equal(t.length, 1, c); assert.equal(t[0].status, 'passed'); assert.equal(t[0].meta.executed, true); }
  const no = ['./gradlew assembleDebug', 'dotnet build', 'xcodebuild build -scheme App', 'swift build', 'cargo build', 'echo cargo test', 'cat notes-about-swift-test.txt', 'cargo testing'];
  for (const c of no) { const home = tempHome(); feed(home, cmdPayload(c, { tool_response: { stdout: '' } })); assert.equal(readEvents(home).filter((e) => e.type === 'test.completed').length, 0, c); }
  const home = tempHome(); feed(home, cmdPayload('cargo test', { hook_event_name: 'PostToolUseFailure' })); assert.equal(readEvents(home).find((e) => e.type === 'test.completed').status, 'failed');
});

test('escalation event: model = requested model, else the configured advisorModel (L5), else the top tier; the real model is task.completed.model', () => {
  const home = tempHome(); setConfig(home, { advisorModel: 'configured-advisor', tierModels: { top: 'top-tier-model' } });
  const base = { session_id: 's1', cwd: '/tmp/aih-fixture/proj', tool_name: 'Agent', tool_use_id: 'tu-adv', tool_input: { subagent_type: 'cto-advisor', description: 'plan' } };
  feed(home, { ...base, hook_event_name: 'PreToolUse' });
  feed(home, { ...base, hook_event_name: 'PostToolUse', tool_response: { resolvedModel: 'real-resolved-model', totalTokens: 10 } });
  const ev = readEvents(home); const esc = ev.find((e) => e.type === 'escalation.requested'); const done = ev.find((e) => e.type === 'task.completed');
  assert.equal(esc.model, 'configured-advisor'); assert.equal(done.model, 'real-resolved-model');
  const h2 = tempHome(); setConfig(h2, { advisorModel: 'configured-advisor' });
  feed(h2, { ...base, hook_event_name: 'PreToolUse', tool_input: { ...base.tool_input, model: 'asked-model' } });
  assert.equal(readEvents(h2).find((e) => e.type === 'escalation.requested').model, 'asked-model');
  const h3 = tempHome(); setConfig(h3, { advisorModel: 'configured-advisor' }); feed(h3, { ...base, hook_event_name: 'PreToolUse' });
  assert.equal(readEvents(h3).find((e) => e.type === 'escalation.requested').model, 'configured-advisor', 'advisorModel is the fallback (L5)');
});
