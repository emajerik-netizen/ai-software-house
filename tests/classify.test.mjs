// Automatic department assignment: pure keyword rules (classify.mjs) + discovery of project / plugin / telemetry-only / built-in agents
// (analytics.agentConfigs) in a temporary HOME. Never touches the real ~/.claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, tempHome, run, baseEnv } from './helpers.mjs';
import { classifyAgent, leadOf, isBuiltinType } from '../ai-house/lib/classify.mjs';

const ORG = JSON.parse(readFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), 'utf8'));
const DEPTS = ORG.departments; const ORG_AGENTS = ORG.nodes.filter((n) => n.kind === 'agent');
const cls = (id, description = '') => classifyAgent({ id, description }, DEPTS, ORG_AGENTS);

test('every department rule matches (EN + SK, id and description)', () => {
  const cases = [
    ['security', 'sec-pentest-bot', ''], ['security', 'x', 'Checks RLS policies and GDPR'], ['security', 'bezpecnostny-audit', ''],
    ['quality', 'e2e-runner', ''], ['quality', 'x', 'Runs Playwright regression suites'], ['quality', 'overovac-nasadenia', ''],
    ['design', 'ui-polisher', ''], ['design', 'x', 'Reads Figma files'], ['design', 'accessibility-helper', ''],
    ['knowledge', 'readme-writer', ''], ['knowledge', 'x', 'Maintains the changelog'], ['knowledge', 'preklady', ''],
    ['operations', 'deploy-bot', ''], ['operations', 'x', 'Handles git branches and packaging'], ['operations', 'zbalovac', ''],
    ['business', 'requirements-helper', ''], ['business', 'x', 'Draws BPMN process maps'], ['business', 'analytik', ''],
    ['management', 'lead-planner', ''], ['management', 'x', 'Orchestrates other agents'], ['management', 'architekt', ''],
    ['engineering', 'frontend-fixer', ''], ['engineering', 'x', 'Implements features in the backend'], ['engineering', 'opravar-kodu', ''],
  ];
  for (const [dept, id, desc] of cases) { const r = cls(id, desc); assert.equal(r.department, dept, `${id} / ${desc}`); assert.equal(r.confidence, 'high'); assert.ok(r.reason && r.reason !== 'none'); }
});

test('rule order: the first strong match wins; the id is looked at before the description', () => {
  assert.equal(cls('security-tester').department, 'security'); // security before quality
  assert.equal(cls('test-writer').department, 'quality');      // quality before knowledge
  assert.equal(cls('git-helper', 'security audit of everything').department, 'operations'); // id beats description
  assert.equal(cls('helper', 'writes tests').reason, 'description:test');
});

test('Slovak diacritics are ignored; words match at their start only', () => {
  assert.equal(cls('x', 'Bezpečnostný audit').department, 'security');
  assert.equal(cls('x', 'Prístupnosť rozhraní').department, 'design');
  assert.equal(cls('x', 'Dokumentácia a README').department, 'knowledge');
  assert.equal(cls('x', 'Zbalí aplikáciu').department, 'operations');
  assert.equal(cls('x', 'Spracuje požiadavky').department, 'business');
  assert.equal(cls('x', 'Opravy kódu').department, 'engineering');
  assert.equal(cls('latest-fashion', 'contest guide').confidence, 'low'); // "test" inside a word does not count
});

test('no match -> engineering with low confidence; unknown departments fall back safely', () => {
  const r = cls('pdf-invoicer', 'Makes invoices'); assert.deepEqual([r.department, r.confidence, r.reason], ['engineering', 'low', 'none']);
  assert.equal(classifyAgent({ id: 'deploy-bot' }, [{ id: 'engineering' }]).department, 'engineering');
  assert.equal(classifyAgent({ id: 'deploy-bot' }, [{ id: 'board' }]).department, 'unassigned');
});

test('reportsTo = department lead (lowest level <= 2, else the usual superior), else the CEO; level = lead level + 1 or 3', () => {
  assert.deepEqual([cls('x-security-bot').reportsTo, cls('x-security-bot').level], ['security-reviewer', 3]);
  assert.equal(cls('regression-runner').reportsTo, 'code-reviewer'); // quality has no level-2 node: the superior of its agents
  assert.equal(cls('release-bot').reportsTo, 'ceo'); // operations: the git-manager reports to the CEO
  assert.equal(leadOf('nothing', ORG_AGENTS), null);
  assert.equal(cls('foo-bar').reportsTo, 'solution-architect');
  const ud = ORG_AGENTS.find((n) => n.id === 'ui-designer'); assert.ok(ud, 'ui-designer is shipped in org.json'); assert.equal(ud.department, 'design'); assert.equal(ud.reportsTo, 'design-director'); assert.equal(ud.tier, 'standard');
  const dd = ORG_AGENTS.find((n) => n.id === 'design-director'); assert.ok(dd, 'design-director is shipped in org.json'); assert.equal(dd.department, 'design'); assert.equal(dd.tier, 'senior'); assert.equal(dd.level, 2);
  assert.equal(cls('x-design-bot').reportsTo, 'design-director', 'design department agents report to the design director (department lead)');
});

test('plugin ids "plugin:agent" are classified by the agent part; built-in names are recognised', () => {
  assert.equal(cls('shiny-plugin:test-runner').department, 'quality');
  assert.equal(cls('qa-kit:helper').reason, 'none'); // the plugin name is not matched
  assert.ok(isBuiltinType('Explore') && isBuiltinType('general-purpose') && !isBuiltinType('my-agent'));
});

// ---- discovery in a temporary HOME ----
function setup() {
  const home = tempHome('aih-classify-'); const claude = join(home, '.claude'); const root = join(claude, 'ai-house');
  mkdirSync(join(claude, 'agents'), { recursive: true }); mkdirSync(root, { recursive: true });
  copyFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), join(root, 'org.json'));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ projectRoots: [{ path: join(home, 'code'), group: 'code' }] }));
  const probe = join(home, 'probe.mjs');
  writeFileSync(probe, `import { build, agentStats } from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'analytics.mjs')).href)};
const m = build({ days: 30 }); const s = agentStats(m);
console.log(JSON.stringify({ agents: s.configs.agents.map((a) => ({ id: a.id, department: a.department, reportsTo: a.reportsTo, level: a.level, source: a.source, project: a.project, plugin: a.plugin, auto: !!a.autoAssigned, manual: !!a.manualOverride, reason: a.assignReason, alsoIn: a.alsoIn, description: a.description })), builtIn: Object.values(s.stats).filter((x) => x.builtIn).map((x) => x.id) }));`);
  const events = []; let n = 0;
  const ev = (o) => events.push(JSON.stringify({ v: 1, id: 'e' + n++, ts: new Date(Date.now() - 60e3).toISOString(), session_id: 's1', project: 'code/app', ...o }));
  return { home, claude, root, probe, ev, events,
    flush() { mkdirSync(join(root, 'events'), { recursive: true }); writeFileSync(join(root, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), events.join('\n') + '\n'); },
    get() { const r = run(probe, [], { home, env: { AI_HOUSE_ROOT: root, AI_HOUSE_AGENTS: join(claude, 'agents') } }); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); } };
}
const agentMd = (name, desc, body = 'Body.') => `---\nname: ${name}\ndescription: ${desc}\nmodel: sonnet\n---\n${body}\n`;

test('user agent not in org.json is placed automatically; CRLF files, quoted/block descriptions parse; org.json entries win; oversized files are skipped', () => {
  const t = setup();
  writeFileSync(join(t.claude, 'agents', 'pdf-security-scan.md'), agentMd('pdf-security-scan', 'Scans PDFs').replace(/\n/g, '\r\n'));
  writeFileSync(join(t.claude, 'agents', 'block.md'), '---\nname: block\ndescription: >\n  Writes the changelog\n  entries.\n---\nx\n');
  writeFileSync(join(t.claude, 'agents', 'quoted.md'), agentMd('quoted', '"Draws figma mockups"'));
  writeFileSync(join(t.claude, 'agents', 'qa-tester.md'), agentMd('qa-tester', 'Runs deployments')); // listed in org.json: quality, not operations
  writeFileSync(join(t.claude, 'agents', 'huge.md'), agentMd('huge', 'deploy', 'x'.repeat(250 * 1024)));
  writeFileSync(join(t.claude, 'agents', 'nofm.md'), 'no frontmatter');
  const { agents } = t.get(); const by = Object.fromEntries(agents.map((a) => [a.id, a]));
  assert.deepEqual([by['pdf-security-scan'].department, by['pdf-security-scan'].auto, by['pdf-security-scan'].source, by['pdf-security-scan'].description], ['security', true, 'user', 'Scans PDFs']);
  assert.deepEqual([by.block.department, by.block.description], ['knowledge', 'Writes the changelog entries.']);
  assert.deepEqual([by.quoted.department, by.quoted.description], ['design', 'Draws figma mockups']);
  assert.deepEqual([by['qa-tester'].department, by['qa-tester'].auto], ['quality', false]);
  assert.ok(!by.huge && !by.nofm);
});

test('org.local.json override beats the guess but not org.json; `house.mjs assign` writes it atomically and --auto removes it', () => {
  const t = setup();
  writeFileSync(join(t.claude, 'agents', 'deploy-helper.md'), agentMd('deploy-helper', 'x'));
  writeFileSync(join(t.claude, 'agents', 'qa-tester.md'), agentMd('qa-tester', 'x'));
  writeFileSync(join(t.root, 'org.local.json'), JSON.stringify({ version: 1, overrides: { 'deploy-helper': { department: 'quality' }, 'qa-tester': { department: 'design' }, 'bad id!': { department: 'quality' } } }));
  let by = Object.fromEntries(t.get().agents.map((a) => [a.id, a]));
  assert.deepEqual([by['deploy-helper'].department, by['deploy-helper'].manual, by['deploy-helper'].auto, by['deploy-helper'].reportsTo], ['quality', true, false, 'ceo']);
  assert.equal(by['qa-tester'].department, 'quality'); // org.json wins
  const house = join(REPO, 'ai-house', 'bin', 'house.mjs'); const env = { AI_HOUSE_ROOT: t.root, AI_HOUSE_AGENTS: join(t.claude, 'agents') };
  let r = run(house, ['assign', 'deploy-helper', 'security', '--reports-to', 'ceo'], { home: t.home, env }); assert.equal(r.code, 0, r.err);
  const saved = JSON.parse(readFileSync(join(t.root, 'org.local.json'), 'utf8')); assert.deepEqual(saved.overrides['deploy-helper'], { department: 'security', reportsTo: 'ceo' }); assert.equal(saved.version, 1);
  by = Object.fromEntries(t.get().agents.map((a) => [a.id, a])); assert.deepEqual([by['deploy-helper'].department, by['deploy-helper'].reportsTo], ['security', 'ceo']);
  assert.equal(JSON.parse(readFileSync(join(t.root, 'org.json'), 'utf8')).nodes.length, ORG.nodes.length, 'org.json untouched');
  r = run(house, ['assign', 'deploy-helper', 'nonsense-dept'], { home: t.home, env }); assert.equal(r.code, 2);
  r = run(house, ['assign', '../evil', 'security'], { home: t.home, env }); assert.equal(r.code, 2);
  r = run(house, ['assign', 'deploy-helper', '--auto'], { home: t.home, env }); assert.equal(r.code, 0, r.err);
  by = Object.fromEntries(t.get().agents.map((a) => [a.id, a])); assert.deepEqual([by['deploy-helper'].department, by['deploy-helper'].auto], ['operations', true]);
});

test('project agents of projects seen in the log are found (source project); duplicates are listed in alsoIn; missing folders are skipped', () => {
  const t = setup();
  mkdirSync(join(t.home, 'code', 'app', '.claude', 'agents'), { recursive: true });
  writeFileSync(join(t.home, 'code', 'app', '.claude', 'agents', 'proj-designer.md'), agentMd('proj-designer', 'UX reviewer'));
  writeFileSync(join(t.home, 'code', 'app', '.claude', 'agents', 'shared.md'), agentMd('shared', 'project copy'));
  writeFileSync(join(t.claude, 'agents', 'shared.md'), agentMd('shared', 'user copy'));
  t.ev({ type: 'session.started' }); t.ev({ type: 'session.started', session_id: 's2', project: 'code/ghost' }); t.ev({ type: 'session.started', session_id: 's3', project: '../../etc' }); t.flush();
  const by = Object.fromEntries(t.get().agents.map((a) => [a.id, a]));
  assert.deepEqual([by['proj-designer'].source, by['proj-designer'].project, by['proj-designer'].department, by['proj-designer'].auto], ['project', 'code/app', 'design', true]);
  assert.deepEqual([by.shared.source, by.shared.description, by.shared.alsoIn], ['user', 'user copy', ['project:code/app']]);
});

test('plugin agents come from enabled plugins only, with the id plugin:agent', () => {
  const t = setup();
  const mk = (name) => { const d = join(t.home, 'plug', name); mkdirSync(join(d, 'agents'), { recursive: true }); writeFileSync(join(d, 'agents', 'e2e-checker.md'), agentMd('e2e-checker', 'x')); return d; };
  const a = mk('on-plugin'), b = mk('off-plugin');
  mkdirSync(join(t.claude, 'plugins'), { recursive: true });
  writeFileSync(join(t.claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'on-plugin@mk': [{ scope: 'user', installPath: a }], 'off-plugin@mk': [{ scope: 'user', installPath: b }] } }));
  writeFileSync(join(t.claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'on-plugin@mk': true, 'off-plugin@mk': false } }));
  const ids = t.get().agents.filter((x) => x.source === 'plugin');
  assert.deepEqual(ids.map((x) => [x.id, x.plugin, x.department]), [['on-plugin:e2e-checker', 'on-plugin', 'quality']]);
});

test('telemetry-only agents become nodes; built-ins and internal types only while running (built-ins stay in the built-in table)', () => {
  const t = setup();
  t.ev({ type: 'agent.started', agent_id: 'r1', agent_type: 'invoice-deployer', status: 'RUNNING' });
  t.ev({ type: 'agent.completed', agent_id: 'r1', agent_type: 'invoice-deployer', status: 'COMPLETED', duration_ms: 1000 });
  t.ev({ type: 'agent.started', agent_id: 'r2', agent_type: 'Explore', status: 'RUNNING' });
  t.ev({ type: 'agent.started', agent_id: 'r3', agent_type: 'general-purpose', status: 'RUNNING' });
  t.ev({ type: 'agent.completed', agent_id: 'r3', agent_type: 'general-purpose', status: 'COMPLETED', duration_ms: 1000 });
  t.ev({ type: 'agent.started', agent_id: 'r4', agent_type: 'Plan', status: 'RUNNING' });
  t.ev({ type: 'agent.completed', agent_id: 'r4', agent_type: 'Plan', status: 'COMPLETED', duration_ms: 1000 });
  t.ev({ type: 'agent.completed', agent_id: 'r5' }); // internal (Claude Code)
  t.ev({ type: 'agent.started', agent_id: 'r6', agent_type: 'bad id with spaces!', status: 'RUNNING' });
  t.flush();
  const { agents, builtIn } = t.get(); const by = Object.fromEntries(agents.map((a) => [a.id, a]));
  assert.deepEqual([by['invoice-deployer'].source, by['invoice-deployer'].department, by['invoice-deployer'].auto], ['telemetry', 'operations', true]);
  assert.equal(by.Explore.source, 'builtin'); // running -> visible in the org chart
  assert.ok(!by['general-purpose'] && !by.Plan, 'finished built-ins are not nodes');
  assert.ok(!agents.some((a) => /^internal/.test(a.id) || /bad id/.test(a.id)));
  assert.ok(['Explore', 'general-purpose', 'Plan'].every((x) => builtIn.includes(x)), 'built-ins keep their row in the built-in table');
  assert.ok(!builtIn.includes('invoice-deployer'));
});

test('demo mode contains an automatically placed custom agent', () => {
  const demo = readFileSync(join(REPO, 'dashboard', 'demo-data.mjs'), 'utf8');
  assert.ok(demo.includes("'accessibility-checker'") && !JSON.stringify(ORG.nodes).includes('accessibility-checker'));
});

test('one source of truth: a superior that is not an installed agent resolves to the CEO (CLI and Teams view agree); manual placements are listed by `house.mjs agents`', () => {
  const t = setup();
  writeFileSync(join(t.claude, 'agents', 'pdf-security-scan.md'), agentMd('pdf-security-scan', 'Scans PDFs')); // lead security-reviewer is not installed
  let by = Object.fromEntries(t.get().agents.map((a) => [a.id, a]));
  assert.deepEqual([by['pdf-security-scan'].auto, by['pdf-security-scan'].reportsTo], [true, 'ceo']);
  writeFileSync(join(t.claude, 'agents', 'security-reviewer.md'), agentMd('security-reviewer', 'x')); // now the lead exists -> the agent reports to it
  by = Object.fromEntries(t.get().agents.map((a) => [a.id, a])); assert.equal(by['pdf-security-scan'].reportsTo, 'security-reviewer');
  const ids = new Set(Object.keys(by)); for (const a of Object.values(by)) assert.ok(a.reportsTo === 'ceo' || ids.has(a.reportsTo) || ORG_AGENTS.some((n) => n.id === a.id), a.id);
  writeFileSync(join(t.claude, 'agents', 'deploy-helper.md'), agentMd('deploy-helper', 'x'));
  writeFileSync(join(t.root, 'org.local.json'), JSON.stringify({ version: 1, overrides: { 'deploy-helper': { department: 'quality', reportsTo: 'ceo' } } }));
  const house = join(REPO, 'ai-house', 'bin', 'house.mjs');
  for (const [lang, auto, man] of [['en', /pdf-security-scan -> security .*reports to security-reviewer/, /deploy-helper -> manual: quality \(reports to ceo/], ['sk', /pdf-security-scan -> security .*nadriadený security-reviewer/, /deploy-helper -> ručne: quality \(nadriadený ceo/]]) {
    writeFileSync(join(t.root, 'config.json'), JSON.stringify({ language: lang, projectRoots: [] }));
    const r = run(house, ['agents'], { home: t.home, env: { AI_HOUSE_ROOT: t.root, AI_HOUSE_AGENTS: join(t.claude, 'agents') } }); assert.equal(r.code, 0, r.err);
    assert.match(r.out, auto); assert.match(r.out, man);
    assert.ok(!/deploy-helper -> quality \(reports to/.test(r.out), 'manual agent is not in the auto list');
  }
});
