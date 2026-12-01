// Gateway-agnostic model handling (Extension 4, plan 4.1-4.4, hard constraint: FreeLLMAPI and other gateways, even ONE unknown-named model).
// Pure helpers (rankTiers, fillTiers, modelState, capabilities, alias env), chooseModels with injected probes (no upgrade prompt on a gateway),
// the CLI (set-cap / check --tools / env) against a temporary HOME with a fake `claude`, and the installer with a one-model fake gateway.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { REPO, tempHome, run, seedClaude, IS_WIN, withFakeClaude } from './helpers.mjs';

process.env.AI_HOUSE_ROOT = join(tempHome(), 'ai-house-root');
const MODELS = await import('../ai-house/lib/models.mjs');
const { rankTiers, suggestTiers, fillTiers, modelState, chooseModels, effectiveCapabilities, defaultCapabilities, withCapabilityDefaults, aliasEnv, missingAliasEnv, buildClaudeInvocation, isFableFamily, classifyModelId, TIERS, effectiveTierModels } = MODELS;
const { t } = await import('../ai-house/lib/i18n.mjs');

const ENV = { ANTHROPIC_BASE_URL: 'http://gw.local:1' };
const detect = (ids, extra = {}) => { const log = []; const asked = []; return chooseModels({ useGateway: true, detect: true, interactive: true, ask: async (q) => { asked.push(q); return 'y'; }, env: ENV, settingsFile: '/nonexistent.json', listFn: async () => ({ ok: true, models: ids.map((id) => ({ id })) }), probeFn: () => 'available', log: (s) => log.push(s), ...extra }).then((r) => ({ r, log, asked })); };
const allSame = (r, id) => TIERS.every((x) => r.tierModels[x] === id);

// ---------------------------------------------------------------- tier ranking
test('rankTiers: an unrecognised, non-excluded id is mid class (behind recognised mid); excluded ids stay out', () => {
  for (const id of ['gpt-4o', 'deepseek-chat', 'qwen2.5-coder', 'auto', 'my-private-model']) { assert.equal(classifyModelId(id).cls, null, id + ' is not recognised by name'); assert.deepEqual(rankTiers([id]).standard, [id], id); }
  assert.deepEqual(rankTiers(['gpt-4o', 'llama-3.3-70b-versatile', 'auto']).standard, ['llama-3.3-70b-versatile', 'auto', 'gpt-4o'], 'recognised mid first, unrecognised alphabetically');
  assert.deepEqual(rankTiers(['text-embedding-3-small', 'whisper-1', 'dall-e-3', 'tts-1']), { top: [], senior: [], standard: [], light: [] });
  assert.deepEqual(rankTiers(['--evil', 'a b']), { top: [], senior: [], standard: [], light: [] }, 'invalid ids are dropped');
  assert.equal(suggestTiers(['gpt-4o-mini', 'auto']).light, 'gpt-4o-mini', 'a recognised light model is still light');
});

test('fillTiers: nearest STRONGER tier first, then a weaker one, then the pool; only empty tiers are reported', () => {
  assert.deepEqual(fillTiers({ top: 'a', senior: 'a' }, []), { tierModels: { top: 'a', senior: 'a', standard: 'a', light: 'a' }, filled: { standard: 'a', light: 'a' } });
  assert.deepEqual(fillTiers({ top: 'big', standard: 'mid' }, []).tierModels, { top: 'big', senior: 'big', standard: 'mid', light: 'mid' });
  assert.deepEqual(fillTiers({ light: 'tiny' }, []).tierModels, { top: 'tiny', senior: 'tiny', standard: 'tiny', light: 'tiny' }, 'only a weaker model exists: better than nothing');
  assert.deepEqual(fillTiers({}, ['p', 'q'], (id) => id !== 'p').tierModels, { top: 'q', senior: 'q', standard: 'q', light: 'q' });
  assert.deepEqual(fillTiers({}, []), { tierModels: {}, filled: {} });
});

// ---------------------------------------------------------------- chooseModels on a gateway: exactly ONE model
for (const id of ['gpt-4o', 'deepseek-chat', 'auto', 'llama-3.3-70b-versatile', 'deepseek-r1', 'gpt-4o-mini']) {
  test(`gateway with exactly one model "${id}": every tier uses it, no upgrade prompt, one notice line, config.tierFilled`, async () => {
    const { r, log, asked } = await detect([id, 'text-embedding-3-small', 'whisper-1']);
    assert.equal(r.modelSource, 'gateway'); assert.ok(allSame(r, id), JSON.stringify(r.tierModels)); assert.deepEqual(r.blocked, {}); assert.deepEqual(r.upgraded, {});
    assert.equal(asked.length, 0, 'no question (neither "use it?" nor the upgrade prompt) when --gateway was given'); assert.ok(Object.keys(r.tierFilled).length >= 1);
    const notice = log.filter((l) => /Only one model/.test(l)); assert.equal(notice.length, 1); assert.ok(notice[0].includes(id)); assert.ok(!log.some((l) => /stronger\/more expensive/i.test(l)));
    assert.deepEqual(modelState({ modelSource: 'gateway', tierModels: r.tierModels, availableModels: r.availability }, Object.values(r.tierModels)).state, 'single');
  });
}

test('gateway with a mixed pool: roles keep their own models, only truly empty tiers are filled (and told in one line)', async () => {
  const mixed = await detect(['gpt-4o', 'gpt-4o-mini', 'deepseek-r1', 'llama-3.3-70b-versatile', 'qwen2.5-coder']);
  assert.deepEqual(mixed.r.tierModels, { top: 'deepseek-r1', senior: 'deepseek-r1', standard: 'llama-3.3-70b-versatile', light: 'gpt-4o-mini' }); assert.deepEqual(mixed.r.tierFilled, {});
  assert.ok(!mixed.log.some((l) => /Only one model|nearest stronger/.test(l)), 'nothing filled -> no notice');
  assert.equal(modelState({ modelSource: 'gateway', tierModels: mixed.r.tierModels }, []).state, 'multi');
  // only strong models: standard and light are filled from the nearest stronger tier
  const strong = await detect(['deepseek-r1', 'gemini-2.5-pro']);
  assert.deepEqual(strong.r.tierModels, { top: 'deepseek-r1', senior: 'gemini-2.5-pro', standard: 'gemini-2.5-pro', light: 'gemini-2.5-pro' }); assert.deepEqual(Object.keys(strong.r.tierFilled), ['standard', 'light']);
  assert.equal(strong.log.filter((l) => /nearest stronger/.test(l)).length, 1);
  // a model that does not answer is skipped; the next candidate fills in
  const skip = await detect(['gpt-4o', 'auto'], { probeFn: (id) => (id === 'auto' ? 'unavailable' : 'available') });
  assert.ok(allSame(skip.r, 'gpt-4o'));
  // everything unavailable: nothing is invented
  const none = await detect(['gpt-4o'], { probeFn: () => 'unavailable' }); assert.deepEqual(none.r.tierModels, {});
});

test('Anthropic path is unchanged: still asks before a stronger model is used (upgrade prompt) and never fills tiers', async () => {
  const asked = [];
  const r = await chooseModels({ detect: true, interactive: true, ask: async (q) => { asked.push(q); return 'n'; }, env: {}, settingsFile: '/nonexistent.json', probeFn: (id) => (id === 'opus' ? 'available' : 'unavailable'), log: () => {} });
  assert.equal(r.modelSource, 'anthropic'); assert.deepEqual(r.tierFilled, {}); assert.equal(asked.length, 1, 'the upgrade question is still asked'); assert.deepEqual(Object.keys(r.blocked).sort(), ['light', 'standard']);
});

// ---------------------------------------------------------------- modelState (plan 4.2)
test('modelState: Anthropic incl. {} = multi; gateway one id = single; two ids = multi', () => {
  for (const cfg of [{}, null, undefined, { tierModels: { top: 'opus', senior: 'opus', standard: 'sonnet', light: 'haiku' } }, { modelSource: 'anthropic', availableModels: { opus: 'available' } }]) {
    const s = modelState(cfg, ['opus', 'sonnet', 'haiku']); assert.equal(s.state, 'multi', JSON.stringify(cfg)); assert.equal(s.gateway, false); assert.equal(s.advisorAvailable, true);
  }
  const one = { modelSource: 'gateway', tierModels: { top: 'x', senior: 'x', standard: 'x', light: 'x' } };
  const s1 = modelState(one, ['x', 'x']); assert.equal(s1.state, 'single'); assert.deepEqual(s1.models, ['x']); assert.equal(s1.advisorAvailable, false, 'top === standard -> no advisor');
  const two = modelState({ modelSource: 'gateway', tierModels: { top: 'big', senior: 'big', standard: 'big', light: 'small' } }, []); assert.equal(two.state, 'multi'); assert.equal(two.advisorAvailable, false, 'top === standard even with two models');
  assert.equal(modelState({ modelSource: 'gateway', tierModels: { top: 'a', senior: 'a', standard: 'b', light: 'b' } }, []).advisorAvailable, true);
  assert.deepEqual(modelState({ modelSource: 'gateway', tierModels: { top: 'x', senior: 'x', standard: 'x', light: 'x' } }, { a: 'x', b: 'x' }).state, 'single', 'agent models may be passed as an object');
});

test('modelState: a base URL that was never detected is unknown (the default after `install --yes`)', () => {
  assert.equal(modelState({}, [], { baseUrlSet: true }).state, 'unknown');
  assert.equal(modelState({ tierModels: { top: 'x' } }, [], { baseUrlSet: true }).state, 'unknown', 'a hand-made `aih models set` is not a detection');
  assert.equal(modelState({ modelSource: 'anthropic', availableModels: { opus: 'available' } }, [], { baseUrlSet: true }).state, 'multi', 'detected Anthropic models behind a proxy are fine');
  assert.equal(modelState({ modelSource: 'gateway', tierModels: { top: 'x', senior: 'x', standard: 'y', light: 'y' } }, [], { baseUrlSet: true }).state, 'multi');
  assert.equal(modelState({}, [], { baseUrlSet: false }).state, 'multi');
  assert.equal(modelState({}, [], { baseUrlSet: true }).advisorAvailable, false);
});

test('modelState: misconfigured = a gateway with an empty tier, or a shipped agent still on a Claude alias that no tier maps to', () => {
  const empty = modelState({ modelSource: 'gateway', tierModels: { top: 'x', senior: 'x' } }, []); assert.equal(empty.state, 'misconfigured'); assert.equal(empty.reason, 'empty-tier'); assert.deepEqual(empty.empty, ['standard', 'light']);
  assert.equal(modelState({ modelSource: 'gateway' }, []).state, 'misconfigured', 'gateway without any tier model');
  const full = { modelSource: 'gateway', tierModels: { top: 'x', senior: 'x', standard: 'x', light: 'x' } };
  const alias = modelState(full, ['x', 'sonnet', 'haiku']); assert.equal(alias.state, 'misconfigured'); assert.equal(alias.reason, 'agent-on-alias'); assert.deepEqual(alias.aliases, ['sonnet', 'haiku']);
  assert.equal(modelState(full, ['x', 'inherit']).state, 'single', 'inherit is not an alias');
  assert.equal(modelState({ modelSource: 'gateway', tierModels: { top: 'opus', senior: 'opus', standard: 'opus', light: 'opus' } }, ['opus']).state, 'single', 'a gateway that really serves the id "opus" is fine');
  assert.equal(modelState(full, ['x', 'qwen3']).state, 'single', 'agents on other gateway ids are not our business here');
  assert.equal(modelState({ modelSource: 'anthropic' }, ['sonnet']).state, 'multi', 'aliases are the normal case on Anthropic');
});

// ---------------------------------------------------------------- capabilities + alias env
test('capabilities: Anthropic and claude-* ids default to true/true, gateway ids to unknown; owner values win; defaults never overwrite', () => {
  assert.deepEqual(defaultCapabilities('opus'), { vision: true, tools: true }); assert.deepEqual(defaultCapabilities('claude-3-5-sonnet'), { vision: true, tools: true });
  assert.deepEqual(defaultCapabilities('gpt-4o'), { vision: 'unknown', tools: 'unknown' }); assert.deepEqual(defaultCapabilities('auto'), { vision: 'unknown', tools: 'unknown' });
  const cfg = { modelCapabilities: { 'gpt-4o': { vision: false, tools: true }, auto: { tools: 'maybe' }, __proto__x: 1 } };
  assert.deepEqual(effectiveCapabilities(cfg, 'gpt-4o'), { vision: false, tools: true }); assert.deepEqual(effectiveCapabilities(cfg, 'auto'), { vision: 'unknown', tools: 'unknown' });
  assert.deepEqual(effectiveCapabilities({}, 'haiku'), { vision: true, tools: true }); assert.deepEqual(effectiveCapabilities(null, 'x'), { vision: 'unknown', tools: 'unknown' });
  assert.deepEqual(effectiveCapabilities({ modelCapabilities: { x: { tools: false } } }, 'x'), { vision: 'unknown', tools: false });
  const merged = withCapabilityDefaults({ keep: { vision: false, tools: false } }, ['keep', 'new', 'sonnet', '--bad']); assert.deepEqual(merged.keep, { vision: false, tools: false }); assert.deepEqual(merged.new, { vision: 'unknown', tools: 'unknown' }); assert.ok(!('--bad' in merged));
});

test('alias env: top -> opus, standard -> sonnet, light -> haiku + small-fast; missing = absent or different', () => {
  const tm = { top: 'big', senior: 'big', standard: 'mid', light: 'tiny' };
  assert.deepEqual(aliasEnv(tm), { ANTHROPIC_DEFAULT_OPUS_MODEL: 'big', ANTHROPIC_DEFAULT_SONNET_MODEL: 'mid', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'tiny', ANTHROPIC_SMALL_FAST_MODEL: 'tiny' });
  assert.deepEqual(aliasEnv({}), {}); assert.equal(Object.keys(missingAliasEnv({}, tm)).length, 4); assert.deepEqual(missingAliasEnv(aliasEnv(tm), tm), {});
  assert.deepEqual(missingAliasEnv({ ...aliasEnv(tm), ANTHROPIC_DEFAULT_SONNET_MODEL: 'other' }, tm), { ANTHROPIC_DEFAULT_SONNET_MODEL: 'mid' });
  assert.deepEqual(missingAliasEnv('junk', { top: 'a', standard: 'a', light: 'a' }).ANTHROPIC_SMALL_FAST_MODEL, 'a');
});

test('isFableFamily: a `fable` word in any id, any case; look-alikes are not in the family', () => {
  for (const id of ['fable', 'Fable', 'claude-fable-5', 'vendor/fable:latest', 'x-FABLE-y']) assert.equal(isFableFamily(id), true, id);
  for (const id of ['fabled', 'unfable', 'opus', 'gpt-4o', '', null, 5, '--fable x']) assert.equal(isFableFamily(id), false, String(id));
});

test('buildClaudeInvocation: POSIX = plain argv; Windows .cmd shim = ONE quoted line via ComSpec, refusing characters that cannot be quoted', () => {
  assert.deepEqual(buildClaudeInvocation(['-p', 'hi there', '--model', 'x'], { platform: 'linux' }), { file: 'claude', args: ['-p', 'hi there', '--model', 'x'], options: {} });
  assert.equal(buildClaudeInvocation(['-p', 'a\nb'], { platform: 'linux' }), null); assert.equal(buildClaudeInvocation('nope', { platform: 'linux' }), null);
  const env = { PATH: 'C:\\npm', ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
  const w = buildClaudeInvocation(['-p', 'read the file', '--model', 'gpt-4o'], { platform: 'win32', env, exists: (f) => f === 'C:\\npm\\claude.cmd' });
  assert.equal(w.file, 'C:\\Windows\\System32\\cmd.exe'); assert.deepEqual(w.args.slice(0, 3), ['/d', '/s', '/c']); assert.equal(w.args[3], '"' + '"C:\\npm\\claude.cmd" "-p" "read the file" "--model" "gpt-4o"' + '"'); assert.equal(w.options.windowsVerbatimArguments, true);
  for (const bad of ['a&b', 'a"b', '50%', 'a|b', 'x!y']) assert.equal(buildClaudeInvocation(['-p', bad], { platform: 'win32', env, exists: (f) => f.endsWith('claude.cmd') }), null, bad);
  assert.equal(buildClaudeInvocation(['-p', 'x'], { platform: 'win32', env, exists: (f) => f.endsWith('claude.exe') }).file, 'C:\\npm\\claude.exe', '.exe runs directly');
});

// ---------------------------------------------------------------- namespace files (en + sk twins)
test('messages/models.{en,sk}.json: same keys, same placeholders, no model names; t() resolves the namespace', () => {
  const rd = (f) => JSON.parse(readFileSync(join(REPO, 'ai-house', 'lib', 'messages', f), 'utf8'));
  const en = rd('models.en.json'), sk = rd('models.sk.json');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(sk).sort());
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const k of Object.keys(en)) { assert.ok(k.startsWith('models.'), k); assert.equal(ph(sk[k]), ph(en[k]), k); assert.ok(en[k].trim() && sk[k].trim(), k); assert.ok(!/\b(opus|sonnet|haiku|fable)\b/i.test(en[k] + sk[k]), 'model name in ' + k); }
  assert.match(t('models.m.single', { id: 'x' }, 'sk'), /jeden model/); assert.match(t('models.m.single', { id: 'x' }, 'en'), /Only one model/);
});

// ---------------------------------------------------------------- CLI: set-cap / check --tools / env (temporary HOME, fake claude)
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
function cliHome(cfg = {}) {
  const home = tempHome('aih-mg-'); const aih = join(home, '.claude', 'ai-house'); mkdirSync(aih, { recursive: true });
  writeFileSync(join(aih, 'config.json'), JSON.stringify({ language: 'en', ...cfg }, null, 2));
  return { home, aih, R: (args, env = {}) => run(HOUSE, args, { home, env: { AI_HOUSE_ROOT: aih, ...env } }), cfg: () => JSON.parse(readFileSync(join(aih, 'config.json'), 'utf8')) };
}
const GW1 = { modelSource: 'gateway', gateway: 'http://127.0.0.1:1', availableModels: { 'gpt-4o': 'available' }, tierModels: { top: 'gpt-4o', senior: 'gpt-4o', standard: 'gpt-4o', light: 'gpt-4o' } };

test('aih models set-cap: validates, stores true/false per model, keeps the other flag, audited; usage errors exit 2', () => {
  const c = cliHome(GW1);
  const ok = c.R(['models', 'set-cap', 'gpt-4o', 'vision=no', 'tools=yes']); assert.equal(ok.code, 0, ok.err); assert.match(ok.out, /gpt-4o: vision=false, tools=true/);
  assert.deepEqual(c.cfg().modelCapabilities['gpt-4o'], { vision: false, tools: true });
  assert.equal(c.R(['models', 'set-cap', 'gpt-4o', 'vision=yes']).code, 0); assert.deepEqual(c.cfg().modelCapabilities['gpt-4o'], { vision: true, tools: true }, 'the other flag is kept');
  assert.equal(c.cfg().tierModels.top, 'gpt-4o', 'other config keys are untouched');
  for (const bad of [['models', 'set-cap'], ['models', 'set-cap', 'gpt-4o'], ['models', 'set-cap', 'gpt-4o', 'vision=maybe'], ['models', 'set-cap', 'gpt-4o', 'speed=yes'], ['models', 'set-cap', '--evil', 'tools=yes'], ['models', 'set-cap', 'a b', 'tools=no']]) { const r = c.R(bad); assert.equal(r.code, 2, bad.join(' ')); }
  assert.match(readFileSync(join(c.aih, 'audit.jsonl'), 'utf8'), /config\.modelCapabilities/);
  const sk = cliHome({ ...GW1, language: 'sk' }); assert.match(sk.R(['models', 'set-cap', 'gpt-4o', 'vision=maybe']).err, /očakávané vision=yes\|no/);
});

test('aih models env: PRINTS the settings.json env lines from tierModels and changes nothing', () => {
  const c = cliHome({ ...GW1, tierModels: { top: 'big', senior: 'big', standard: 'mid', light: 'tiny' } });
  const settings = join(c.home, '.claude', 'settings.json'); writeFileSync(settings, '{"theme":"dark"}\n'); const before = readFileSync(settings, 'utf8'); const cfgBefore = readFileSync(join(c.aih, 'config.json'), 'utf8');
  const r = c.R(['models', 'env']); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /"ANTHROPIC_DEFAULT_OPUS_MODEL": "big",/); assert.match(r.out, /"ANTHROPIC_DEFAULT_SONNET_MODEL": "mid",/); assert.match(r.out, /"ANTHROPIC_DEFAULT_HAIKU_MODEL": "tiny",/); assert.match(r.out, /"ANTHROPIC_SMALL_FAST_MODEL": "tiny"\n\}/); assert.match(r.out, /ASSUMPTION/);
  assert.equal(readFileSync(settings, 'utf8'), before); assert.equal(readFileSync(join(c.aih, 'config.json'), 'utf8'), cfgBefore);
  assert.equal(cliHome({}).R(['models', 'env']).code, 1, 'no tier models yet -> hint, exit 1');
});

const claudeScript = (dir, body) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'claude'), `#!/bin/sh\ncase "$1" in --version) echo "2.1.400 (Claude Code)"; exit 0;; esac\necho "$@" > "$AIH_ARGS_FILE"\npwd > "$AIH_CWD_FILE"\n${body}\n`); chmodSync(join(dir, 'claude'), 0o755); return dir + delimiter + process.env.PATH; };
test('aih models check --tools (owner-run): one claude -p in an empty temp dir with only Read allowed; token in the answer = tools:true, otherwise false; failures are inconclusive', { skip: IS_WIN && 'POSIX fake claude' }, () => {
  const c = cliHome(GW1); const af = join(c.home, 'args.txt'), cw = join(c.home, 'cwd.txt');
  const env = (body) => ({ PATH: claudeScript(join(c.home, 'fb'), body), AIH_ARGS_FILE: af, AIH_CWD_FILE: cw, AIH_TELEMETRY: '1' });
  const yes = c.R(['models', 'check', '--tools'], env('if [ -f token.txt ]; then cat token.txt; else echo OK; fi')); assert.equal(yes.code, 0, yes.err + yes.out);
  assert.match(yes.out, /Owner-run check/); assert.match(yes.out, /gpt-4o: tools = true/); assert.equal(c.cfg().modelCapabilities['gpt-4o'].tools, true); assert.equal(c.cfg().modelCapabilities['gpt-4o'].toolsCheckedBy, 'owner');
  const args = readFileSync(af, 'utf8'); assert.match(args, /^-p Read the file token\.txt/); assert.match(args, /--model gpt-4o/); assert.match(args, /--tools Read --allowedTools Read --permission-mode dontAsk\s*$/);
  const cwd = readFileSync(cw, 'utf8').trim(); assert.ok(!cwd.startsWith(c.home) || cwd.includes('aih-tools-'), 'ran in a temp dir: ' + cwd); assert.ok(!existsSync(cwd), 'the temp dir is removed');
  const no = c.R(['models', 'check', '--tools'], env('echo "I have no file tools here"')); assert.equal(no.code, 0, 'the check ran and recorded false'); assert.match(no.out, /tools = false/); assert.equal(c.cfg().modelCapabilities['gpt-4o'].tools, false);
  const keep = c.cfg().modelCapabilities['gpt-4o'];
  const bad = c.R(['models', 'check', '--tools'], env('echo "API Error: 404 model_not_found" >&2; exit 1')); assert.equal(bad.code, 1); assert.match(bad.err, /Inconclusive \(model-unavailable\)/); assert.deepEqual(c.cfg().modelCapabilities['gpt-4o'], keep, 'inconclusive records nothing');
  const mdl = c.R(['models', 'check', '--tools', '--model', 'other/model:1'], env('cat token.txt')); assert.equal(mdl.code, 0); assert.equal(c.cfg().modelCapabilities['other/model:1'].tools, true); assert.match(readFileSync(af, 'utf8'), /--model other\/model:1/);
  assert.equal(c.R(['models', 'check']).code, 2, '--tools is required'); assert.equal(c.R(['models', 'check', '--tools', '--model', '--evil']).code, 2);
});

test('the tools check is NEVER started by the installer, detect or team plan (owner-run only)', () => {
  const src = (f) => readFileSync(join(REPO, f), 'utf8');
  assert.ok(!/checkTools|check --tools|toolsCheck/.test(src('scripts/install.mjs').replace(/\/\/.*$/gm, '')), 'install.mjs does not call it');
  const team = src('ai-house/lib/team.mjs').replace(/\/\/.*$/gm, ''); assert.ok(!/checkTools|spawnSync|execFile/.test(team), 'team.mjs has no process spawning');
  const cli = src('ai-house/lib/models-cli.mjs'); const uses = [...cli.matchAll(/checkTools\(/g)].length; assert.equal(uses, 2, 'declared once, called once (in the `check` branch)');
});

// ---------------------------------------------------------------- installer: one-model gateway + factory dir
const gateways = []; after(() => { for (const g of gateways) g.kill(); });
async function startGateway(models, home) {
  const child = spawn(process.execPath, [join(REPO, 'tests', 'fixtures', 'fake-gateway.mjs'), 'openai', join(home, 'gateway.log')], { env: { PATH: process.env.PATH, FAKE_MODELS: JSON.stringify(models), FAKE_TOKEN: 'FAKETOKEN-gw1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  gateways.push(child);
  const port = await new Promise((res, rej) => { let b = ''; const tm = setTimeout(() => rej(new Error('gateway did not start')), 10000); child.stdout.on('data', (d) => { b += d; const m = /PORT (\d+)/.exec(b); if (m) { clearTimeout(tm); res(Number(m[1])); } }); });
  return `http://127.0.0.1:${port}`;
}
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

test('install --yes --detect-models against a ONE-model gateway ("auto"): all tiers + agents use it, advisor = top tier, capabilities unknown, factory/ copied, uninstall removes it', async () => {
  const home = tempHome('aih-mg-i-'); const c = seedClaude(home); const url = await startGateway(['auto'], home);
  const env = { ...withFakeClaude(home, []), ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'FAKETOKEN-gw1' };
  const r = run(join(REPO, 'scripts', 'install.mjs'), ['--yes', '--detect-models'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /Only one model is available \(auto\)/); assert.ok(!/stronger\/more expensive/.test(r.out));
  const cfg = JSON.parse(readFileSync(join(c, 'ai-house', 'config.json'), 'utf8'));
  assert.deepEqual(cfg.tierModels, { top: 'auto', senior: 'auto', standard: 'auto', light: 'auto' }); assert.equal(cfg.advisorModel, 'auto', 'a gateway advisor defaults to the top tier model'); assert.deepEqual(cfg.modelCapabilities, { auto: { vision: 'unknown', tools: 'unknown' } });
  assert.ok(Object.keys(cfg.tierFilled).length >= 1);
  for (const a of ['cto-advisor', 'tech-writer', 'security-reviewer', 'qa-tester']) assert.match(readFileSync(join(c, 'agents', a + '.md'), 'utf8'), /^model: auto$/m, a);
  assert.ok(!/^model: (haiku|sonnet|opus|fable)$/m.test(readFileSync(join(c, 'agents', 'backend-developer.md'), 'utf8')));
  // the installed layout carries ai-house/factory/ (loadGates would ENOENT otherwise) and the manifest lists it
  for (const f of ['gates.json', 'divisions.json']) { assert.ok(existsSync(join(c, 'ai-house', 'factory', f)), f); assert.equal(sha(join(c, 'ai-house', 'factory', f)), sha(join(REPO, 'ai-house', 'factory', f))); }
  const man = JSON.parse(readFileSync(join(c, 'ai-house', 'install-manifest.json'), 'utf8')); assert.ok(man.files.some((x) => x.path === 'ai-house/factory/divisions.json') && man.files.some((x) => x.path === 'ai-house/factory/gates.json'));
  for (const f of ['models.en.json', 'models.sk.json', 'factory.en.json']) assert.ok(man.files.some((x) => x.path === 'ai-house/lib/messages/' + f), f);
  // an installed copy can load its catalogs
  const probe = run(join(c, 'ai-house', 'bin', 'house.mjs'), ['team', 'plan', '--targets', 'backend', '--level', 'L1', '--json'], { home, env: { AI_HOUSE_ROOT: join(c, 'ai-house'), PATH: process.env.PATH } });
  assert.ok(probe.out.includes('"status"'), probe.out + probe.err);
  // a re-run keeps an advisor the owner already chose; a second install is idempotent
  const again = run(join(REPO, 'scripts', 'install.mjs'), ['--yes'], { home, env }); assert.equal(again.code, 0, again.err); assert.equal(JSON.parse(readFileSync(join(c, 'ai-house', 'config.json'), 'utf8')).advisorModel, 'auto');
  const u = run(join(REPO, 'scripts', 'uninstall.mjs'), [], { home, env }); assert.equal(u.code, 0, u.err); assert.ok(!existsSync(join(c, 'ai-house', 'factory', 'divisions.json')), 'uninstall removes the factory catalogs');
});

test('install: advisorModel accepts any valid model id (also an existing gateway id), refuses nothing silently', () => {
  const home = tempHome('aih-mg-a-'); const c = seedClaude(home); mkdirSync(join(c, 'ai-house'), { recursive: true });
  writeFileSync(join(c, 'ai-house', 'config.json'), JSON.stringify({ advisorModel: 'deepseek-r1' }));
  const r = run(join(REPO, 'scripts', 'install.mjs'), ['--yes'], { home, env: withFakeClaude(home, []) }); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /advisor model: deepseek-r1/); assert.match(readFileSync(join(c, 'agents', 'cto-advisor.md'), 'utf8'), /^model: deepseek-r1$/m);
  const home2 = tempHome('aih-mg-b-'); const c2 = seedClaude(home2); mkdirSync(join(c2, 'ai-house'), { recursive: true }); writeFileSync(join(c2, 'ai-house', 'config.json'), JSON.stringify({ advisorModel: '--evil' }));
  const r2 = run(join(REPO, 'scripts', 'install.mjs'), ['--yes'], { home: home2, env: withFakeClaude(home2, []) }); assert.equal(r2.code, 0); assert.match(r2.out, /advisor model: opus/, 'an invalid stored value falls back to the default');
});
