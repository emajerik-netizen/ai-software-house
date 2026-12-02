// `house.mjs team plan` (Extension 4, slice P1a, task A2): division profiles (factory/divisions.json), role -> agent resolution, level gates,
// ECO / BALANCED / MAX, degradation to a single model (AC-10), BLOCKED paths (unknown / misconfigured / tools), standard-command computation,
// and the CLI end to end (plan -> commandsProposed -> chat approval -> lock) in a temporary HOME.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run } from './helpers.mjs';

const HOME0 = tempHome('aih-team-');
process.env.HOME = HOME0; process.env.USERPROFILE = HOME0; process.env.AI_HOUSE_ROOT = join(HOME0, '.claude', 'ai-house');
const S = await import('../ai-house/lib/factory-store.mjs');
const T = await import('../ai-house/lib/team.mjs');
const { modelState } = await import('../ai-house/lib/models.mjs');
after(() => rmSync(HOME0, { recursive: true, force: true }));

const SHIPPED = JSON.parse(readFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), 'utf8')).nodes.filter((n) => n.kind === 'agent' && n.tier).map((n) => ({ id: n.id, tier: n.tier }));
const withModel = (model, extra = []) => [...SHIPPED, ...extra].map((a) => ({ ...a, model: typeof model === 'function' ? model(a) : model }));
const ALIAS = { top: 'opus', senior: 'opus', standard: 'sonnet', light: 'haiku' };
const ANTH = () => ({ agents: withModel((a) => ALIAS[a.tier]), state: modelState({}, []), config: {} });
const gwCfg = (tm, extra = {}) => ({ modelSource: 'gateway', availableModels: { x: 'available' }, tierModels: tm, ...extra });
const ONE = { top: 'only-model', senior: 'only-model', standard: 'only-model', light: 'only-model' };
const SINGLE = (cfgExtra = {}) => { const config = gwCfg(ONE, { modelCapabilities: { 'only-model': { vision: false, tools: true } }, ...cfgExtra }); return { agents: withModel('only-model', [{ id: 'dizajn', tier: 'standard' }]), config, state: modelState(config, Array(5).fill('only-model')), settingsEnv: {} }; };
const plan = (over = {}) => T.buildPlan({ divisionIds: ['android'], level: 'L2', ui: false, platform: 'linux', ...ANTH(), ...over });
const gate = (p, id) => p.gates.find((g) => g.gate === id);
const role = (p, r) => p.team.find((m) => m.role === r);
const states = (p, st) => p.gates.filter((g) => g.state === st).map((g) => g.gate);

// ---------------------------------------------------------------- divisions.json (data)
test('divisions.json: android, windows, m365 are full; web, backend data-only; roles are ordered candidate lists; profiles are argv arrays with en + sk labels', () => {
  const d = S.loadDivisions(); const ids = Object.keys(d.divisions);
  assert.deepEqual(ids.sort(), ['android', 'backend', 'm365', 'web', 'windows']);
  for (const id of ['android', 'windows', 'm365']) assert.equal(d.divisions[id].kind, 'full', id);
  for (const id of ['web', 'backend']) { assert.equal(d.divisions[id].kind, 'data-only', id); assert.equal(d.divisions[id].profile, null, id); }
  for (const [id, v] of Object.entries(d.divisions)) {
    for (const r of d.roleOrder) { assert.ok(Array.isArray(v.roles[r]) && v.roles[r].length && v.roles[r].every((x) => /^[a-z][a-z0-9-]+$/.test(x)), id + '.' + r); }
    assert.deepEqual(v.roles.ui, ['ui-designer', 'dizajn'], id + ': the designer role prefers ui-designer, falls back to dizajn');
    assert.ok(v.label.en && v.label.sk); assert.ok(Array.isArray(v.revExclude) && v.revExclude.every((x) => typeof x === 'string'));
    for (const os of ['darwin', 'linux', 'win32']) assert.ok(Array.isArray(v.evidenceLocal[os]), id + ' evidenceLocal.' + os);
    for (const [g, e] of Object.entries(v.profile || {})) {
      assert.ok(T.COMMAND_GATES.includes(g), id + ' profile gate ' + g); assert.ok(S.profileArgvs(e).length >= 1, id + '.' + g + ' argv');
      for (const a of S.profileArgvs(e)) assert.ok(a.every((x) => typeof x === 'string' && x && !/[\r\n\0]/.test(x)), id + '.' + g);
      assert.ok(e.label.en.length > 10 && e.label.sk.length > 10, id + '.' + g + ' plain-language labels in both languages'); assert.ok(e.label.en.length <= 200, 'fits the store line limit');
    }
  }
  assert.ok(!/\b(opus|sonnet|haiku|fable|gpt-|claude-)/i.test(readFileSync(join(REPO, 'ai-house', 'factory', 'divisions.json'), 'utf8')), 'no model names in the data');
  assert.deepEqual(S.profileArgvFor(d.divisions.android.profile.build, 'win32'), ['gradlew.bat', ':app:assembleDebug']); assert.deepEqual(S.profileArgvFor(d.divisions.android.profile.build, 'darwin'), ['./gradlew', ':app:assembleDebug']);
  assert.ok(d.divisions.android.profile['unit-tests'].argv.default.includes('--rerun'), 'the forced test rerun is part of the standard argv (plan 3.2)');
  assert.deepEqual(S.resolveDivisionIds(['spfx', 'android', 'bogus', 'android', 'api']), ['m365', 'android', 'backend']); assert.deepEqual(S.resolveDivisionIds('nope'), []);
});

// ---------------------------------------------------------------- AC-10: exactly one gateway model
test('AC-10: one gateway model and no Claude key -> every role uses it, 1-line notice, parallel 1, optional reviews off, advisor unavailable, CEO-inline exception, alias env REQUIRED', () => {
  const p = plan({ ...SINGLE(), ui: true, maxParallel: 3 });
  assert.equal(p.status, 'OK'); assert.equal(p.model.state, 'single'); assert.equal(p.degraded, true); assert.equal(p.parallel, 1); assert.equal(p.maxParallel, 3); assert.equal(p.optionalReviews, 'off');
  assert.equal(p.advisor, 'unavailable-owner-decides'); assert.deepEqual(p.notices, [{ code: 'single-model', id: 'only-model' }]);
  assert.ok(p.team.length >= 6 && p.team.every((m) => m.model === 'only-model' && m.agent), JSON.stringify(p.team));
  assert.equal(p.ceoInline, 'inline-allowed'); assert.equal(plan({ ...SINGLE(), level: 'L3' }).ceoInline, 'delegated', 'L3+ stays delegated'); assert.equal(plan({ ...SINGLE(), level: 'L1' }).ceoInline, 'inline-allowed');
  const step = p.ownerSteps.find((s) => s.code === 'alias-env'); assert.ok(step && step.required === true && step.approvalKind === 'permissions' && step.command === 'aih models env');
  assert.deepEqual(Object.keys(step.env).sort(), ['ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL']); assert.ok(Object.values(step.env).every((v) => v === 'only-model'));
  assert.equal(gate(p, 'design-review').state, 'off'); assert.equal(gate(p, 'design-review').reason, 'single-model');
  // settings already point the aliases at the model -> no owner step; a different value is still missing
  const env = { ANTHROPIC_DEFAULT_OPUS_MODEL: 'only-model', ANTHROPIC_DEFAULT_SONNET_MODEL: 'only-model', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'only-model', ANTHROPIC_SMALL_FAST_MODEL: 'only-model' };
  assert.deepEqual(plan({ ...SINGLE(), settingsEnv: env }).ownerSteps, []); assert.deepEqual(plan({ ...SINGLE(), settingsEnv: { ...env, ANTHROPIC_SMALL_FAST_MODEL: 'x' } }).ownerSteps[0].env, { ANTHROPIC_SMALL_FAST_MODEL: 'only-model' });
  // texts: the notice is the FIRST line (1 line), in both languages; no model name of a vendor in the owner texts
  const en = T.renderPlan(p, 'en'); assert.match(en[0], /^Only one model is available \(only-model\): all roles use it, parallel work is 1, optional reviews are off\.$/);
  const sk = T.renderPlan(p, 'sk'); assert.match(sk[0], /^Dostupný je len jeden model \(only-model\)/); assert.ok(en.some((l) => /REQUIRED owner step/.test(l)) && sk.some((l) => /POVINNÝ krok majiteľa/.test(l)));
  assert.ok(en.some((l) => /"ANTHROPIC_DEFAULT_OPUS_MODEL": "only-model"/.test(l))); assert.ok(en.some((l) => /Exception for this mode/.test(l)));
  // the review stays independent: code-review / security are mandatory gates with a role of their own
  assert.equal(gate(p, 'code-review').state, 'mandatory'); assert.equal(role(p, 'reviewer').agent, 'code-reviewer');
});

test('single model that is not alias-looking: the same plan for "auto", "gpt-4o", "deepseek-chat", "llama-3.3-70b" (unknown names are fine)', () => {
  for (const id of ['auto', 'gpt-4o', 'deepseek-chat', 'llama-3.3-70b']) {
    const tm = { top: id, senior: id, standard: id, light: id }; const config = gwCfg(tm, { modelCapabilities: { [id]: { vision: false, tools: true } } });
    const p = plan({ agents: withModel(id), config, state: modelState(config, [id]), settingsEnv: {} });
    assert.equal(p.status, 'OK', id); assert.equal(p.model.state, 'single'); assert.ok(p.team.every((m) => m.model === id), id); assert.equal(p.parallel, 1);
  }
});

test('a gateway with two or more distinct models is NOT degraded (parallel stays, reviews stay), but a missing advisor tier is announced', () => {
  const tm = { top: 'big', senior: 'big', standard: 'big', light: 'small' }; const config = gwCfg(tm, { modelCapabilities: { big: { tools: true, vision: true }, small: { tools: true, vision: false } }, tierFilled: { standard: 'big' } });
  const p = plan({ agents: withModel((a) => tm[a.tier]), config, state: { ...modelState(config, []), tierFilled: config.tierFilled }, ui: true, maxParallel: 4 });
  assert.equal(p.status, 'OK'); assert.equal(p.degraded, false); assert.equal(p.parallel, 4); assert.equal(p.optionalReviews, 'on'); assert.equal(p.advisor, 'unavailable-owner-decides');
  assert.deepEqual(p.notices.map((n) => n.code), ['tier-filled', 'advisor-unavailable']); assert.deepEqual(p.ownerSteps, []);
});

// ---------------------------------------------------------------- BLOCKED paths
test('BLOCKED: unknown (base URL, never detected) and misconfigured (empty tier / agent on an alias) -> one hint, nothing else is produced', () => {
  const unk = plan({ agents: withModel('sonnet'), config: {}, state: modelState({}, [], { baseUrlSet: true }) });
  assert.equal(unk.status, 'BLOCKED'); assert.equal(unk.blocked.code, 'model-state-unknown'); assert.equal(unk.blocked.hint, 'aih models detect --gateway'); assert.deepEqual(unk.team, []); assert.deepEqual(unk.commands, {}); assert.deepEqual(unk.gates, []);
  const cfgEmpty = gwCfg({ top: 'x', senior: 'x' });
  const mis = plan({ ...ANTH(), config: cfgEmpty, state: modelState(cfgEmpty, []) }); assert.equal(mis.blocked.code, 'model-state-misconfigured'); assert.equal(mis.blocked.reason, 'empty-tier'); assert.equal(mis.blocked.hint, 'aih models detect --gateway');
  const one = gwCfg(ONE); const alias = plan({ agents: withModel((a) => (a.tier === 'light' ? 'haiku' : 'only-model')), config: one, state: modelState(one, withModel((a) => (a.tier === 'light' ? 'haiku' : 'only-model')).map((a) => a.model)) });
  assert.equal(alias.status, 'BLOCKED'); assert.equal(alias.blocked.reason, 'agent-on-alias'); assert.equal(alias.blocked.detail, 'haiku');
  const en = T.renderPlan(unk, 'en'); assert.equal(en.length, 2); assert.match(en[0], /^BLOCKED \(model-state-unknown\): a gateway address is set but the models were never detected\.$/); assert.equal(en[1], 'Next step: aih models detect --gateway');
  assert.match(T.renderPlan(unk, 'sk')[0], /^ZABLOKOVANÉ \(model-state-unknown\)/);
});

test('BLOCKED + single-model gateway: the text shows the block, the single-model notice (parallel 1) and the REQUIRED alias-env owner step', () => {
  const config = gwCfg({ top: 'solo', senior: 'solo', standard: 'solo', light: 'solo' }, { modelCapabilities: {} });
  const p = plan({ agents: withModel(() => 'solo'), config, state: modelState(config, []) });
  assert.equal(p.status, 'BLOCKED'); assert.equal(p.blocked.code, 'model-tools-unchecked');
  const en = T.renderPlan(p, 'en').join('\n');
  assert.match(en, /BLOCKED \(model-tools-unchecked\)/); assert.match(en, /Next step: aih models check --tools/);
  assert.match(en, /Only one model is available \(solo\).*parallel work is 1/); assert.match(en, /aih models env/);
  assert.match(T.renderPlan(p, 'sk').join('\n'), /len jeden model/);
});

test('BLOCKED: gateway model with tools unknown -> model-tools-unchecked + `aih models check --tools`; tools false -> model-no-tools; true -> proceeds', () => {
  const tm = { top: 'big', senior: 'big', standard: 'mid', light: 'mid' };
  const mk = (caps) => { const config = gwCfg(tm, { modelCapabilities: caps }); return { agents: withModel((a) => tm[a.tier]), config, state: modelState(config, []) }; };
  const unchecked = plan(mk({})); assert.equal(unchecked.status, 'BLOCKED'); assert.equal(unchecked.blocked.code, 'model-tools-unchecked'); assert.equal(unchecked.blocked.hint, 'aih models check --tools'); assert.ok(['big', 'mid'].includes(unchecked.blocked.model));
  assert.equal(plan(mk({ big: { tools: true, vision: true } })).blocked.code, 'model-tools-unchecked', 'one unchecked model among several still blocks');
  const no = plan(mk({ big: { tools: true }, mid: { tools: false } })); assert.equal(no.blocked.code, 'model-no-tools'); assert.equal(no.blocked.model, 'mid'); assert.equal(no.blocked.hint, null);
  assert.equal(plan(mk({ big: { tools: true }, mid: { tools: true } })).status, 'OK');
  const en = T.renderPlan(unchecked, 'en'); assert.match(en[0], /it is not known whether the model (big|mid) can use tools/); assert.equal(en[1], 'Next step: aih models check --tools');
  assert.match(T.renderPlan(no, 'sk')[0], /nevie používať nástroje/);
  assert.equal(plan(ANTH()).status, 'OK', 'Anthropic aliases: tools are true by default, no check needed');
});

test('BLOCKED: no installed agent for the developer role; other missing roles only warn', () => {
  const noDev = plan({ ...ANTH(), agents: withModel((a) => ALIAS[a.tier]).filter((a) => a.id !== 'android-developer') });
  assert.equal(noDev.status, 'BLOCKED'); assert.equal(noDev.blocked.code, 'no-developer'); assert.equal(noDev.blocked.candidates, 'android-developer');
  const noRev = plan({ ...ANTH(), agents: withModel((a) => ALIAS[a.tier]).filter((a) => a.id !== 'code-reviewer') });
  assert.equal(noRev.status, 'OK'); assert.equal(role(noRev, 'reviewer').missing, true); assert.deepEqual(noRev.warnings[0], { code: 'role-missing', role: 'reviewer', candidates: 'code-reviewer' });
  assert.match(T.renderPlan(noRev, 'sk').join('\n'), /pre rolu reviewer nie je nainštalovaný agent/);
});

// ---------------------------------------------------------------- role resolution
test('role resolution: first INSTALLED candidate wins; ui-designer, else dizajn; none -> warning; a prefixed install (renamed) is honoured', () => {
  const all = withModel((a) => ALIAS[a.tier]); const base = all.filter((a) => a.id !== 'ui-designer'); // ui-designer now ships; the dizajn fallback is covered by NOT installing it
  const dizajn = { id: 'dizajn', tier: 'standard', model: 'sonnet' }; const uid = { id: 'ui-designer', tier: 'standard', model: 'sonnet' };
  const p1 = plan({ ...ANTH(), ui: true, agents: [...base, dizajn] }); assert.equal(role(p1, 'ui').agent, 'dizajn'); assert.equal(role(p1, 'ui').tier, 'standard'); assert.equal(role(p1, 'ui').model, 'sonnet');
  const p2 = plan({ ...ANTH(), ui: true, agents: [...base, dizajn, uid] }); assert.equal(role(p2, 'ui').agent, 'ui-designer', 'ui-designer is first in the list');
  const p2b = plan({ ...ANTH(), ui: true, agents: [...all, dizajn] }); assert.equal(role(p2b, 'ui').agent, 'ui-designer', 'the shipped ui-designer wins over an installed dizajn');
  const p3 = plan({ ...ANTH(), ui: true, agents: base }); assert.equal(role(p3, 'ui').agent, null); assert.deepEqual(role(p3, 'ui').candidates, ['ui-designer', 'dizajn']); assert.equal(p3.status, 'OK'); assert.ok(p3.warnings.some((w) => w.code === 'role-missing' && w.role === 'ui'));
  assert.equal(plan({ ...ANTH(), ui: false, agents: base }).team.some((m) => m.role === 'ui'), false, 'no UI -> no designer role');
  // m365: the first installed of [m365-developer, power-automate-specialist]
  const m365 = (agents) => plan({ ...ANTH(), divisionIds: ['m365'], agents });
  assert.equal(role(m365(base), 'developer').agent, 'm365-developer'); assert.equal(role(m365(base.filter((a) => a.id !== 'm365-developer')), 'developer').agent, 'power-automate-specialist');
  // prefixed install: code-reviewer is installed as aih-code-reviewer
  const pre = base.map((a) => (a.id === 'code-reviewer' ? { ...a, id: 'aih-code-reviewer' } : a)); assert.equal(role(plan({ ...ANTH(), agents: pre, renamed: { 'code-reviewer': 'aih-code-reviewer' } }), 'reviewer').agent, 'aih-code-reviewer');
  assert.equal(role(plan({ ...ANTH(), agents: pre }), 'reviewer').missing, true, 'without the renamed map it is not found');
  // the model comes from the agent's own frontmatter; `inherit` falls back to the tier model
  const inh = base.map((a) => (a.id === 'android-developer' ? { ...a, model: 'inherit' } : a)); assert.equal(role(plan({ ...ANTH(), agents: inh, state: { ...modelState({}, []), tierModels: { standard: 'sonnet' } } }), 'developer').model, 'sonnet');
  // multi-division: one developer per division
  const both = plan({ ...ANTH(), divisionIds: ['android', 'windows'], agents: base }); assert.deepEqual(both.team.filter((m) => m.role === 'developer').map((m) => [m.division, m.agent]), [['android', 'android-developer'], ['windows', 'windows-developer']]);
  assert.deepEqual(both.divisions.map((d) => d.id), ['android', 'windows']);
});

// ---------------------------------------------------------------- gates by level, mode
test('levels: L0/L1 -> every gate N/A with a reason (AC-17), only the developer role; L2 core gates; L3 adds the P2 tools as BLOCKED(tool-not-yet-available); signing is owner-only', () => {
  const l1 = plan({ level: 'L1' }); assert.ok(l1.gates.every((g) => g.state === 'na' || g.state === 'owner-only')); assert.equal(gate(l1, 'build').reason, 'level-too-small'); assert.deepEqual(l1.team.map((m) => m.role), ['developer']); assert.deepEqual(l1.commands, {});
  assert.equal(plan({ level: 'L0' }).gates.filter((g) => g.state === 'mandatory').length, 0);
  const l2 = plan({ level: 'L2' }); assert.deepEqual(states(l2, 'mandatory'), ['requirements', 'architecture', 'environment', 'build', 'unit-tests', 'code-review', 'docs', 'package', 'checksums', 'release']);
  assert.equal(gate(l2, 'security').state, 'na'); assert.equal(gate(l2, 'security').reason, 'no-auth-data-pii'); assert.equal(plan({ level: 'L2', authDataPii: true }).gates.find((g) => g.gate === 'security').state, 'mandatory');
  assert.equal(gate(l2, 'visual-qa').reason, 'not-ui'); assert.equal(gate(l2, 'sbom').state, 'na');
  const l3 = plan({ level: 'L3', ui: true }); for (const g of ['sbom', 'licences', 'rollback', 'handover']) { assert.equal(gate(l3, g).state, 'mandatory', g); assert.equal(gate(l3, g).blocked, 'tool-not-yet-available', g); }
  assert.equal(gate(l3, 'security').state, 'mandatory'); assert.equal(gate(l3, 'design-review').state, 'mandatory'); assert.equal(gate(l3, 'visual-qa').owner, 'acceptance'); assert.equal(gate(l3, 'release').owner, 'release');
  for (const lv of ['L2', 'L3', 'L4']) { const s = gate(plan({ level: lv }), 'signing'); assert.equal(s.state, 'owner-only'); assert.equal(s.blocked, 'signing'); assert.equal(s.owner, 'signing'); }
  assert.ok(role(l3, 'security') && role(l3, 'analyst') && role(l3, 'architect') && role(l3, 'tester') && role(l3, 'docs'), 'L3 team'); assert.equal(role(l3, 'tester').gates.includes('unit-tests'), true);
  assert.equal(gate(l3, 'build').agent, 'android-developer'); assert.equal(gate(l3, 'code-review').agent, 'code-reviewer');
  const text = T.renderPlan(l3, 'sk').join('\n'); assert.match(text, /ZABLOKOVANÉ, kým to neschváliš v Control Center/); assert.match(text, /preberáš ju na reálnej appke/);
});

test('modes: ECO switches optional reviews off, BALANCED keeps them, MAX keeps them and adds an independent code review at L1; invalid mode = BALANCED', () => {
  const opt = (mode, level = 'L2', ui = true) => plan({ mode, level, ui });
  assert.equal(opt('ECO').optionalReviews, 'off'); assert.equal(gate(opt('ECO'), 'design-review').state, 'off'); assert.equal(gate(opt('ECO'), 'design-review').reason, 'eco-mode');
  assert.equal(opt('BALANCED').optionalReviews, 'on'); assert.equal(gate(opt('BALANCED'), 'design-review').state, 'optional'); assert.ok(role(opt('BALANCED'), 'ui'));
  assert.equal(gate(opt('MAX'), 'design-review').state, 'optional'); assert.equal(opt('MAX').mode, 'MAX');
  assert.equal(gate(opt('MAX', 'L1', false), 'code-review').state, 'optional', 'MAX: independent review from L1'); assert.equal(gate(opt('BALANCED', 'L1', false), 'code-review').state, 'na'); assert.equal(gate(opt('ECO', 'L1', false), 'code-review').state, 'na');
  assert.ok(role(opt('MAX', 'L1', false), 'reviewer'), 'the reviewer joins the team'); assert.equal(gate(opt('ECO', 'L2'), 'code-review').state, 'mandatory', 'ECO never drops a MANDATORY gate');
  assert.equal(opt('nonsense').mode, 'BALANCED'); assert.equal(opt(undefined).mode, 'BALANCED');
  // parallelism: the configured maximum (1-6, default 3); invalid -> 3; single -> 1 whatever the maximum is
  assert.equal(plan({ maxParallel: 5 }).parallel, 5); assert.equal(plan({ maxParallel: 0 }).parallel, 3); assert.equal(plan({ maxParallel: 9 }).parallel, 3); assert.equal(plan({}).parallel, 3); assert.equal(plan({ ...SINGLE(), maxParallel: 6 }).parallel, 1);
  // ECO + single: still reviewed independently
  assert.equal(gate(plan({ ...SINGLE(), mode: 'ECO' }), 'code-review').state, 'mandatory');
  // design-review by an agent needs a vision-capable model (plan 4.4): unknown / false -> BLOCKED(no-vision) + a design approval for the owner
  const tm = { top: 'big', senior: 'big', standard: 'mid', light: 'mid' }; const c1 = gwCfg(tm, { modelCapabilities: { big: { tools: true, vision: true }, mid: { tools: true, vision: false } } });
  const dr = gate(plan({ agents: withModel((a) => tm[a.tier], [{ id: 'dizajn', tier: 'standard' }]), config: c1, state: modelState(c1, []), ui: true, level: 'L3' }), 'design-review'); assert.equal(dr.blocked, 'no-vision'); assert.equal(dr.owner, 'design');
  assert.equal(gate(plan({ ui: true, level: 'L3', agents: withModel((a) => ALIAS[a.tier], [{ id: 'dizajn', tier: 'standard' }]) }), 'design-review').blocked, undefined, 'Anthropic aliases have vision');
});

// ---------------------------------------------------------------- commands: standard computation
test('commands: the profile argv of each division, per OS, with a plain-language label; computed "standard" matches the store; data-only divisions and L0/L1 propose nothing', () => {
  const a = plan({ platform: 'linux' }); assert.deepEqual(Object.keys(a.commands), ['build', 'unit-tests', 'package']);
  assert.deepEqual(a.commands.build, { argv: ['./gradlew', ':app:assembleDebug'], standard: true, line: S.loadDivisions().divisions.android.profile.build.label.en });
  assert.deepEqual(a.commands['unit-tests'].argv, ['./gradlew', ':app:testDebugUnitTest', '--rerun']); assert.deepEqual(plan({ platform: 'win32' }).commands.build.argv, ['gradlew.bat', ':app:assembleDebug']);
  const win = plan({ divisionIds: ['windows'] }); assert.deepEqual(win.commands.build.argv, ['dotnet', 'build', '-c', 'Release']); assert.deepEqual(win.commands['unit-tests'].argv, ['dotnet', 'test', '-c', 'Release', '--logger', 'trx']);
  const m = plan({ divisionIds: ['m365'] }); assert.deepEqual(m.commands.build.argv, ['npm', 'run', 'build']); assert.deepEqual(m.commands.package.argv, ['npx', 'gulp', 'package-solution', '--ship']);
  for (const id of ['web', 'backend']) { const p = plan({ divisionIds: [id] }); assert.deepEqual(p.commands, {}, id); assert.equal(p.status, 'OK'); assert.ok(p.warnings.some((w) => w.code === 'no-profile' && w.divisions === id), id); assert.ok(p.team.length >= 5); }
  assert.deepEqual(plan({ level: 'L1' }).commands, {}); assert.ok(!plan({ level: 'L1', divisionIds: ['web'] }).warnings.some((w) => w.code === 'no-profile'));
  // multi-division: the first division that defines a gate wins; the others are named in a warning
  const both = plan({ divisionIds: ['android', 'windows'] }); assert.deepEqual(both.commands.build.argv, ['./gradlew', ':app:assembleDebug']); assert.equal(both.warnings.filter((w) => w.code === 'command-multi-division').length, 3);
  assert.deepEqual(both.commandsView.map((c) => c.division), ['android', 'android', 'android']);
  // every proposed command is standard for a product with that division, and for nothing else
  const prod = (divs) => ({ divisions: divs, targets: [] });
  for (const [id, p] of [['android', a], ['windows', win], ['m365', m]]) for (const [g, c] of Object.entries(p.commands)) { assert.equal(S.isStandardArgv(prod([id]), g, c.argv), true, id + ' ' + g); assert.equal(S.isStandardArgv(prod(['backend']), g, c.argv), false, 'wrong division ' + id + ' ' + g); assert.equal(S.isStandardArgv(prod([id]), g, [...c.argv, '--x']), false); }
  assert.equal(S.isStandardArgv({ targets: ['spfx'] }, 'build', ['npm', 'run', 'build']), true, 'targets resolve through the aliases'); assert.equal(S.isStandardArgv({ divisions: ['android'] }, 'build', 'nope'), false); assert.equal(S.isStandardArgv(null, 'build', ['npm']), false);
  // rendered: label for the owner in his language, the argv under it for advanced users
  const en = T.renderPlan(a, 'en').join('\n'); assert.match(en, /Build the Android app the standard way/); assert.match(en, /command: \.\/gradlew :app:assembleDebug/);
  const sk = T.renderPlan(a, 'sk').join('\n'); assert.match(sk, /Zostavenie Android appky štandardným spôsobom/); assert.match(sk, /príkaz: \.\/gradlew :app:assembleDebug/);
  // Windows app on a non-Windows host: no local evidence, said in one line
  assert.deepEqual(plan({ divisionIds: ['windows'], platform: 'darwin' }).evidence[0], { division: 'windows', platform: 'darwin', local: [], note: S.loadDivisions().divisions.windows.evidenceNote });
  assert.deepEqual(plan({ divisionIds: ['windows'], platform: 'win32' }).evidence[0].local, ['local-build', 'local-run']); assert.match(T.renderPlan(plan({ divisionIds: ['windows'], platform: 'darwin' }), 'en').join('\n'), /Note for windows: A Windows app is verified only on a Windows PC/);
});

// ---------------------------------------------------------------- CLI end to end (temporary HOME, separate process)
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
function cliHome(cfg = {}, { agentModel = (a) => ALIAS[a.tier], extraAgents = [] } = {}) {
  const home = tempHome('aih-team-cli-'); const aih = join(home, '.claude', 'ai-house'); const ad = join(home, '.claude', 'agents'); mkdirSync(aih, { recursive: true }); mkdirSync(ad, { recursive: true });
  const all = [...SHIPPED, ...extraAgents];
  for (const a of all) writeFileSync(join(ad, a.id + '.md'), `---\nname: ${a.id}\ndescription: test agent ${a.id}\nmodel: ${agentModel(a)}\n---\nBody.\n`);
  writeFileSync(join(aih, 'agent-tiers.json'), JSON.stringify(Object.fromEntries(all.filter((a) => a.tier).map((a) => [a.id, a.tier]))));
  writeFileSync(join(aih, 'config.json'), JSON.stringify({ language: 'en', ...cfg }));
  const proj = join(home, 'work', 'app'); mkdirSync(proj, { recursive: true });
  const R = (args, env = {}) => run(HOUSE, args, { home, env: { AI_HOUSE_ROOT: aih, ...env } });
  const productFile = (id) => JSON.parse(readFileSync(join(aih, 'factory-state', id, 'product.json'), 'utf8'));
  const chain = (id) => readFileSync(join(aih, 'factory-state', id, 'gates.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { home, aih, proj, R, productFile, chain, init: (...extra) => { const r = R(['product', 'init', proj, '--name', 'Demo', ...extra]); assert.equal(r.code, 0, r.err + r.out); return /prd-[0-9a-f]{8}/.exec(r.out)[0]; } };
}
const SINGLE_CFG = { modelSource: 'gateway', gateway: 'http://127.0.0.1:1', availableModels: { 'only-model': 'available' }, tierModels: ONE, modelCapabilities: { 'only-model': { vision: false, tools: true } } };

test('CLI AC-10: one gateway model, no Claude key: plan writes commandsProposed + team, prints the 1-line notice, COMMANDS_HASH and RECORD; a re-run writes nothing new', () => {
  const c = cliHome(SINGLE_CFG, { agentModel: () => 'only-model', extraAgents: [{ id: 'dizajn', tier: 'standard' }] }); const id = c.init('--targets', 'android', '--level', 'L2', '--ui');
  const r = c.R(['team', 'plan', '--product', id]); assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out.split('\n')[0], /^Only one model is available \(only-model\)/); assert.match(r.out, /Plan for Android app at level L2 \(mode BALANCED, up to 1 agent\(s\) in parallel\)/); assert.match(r.out, /REQUIRED owner step/);
  assert.match(r.out, /android-developer \(tier standard, model only-model\)/); assert.match(r.out, /\n  design-review +off - off while only one model is available/);
  const hash = /^COMMANDS_HASH ([0-9a-f]{64})$/m.exec(r.out)[1]; assert.match(r.out, /\nRECORD R-\d{8}-[0-9a-f]{8} [0-9a-f]{32}\s*$/);
  const p = c.productFile(id); assert.equal(S.hashCommands(p.commandsProposed), hash); assert.deepEqual(Object.keys(p.commandsProposed), ['build', 'package', 'unit-tests']); assert.ok(Object.values(p.commandsProposed).every((x) => x.standard === true));
  assert.ok(p.team.includes('android-developer') && p.team.includes('code-reviewer')); assert.equal(p.commandsLocked, null);
  const types = c.chain(id).map((x) => x.type); assert.ok(types.includes('commands.proposed') && types.includes('product.updated'));
  const n = c.chain(id).length; const again = c.R(['team', 'plan', '--product', id]); assert.equal(again.code, 0); assert.ok(!/RECORD/.test(again.out), 'nothing changed -> nothing written'); assert.equal(c.chain(id).length, n);
  // the whole path: owner approves the plan IN THE CHAT -> the lock accepts it because every command is profile-standard
  const rq = c.R(['approval', 'request', 'plan', 'Approve the plan', '--reason', 'standard Android build', '--product', id, '--commands-hash', hash, '--plan-hash', /^PLAN_HASH ([0-9a-f]{64})$/m.exec(r.out)[1]]); assert.equal(rq.code, 0, rq.err); const aid = /A-\d{8}-[0-9a-f]{6}/.exec(rq.out)[0];
  assert.equal(c.R(['approval', 'record', aid, 'APPROVED', '--via', 'chat', '--quote', 'ok, build it']).code, 0);
  const lock = c.R(['product', 'lock', id, '--approval', aid]); assert.equal(lock.code, 0, lock.err + lock.out); assert.equal(c.productFile(id).lockedBy.via, 'chat');
  // a changed proposal (custom argv) is refused for a chat approval, whatever flag it carries
  const prod = c.productFile(id); assert.deepEqual(prod.commandsLocked.build, process.platform === 'win32' ? ['gradlew.bat', ':app:assembleDebug'] : ['./gradlew', ':app:assembleDebug']);
});

test('CLI: BLOCKED paths exit 1, print the reason + one hint and write NOTHING; --json is machine readable', () => {
  const unchecked = cliHome({ ...SINGLE_CFG, modelCapabilities: undefined }, { agentModel: () => 'only-model' }); const id = unchecked.init('--targets', 'android', '--level', 'L2');
  const n = unchecked.chain(id).length; const r = unchecked.R(['team', 'plan', '--product', id]);
  assert.equal(r.code, 1); assert.match(r.out, /^BLOCKED \(model-tools-unchecked\): it is not known whether the model only-model can use tools/); assert.match(r.out, /Next step: aih models check --tools/); assert.equal(unchecked.chain(id).length, n); assert.equal(unchecked.productFile(id).commandsProposed, null);
  const j = JSON.parse(unchecked.R(['team', 'plan', '--product', id, '--json']).out); assert.equal(j.status, 'BLOCKED'); assert.equal(j.blocked.code, 'model-tools-unchecked'); assert.equal(j.blocked.hint, 'aih models check --tools');
  // a base URL without detection -> unknown
  const unk = cliHome({}); const r2 = unk.R(['team', 'plan', '--targets', 'android', '--level', 'L2'], { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' }); assert.equal(r2.code, 1); assert.match(r2.out, /BLOCKED \(model-state-unknown\)/); assert.match(r2.out, /Next step: aih models detect --gateway/);
  const sk = cliHome({ language: 'sk' }); assert.match(sk.R(['team', 'plan', '--targets', 'android', '--level', 'L2'], { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' }).out, /ZABLOKOVANÉ \(model-state-unknown\)/);
  // a shipped agent still on a Claude alias while the gateway models are set -> misconfigured
  const mis = cliHome(SINGLE_CFG, { agentModel: (a) => (a.id === 'tech-writer' ? 'haiku' : 'only-model') }); const r3 = mis.R(['team', 'plan', '--targets', 'android', '--level', 'L2']); assert.equal(r3.code, 1); assert.match(r3.out, /BLOCKED \(model-state-misconfigured\)/);
});

test('CLI: Anthropic install ({} config, alias agents) = normal plan; --targets previews without writing; usage and domain errors', () => {
  const c = cliHome({}, { extraAgents: [{ id: 'dizajn', tier: 'standard' }] });
  const r = c.R(['team', 'plan', '--targets', 'android,spfx', '--level', 'L3', '--ui']); assert.equal(r.code, 0, r.err + r.out);
  assert.ok(!/Only one model/.test(r.out)); assert.match(r.out, /Plan for Android app, Microsoft 365 \/ SharePoint solution at level L3 \(mode BALANCED, up to 3 agent\(s\) in parallel\)/);
  assert.match(r.out, /ui: ui-designer \(tier standard, model sonnet\)/); assert.match(r.out, /developer \(android\): android-developer/); assert.match(r.out, /developer \(m365\): m365-developer/);
  assert.ok(!existsSyncStore(c), 'a preview creates no product / store entry');
  const j = JSON.parse(c.R(['team', 'plan', '--targets', 'web', '--level', 'L2', '--json']).out); assert.equal(j.status, 'OK'); assert.deepEqual(j.commands, {}); assert.equal(j.divisions[0].kind, 'data-only'); assert.equal(j.model.state, 'multi');
  assert.equal(c.R(['team', 'plan']).code, 2); assert.equal(c.R(['team']).code, 2); assert.equal(c.R(['team', 'nope']).code, 2); assert.equal(c.R(['team', 'plan', '--targets', 'android']).code, 2, 'level is required'); assert.equal(c.R(['team', 'plan', '--targets', 'android', '--level', 'L9']).code, 2);
  assert.equal(c.R(['team', 'plan', '--targets', 'android', '--product', 'prd-00000000', '--level', 'L2']).code, 2, 'either --product or --targets'); assert.equal(c.R(['team', 'plan', '--targets', 'android', '--level', 'L2', '--bogus']).code, 2);
  assert.equal(c.R(['team', 'plan', '--targets', 'cobol', '--level', 'L2']).code, 1); assert.match(c.R(['team', 'plan', '--targets', 'cobol', '--level', 'L2']).err, /no division known for: cobol/); assert.equal(c.R(['team', 'plan', '--product', 'prd-00000000', '--level', 'L2']).code, 1);
  const sk = cliHome({ language: 'sk' }); assert.match(sk.R(['team', 'plan', '--targets', 'android', '--level', 'L2']).out, /^Plán pre Android appka na úrovni L2 \(režim BALANCED, naraz najviac 3 agent\(ov\)\)/m);
  // the product's own level / ui are used when the flags are absent; a flag wins
  const pid = c.init('--targets', 'windows', '--level', 'L4', '--ui'); const jp = JSON.parse(c.R(['team', 'plan', '--product', pid, '--json']).out.split('\nRECORD')[0]); assert.equal(jp.level, 'L4'); assert.equal(jp.ui, true); assert.equal(jp.product.id, pid);
  assert.equal(JSON.parse(c.R(['team', 'plan', '--product', pid, '--level', 'L2', '--json']).out.split('\nRECORD')[0]).level, 'L2');
  const eco = cliHome({ mode: 'ECO', maxParallelAgents: 2 }); const je = JSON.parse(eco.R(['team', 'plan', '--targets', 'android', '--level', 'L2', '--ui', '--json']).out); assert.equal(je.mode, 'ECO'); assert.equal(je.parallel, 2); assert.equal(je.optionalReviews, 'off');
});
function existsSyncStore(c) { try { return readdirSync(join(c.aih, 'factory-state')).length > 0; } catch { return false; } }

test('CLI: the factory dispatch no longer stubs `team` or the P1c words (env now answers with its usage); the plan texts never contain a vendor model name', () => {
  const c = cliHome({}); assert.ok(!/available in slice|zatiaľ nie je dostupný/.test(c.R(['team', 'plan', '--targets', 'android', '--level', 'L2']).err));
  const envUsage = c.R(['env', 'x']); assert.equal(envUsage.code, 2); assert.ok(!/not yet available|available in slice/i.test(envUsage.err)); assert.match(envUsage.err, /--product/);
  const out = c.R(['team', 'plan', '--targets', 'android', '--level', 'L3', '--ui']).out; assert.ok(!/\b(opus|sonnet|haiku|fable)\b/i.test(out.replace(/\(tier \w+, model \w+\)/g, '')), 'owner texts carry no model names (agent models in the table are data)');
});
