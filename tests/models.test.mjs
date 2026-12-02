// Role-based model selection (v0.4): tiers, selection (never upgrade silently), name heuristics, gateway discovery against a FAKE local gateway
// (no real network), the Windows probe command without shell args (DEP0190), migration from the v0.3 modelMap, aih models set/detect/reset,
// and that a gateway token is never written anywhere.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { REPO, tempHome, run, seedClaude, snapshot, IS_WIN, withFakeClaude, aihRunIn } from './helpers.mjs';
import {
  classifyProbe, cleanMap, applyMap, renderAgentModel, frontmatterModel, classifyModelId, rankTiers, suggestTiers, resolveTiers, anthropicPrefs, ALIASES, TIERS,
  effectiveTierModels, probeInvocation, sanitizeBaseUrl, gatewayConfig, fetchGatewayModels, parseModelList, chooseModels, isModelId,
} from '../ai-house/lib/models.mjs';

process.env.AI_HOUSE_ROOT = join(tempHome(), 'ai-house-root'); // in-process library calls read config.language from here (never the real ~/.claude)
const INSTALL = join(REPO, 'scripts', 'install.mjs'); const UNINSTALL = join(REPO, 'scripts', 'uninstall.mjs');
const J = (f) => JSON.parse(readFileSync(f, 'utf8'));
const model = (c, name) => frontmatterModel(readFileSync(join(c, 'agents', name + '.md'), 'utf8'));
const cfgOf = (c) => J(join(c, 'ai-house', 'config.json'));
const TOKEN = 'FAKETOKEN-' + 'c0ffee1234';

// ---- fake gateway (separate process) ----
const gateways = [];
after(() => { for (const g of gateways) g.kill(); });
async function startGateway(format, models, home, extraEnv = {}) {
  const log = join(home, 'gateway.log');
  const child = spawn(process.execPath, [join(REPO, 'tests', 'fixtures', 'fake-gateway.mjs'), format, log], { env: { PATH: process.env.PATH, FAKE_MODELS: JSON.stringify(models), FAKE_TOKEN: TOKEN, ...extraEnv }, stdio: ['ignore', 'pipe', 'ignore'] });
  gateways.push(child);
  const port = await new Promise((res, rej) => { let b = ''; const t = setTimeout(() => rej(new Error('gateway did not start')), 10000); child.stdout.on('data', (d) => { b += d; const m = /PORT (\d+)/.exec(b); if (m) { clearTimeout(t); res(Number(m[1])); } }); });
  return { url: `http://127.0.0.1:${port}`, port, requests: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []), stop: () => child.kill() };
}
const noTokenAnywhere = (dir) => { for (const [f, b64] of Object.entries(snapshot(dir))) assert.ok(!Buffer.from(b64, 'base64').toString('utf8').includes(TOKEN), 'token found in ' + f); };
const GW_MODELS = ['gpt-4o-mini', 'gpt-4o', 'deepseek-r1', 'llama-3.3-70b-versatile', 'text-embedding-3-small', 'whisper-1'];

test('classifyProbe: model_not_found / unrecognized_model / no access = unavailable; other failures = unknown (kept); success = available', () => {
  assert.equal(classifyProbe({ status: 0, stdout: 'OK' }), 'available');
  assert.equal(classifyProbe({ status: 1, stderr: 'API Error 404 model_not_found' }), 'unavailable');
  assert.equal(classifyProbe({ status: 1, stderr: '[claude-code:unrecognized_model] x' }), 'unavailable');
  assert.equal(classifyProbe({ status: 1, stderr: 'Your account may not have access to model opus' }), 'unavailable');
  assert.equal(classifyProbe({ status: 1, stderr: 'ECONNREFUSED network down' }), 'unknown');
  assert.equal(classifyProbe({ status: null, error: new Error('ETIMEDOUT') }), 'unknown');
});

test('every shipped agent has a tier in org.json (top = cto-advisor; senior; standard incl. platform devs; light)', () => {
  const org = J(join(REPO, 'ai-house', 'defaults', 'org.json')); const tier = Object.fromEntries(org.nodes.filter((n) => n.kind === 'agent').map((n) => [n.id, n.tier]));
  const files = ['android-developer', 'backend-developer', 'business-analyst', 'code-reviewer', 'cto-advisor', 'git-manager', 'graphify-knowledge-manager', 'graphify-setup', 'ios-developer', 'm365-developer', 'power-automate-specialist', 'qa-tester', 'security-reviewer', 'solution-architect', 'tech-writer', 'ui-designer', 'windows-developer'];
  for (const f of files) assert.ok(TIERS.includes(tier[f]), f + ' has a tier');
  assert.equal(tier['cto-advisor'], 'top'); for (const n of ['solution-architect', 'code-reviewer', 'security-reviewer']) assert.equal(tier[n], 'senior', n);
  for (const n of ['backend-developer', 'windows-developer', 'android-developer', 'ios-developer', 'm365-developer', 'power-automate-specialist', 'business-analyst', 'qa-tester', 'git-manager', 'ui-designer']) assert.equal(tier[n], 'standard', n);
  for (const n of ['tech-writer', 'graphify-knowledge-manager', 'graphify-setup']) assert.equal(tier[n], 'light', n);
  // the shipped model of each agent equals the default model of its tier (default behaviour is unchanged)
  const dflt = { top: 'opus', senior: 'opus', standard: 'sonnet', light: 'haiku' };
  for (const f of files) { const m = frontmatterModel(readFileSync(join(REPO, 'agents', f + '.md'), 'utf8')); assert.equal(m === '{{ADVISOR_MODEL}}' ? 'opus' : m, dflt[tier[f]], f); }
});

test('resolveTiers: defaults, first available, nearest LOWER tier, never an upgrade unless allowed', () => {
  const prefs = anthropicPrefs('opus'); const pool = [...ALIASES];
  const all = (o) => ({ haiku: 'available', sonnet: 'available', opus: 'available', fable: 'available', ...o });
  assert.deepEqual(resolveTiers({ prefs, pool, availability: all() }).tierModels, { top: 'opus', senior: 'opus', standard: 'sonnet', light: 'haiku' });
  assert.deepEqual(resolveTiers({ prefs, pool, availability: all({ opus: 'unavailable' }) }).tierModels, { top: 'sonnet', senior: 'sonnet', standard: 'sonnet', light: 'haiku' });
  assert.deepEqual(resolveTiers({ prefs, pool, availability: all({ opus: 'unavailable', sonnet: 'unavailable' }) }).tierModels, { top: 'haiku', senior: 'haiku', standard: 'haiku', light: 'haiku' });
  assert.equal(resolveTiers({ prefs, pool, availability: all({ opus: 'unknown' }) }).tierModels.top, 'opus', 'unknown counts as usable');
  // only fable (the more expensive model) is available
  const onlyFable = all({ haiku: 'unavailable', sonnet: 'unavailable', opus: 'unavailable' });
  const a = resolveTiers({ prefs, pool, availability: onlyFable }); assert.deepEqual(a.tierModels, {}); assert.deepEqual(a.blocked, { top: 'fable', senior: 'fable', standard: 'fable', light: 'fable' });
  const b = resolveTiers({ prefs, pool, availability: onlyFable, upgrade: true }); assert.equal(b.tierModels.light, 'fable'); assert.deepEqual(Object.keys(b.upgraded).sort(), [...TIERS].sort());
  // a light-only gap: only the tiers that have nothing at or below them are blocked
  const c = resolveTiers({ prefs, pool, availability: all({ haiku: 'unavailable' }) }); assert.deepEqual(c.blocked, { light: 'sonnet' }); assert.equal(c.tierModels.standard, 'sonnet');
});

test('heuristics: name -> class and rank (SUGGESTION), non-chat models are excluded, bigger / newer wins inside a class', () => {
  const cls = (id) => classifyModelId(id).cls;
  for (const [id, want] of [['claude-3-opus', 'high'], ['gemini-2.5-pro', 'high'], ['deepseek-r1', 'high'], ['deepseek-reasoner', 'high'], ['llama-3.1-405b-instruct', 'high'], ['mistral-large-latest', 'high'], ['grok-ultra', 'high'],
    ['claude-3-5-sonnet', 'mid'], ['llama-3.3-70b-versatile', 'mid'], ['command-r-plus', 'mid'], ['qwen-medium', 'mid'],
    ['claude-3-haiku', 'low'], ['gemini-2.5-flash', 'low'], ['gpt-4o-mini', 'low'], ['mistral-small', 'low'], ['phi-3-lite', 'low'], ['gpt-5-nano', 'low'], ['llama-3.1-8b-instant', 'low'],
    ['some-unknown-model', null], ['gemini', null], ['text-embedding-3-large', null], ['whisper-large-v3', null], ['tts-1', null], ['dall-e-3', null], ['omni-moderation-latest', null], ['rerank-english-v3', null], ['flux-image-pro', null]])
    assert.equal(cls(id), want, id);
  assert.ok(classifyModelId('gemini-2.5-pro').score > classifyModelId('gemini-1.5-pro').score, 'newer version first');
  assert.ok(classifyModelId('llama-3.3-70b-versatile').score > classifyModelId('llama-3.1-8b-instant').score);
  assert.ok(classifyModelId('claude-opus-4').score > classifyModelId('some-pro-model').score, 'capability word first');
  const ranked = rankTiers(GW_MODELS);
  // gpt-4o is not recognised by name -> mid class, behind the recognised mid models (Extension 4, plan 4.1)
  assert.deepEqual(ranked, { top: ['deepseek-r1', 'llama-3.3-70b-versatile', 'gpt-4o'], senior: ['deepseek-r1', 'llama-3.3-70b-versatile', 'gpt-4o'], standard: ['llama-3.3-70b-versatile', 'gpt-4o'], light: ['gpt-4o-mini'] });
  assert.deepEqual(suggestTiers(GW_MODELS), { top: 'deepseek-r1', senior: 'deepseek-r1', standard: 'llama-3.3-70b-versatile', light: 'gpt-4o-mini' });
  assert.deepEqual(suggestTiers(['foo', 'bar']), { top: 'bar', senior: 'bar', standard: 'bar', light: null }, 'unrecognised ids are mid class (alphabetical); nothing is light');
  assert.deepEqual(suggestTiers(['text-embedding-3-small', 'whisper-1', 'tts-1']), { top: null, senior: null, standard: null, light: null }, 'non-chat ids are still excluded');
  assert.deepEqual(rankTiers(['a-pro', 'b-ultra', 'c-large']).senior.slice(0, 3), ['a-pro', 'c-large', 'b-ultra'].sort((x, y) => classifyModelId(y).score - classifyModelId(x).score).slice(1).concat(['b-ultra']).slice(0, 3), 'senior prefers the 2nd best high model first');
});

test('renderAgentModel changes only the frontmatter model line (a model id, also a gateway id)', () => {
  const t = '---\nname: x\nmodel: opus\ntools: Read\n---\nBody says model: opus here.\n';
  assert.equal(renderAgentModel(t, 'sonnet'), '---\nname: x\nmodel: sonnet\ntools: Read\n---\nBody says model: opus here.\n');
  assert.equal(renderAgentModel(t, 'deepseek/deepseek-r1:free'), '---\nname: x\nmodel: deepseek/deepseek-r1:free\ntools: Read\n---\nBody says model: opus here.\n');
  assert.equal(renderAgentModel(t, undefined), t); assert.equal(renderAgentModel(t, 'bad id; rm'), t); assert.equal(isModelId('a b'), false);
});

test('legacy modelMap helpers still migrate: effectiveTierModels maps the default tier models through the old map', () => {
  assert.deepEqual(effectiveTierModels({ modelMap: { opus: 'sonnet', fable: 'sonnet' } }), { top: 'sonnet', senior: 'sonnet', standard: 'sonnet', light: 'haiku' });
  assert.deepEqual(effectiveTierModels({ modelMap: {} }), {}); assert.deepEqual(effectiveTierModels({}), {});
  assert.deepEqual(effectiveTierModels({ tierModels: { top: 'x', bogus: 'y', light: 'bad id' }, modelMap: { opus: 'haiku' } }), { top: 'x' });
  assert.equal(applyMap('fable', { fable: 'opus', opus: 'sonnet' }), 'sonnet'); assert.throws(() => cleanMap({ sonnet: 'opus' }), /cheaper/);
});

test('probe command (Windows): no shell with args - %ComSpec% /d /s /c with ONE quoted command line; .exe runs directly; unsafe input refused', () => {
  const env = { ComSpec: 'C:\\Windows\\System32\\cmd.exe', PATH: 'C:\\x;C:\\Users\\me\\AppData\\Roaming\\npm' };
  const exists = (f) => f === 'C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd';
  const w = probeInvocation('deepseek/r1:free', { platform: 'win32', env, exists });
  assert.equal(w.file, 'C:\\Windows\\System32\\cmd.exe'); assert.deepEqual(w.args.slice(0, 3), ['/d', '/s', '/c']); assert.equal(w.args.length, 4);
  assert.equal(w.args[3], '"' + '"C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd" -p "Reply OK" --model "deepseek/r1:free" --tools ""' + '"'); assert.equal(w.options.windowsVerbatimArguments, true);
  assert.equal(Object.hasOwn(w.options, 'shell'), false);
  const exe = probeInvocation('opus', { platform: 'win32', env, exists: (f) => f === 'C:\\x\\claude.exe' }); assert.deepEqual([exe.file, exe.args], ['C:\\x\\claude.exe', ['-p', 'Reply OK', '--model', 'opus', '--tools', '']]);
  assert.equal(probeInvocation('opus; calc', { platform: 'win32', env, exists }), null); assert.equal(probeInvocation('a"b', { platform: 'win32', env, exists }), null);
  assert.equal(probeInvocation('opus', { platform: 'win32', env, exists: () => false, bin: 'C:\\we ird&x\\claude.cmd' }), null, 'cmd metacharacter in the path');
  assert.equal(probeInvocation('opus', { platform: 'win32', env, exists: () => false, bin: 'C:\\50%off\\claude.cmd' }), null, '% in the path');
  const p = probeInvocation('opus', { platform: 'linux', env }); assert.deepEqual([p.file, p.args], ['claude', ['-p', 'Reply OK', '--model', 'opus', '--tools', '']]);
});

test('probeModel emits no Node warning (DEP0190 gone) and works through the fake claude', () => {
  const home = tempHome(); const env = withFakeClaude(home, ['opus']);
  const script = join(home, 'probe-warn.mjs');
  writeFileSync(script, `import { probeModel } from ${JSON.stringify(pathToFileURL(join(REPO, 'ai-house', 'lib', 'models.mjs')).href)};
process.on('warning', (w) => console.log('WARNING ' + w.name + ' ' + (w.code || '')));
console.log('A=' + probeModel('sonnet', { timeoutMs: 20000 })); console.log('B=' + probeModel('opus', { timeoutMs: 20000 }));
setTimeout(() => {}, 150);\n`);
  const r = run(script, [], { home, env }); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /A=available/); assert.match(r.out, /B=unavailable/); assert.doesNotMatch(r.out, /WARNING/); assert.doesNotMatch(r.err, /DEP0190|DeprecationWarning/);
});

test('model ids must start alphanumeric (no option-looking values) and stay within the allowed characters', () => {
  for (const ok of ['opus', 'gpt-4o-mini', 'deepseek/deepseek-r1:free', 'a', 'llama3.1:8b', 'org/model@v1', 'claude-opus-4-8']) assert.equal(isModelId(ok), true, ok);
  for (const bad of ['--dangerously-skip-permissions', '-', '-x', '@x', '/x', '.hidden', ':x', '', 'a b', 'a;b', 'a'.repeat(121), 'a\nb', '$(x)']) assert.equal(isModelId(bad), false, JSON.stringify(bad));
  assert.equal(isModelId('a'.repeat(120)), true);
  assert.equal(probeInvocation('--dangerously-skip-permissions', { platform: 'linux' }), null);
  assert.deepEqual(parseModelList({ data: [{ id: '--bad' }, { id: '@x' }, { id: 'good-1' }] }).map((m) => m.id), ['good-1']);
});

test('gateway: a response above 2 MB is refused (content-length and chunked), a normal one still works', async () => {
  const home = tempHome();
  for (const mode of ['length', 'chunked']) {
    const gw = await startGateway('openai', [], home, { FAKE_BIG: mode });
    const r = await fetchGatewayModels(gatewayConfig({ env: { ANTHROPIC_BASE_URL: gw.url, ANTHROPIC_API_KEY: TOKEN }, settingsFile: join(home, 'none.json') }), { timeoutMs: 8000 });
    assert.deepEqual(r, { ok: false, error: 'response too large' }, mode); gw.stop();
  }
  // injected fetch without a streaming body: text() is length-checked too
  const fake = async () => ({ status: 200, headers: new Map(), text: async () => 'x'.repeat(2 * 1024 * 1024 + 1) });
  assert.deepEqual(await fetchGatewayModels({ baseUrl: 'http://127.0.0.1:1' }, { fetchImpl: fake }), { ok: false, error: 'response too large' });
});

test('gateway credentials: URL and credentials come from the SAME source; a token alone is sent as Authorization: Bearer (no x-api-key)', async () => {
  const home = tempHome(); const settings = join(home, 'settings.json');
  writeFileSync(settings, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'settings-' + TOKEN, ANTHROPIC_API_KEY: 'settings-key' } }));
  // the environment sets another URL: the settings credentials must NOT go with it
  const g = gatewayConfig({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8' }, settingsFile: settings }); assert.equal(g.baseUrl, 'http://127.0.0.1:8'); assert.equal(g.authToken, null); assert.equal(g.apiKey, null);
  const s = gatewayConfig({ env: {}, settingsFile: settings }); assert.equal(s.baseUrl, 'http://127.0.0.1:9'); assert.equal(s.authToken, 'settings-' + TOKEN);
  const gw = await startGateway('anthropic', GW_MODELS, home);
  const both = gatewayConfig({ env: { ANTHROPIC_BASE_URL: gw.url, ANTHROPIC_AUTH_TOKEN: TOKEN, ANTHROPIC_API_KEY: 'other-key' }, settingsFile: join(home, 'none.json') });
  const r = await fetchGatewayModels(both); assert.equal(r.ok, true);
  assert.deepEqual(gw.requests(), [{ method: 'GET', url: '/v1/models', auth: 'ok', viaKey: false, viaBearer: true }]);
  gw.stop();
});

test('chooseModels warns (origin only) about plain http to a non-loopback gateway, not for localhost', async () => {
  const logs = []; const base = { useGateway: true, detect: true, settingsFile: '/nonexistent.json', listFn: async () => ({ ok: true, models: [{ id: 'big-pro-model' }] }), probeFn: () => 'available', log: (s) => logs.push(s) };
  await chooseModels({ ...base, env: { ANTHROPIC_BASE_URL: 'http://gw.example.com:8080/secret/path?k=' + TOKEN, ANTHROPIC_API_KEY: TOKEN } });
  assert.ok(logs.some((l) => /plain http on a non-loopback host/.test(l) && l.includes('http://gw.example.com:8080')), logs.join('\n')); assert.ok(!logs.join('\n').includes(TOKEN) && !logs.join('\n').includes('secret/path'));
  logs.length = 0; await chooseModels({ ...base, env: { ANTHROPIC_BASE_URL: 'http://localhost:3001' } }); await chooseModels({ ...base, env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:3001' } }); await chooseModels({ ...base, env: { ANTHROPIC_BASE_URL: 'https://gw.example.com' } });
  assert.ok(!logs.some((l) => /plain http/.test(l)), logs.join('\n'));
});

test('gateway config: env or settings.json env; credentials, query and fragment never survive; api.anthropic.com is not a gateway', () => {
  assert.equal(sanitizeBaseUrl(`http://user:${TOKEN}@127.0.0.1:3001/api/?key=${TOKEN}#x`), 'http://127.0.0.1:3001/api'); assert.equal(sanitizeBaseUrl('ftp://x'), null); assert.equal(sanitizeBaseUrl('nope'), null);
  const home = tempHome(); const settings = join(home, 'settings.json'); writeFileSync(settings, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://localhost:3001', ANTHROPIC_AUTH_TOKEN: TOKEN } }));
  const g = gatewayConfig({ env: {}, settingsFile: settings }); assert.equal(g.baseUrl, 'http://localhost:3001'); assert.equal(g.origin, 'http://localhost:3001'); assert.equal(g.authToken, TOKEN);
  assert.ok(!JSON.stringify(g).includes(TOKEN), 'credentials are not enumerable / serializable');
  assert.equal(gatewayConfig({ env: { ANTHROPIC_BASE_URL: 'http://other:1' }, settingsFile: settings }).baseUrl, 'http://other:1', 'process env wins');
  assert.equal(gatewayConfig({ env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, settingsFile: settings }), null); assert.equal(gatewayConfig({ env: {}, settingsFile: join(home, 'none.json') }), null);
  assert.deepEqual(parseModelList({ data: [{ id: 'a', display_name: 'A' }, { id: 'a' }, { id: 'bad id' }, { id: 'b/c:1' }] }).map((m) => m.id), ['a', 'b/c:1']);
});

for (const format of ['anthropic', 'openai']) {
  test(`gateway discovery (${format} format): models listed, credential sent but never echoed; errors carry no secret`, async () => {
    const home = tempHome(); const gw = await startGateway(format, GW_MODELS, home);
    const cfg = gatewayConfig({ env: { ANTHROPIC_BASE_URL: gw.url + '/?leak=' + TOKEN, ANTHROPIC_API_KEY: TOKEN }, settingsFile: join(home, 'none.json') });
    const r = await fetchGatewayModels(cfg, { timeoutMs: 5000 });
    assert.equal(r.ok, true); assert.deepEqual(r.models.map((m) => m.id), GW_MODELS); if (format === 'anthropic') assert.equal(r.models[0].name, 'GPT-4O-MINI');
    assert.deepEqual(gw.requests(), [{ method: 'GET', url: '/v1/models', auth: 'ok', viaKey: true, viaBearer: true }]);
    assert.ok(!JSON.stringify(r).includes(TOKEN));
    const bad = await fetchGatewayModels(gatewayConfig({ env: { ANTHROPIC_BASE_URL: gw.url, ANTHROPIC_AUTH_TOKEN: 'wrong-' + TOKEN }, settingsFile: join(home, 'none.json') }));
    assert.deepEqual(bad, { ok: false, error: 'HTTP 401' }); assert.ok(!JSON.stringify(bad).includes(TOKEN));
    const down = await fetchGatewayModels({ baseUrl: 'http://127.0.0.1:1', apiKey: TOKEN }, { timeoutMs: 3000 }); assert.equal(down.ok, false); assert.ok(!JSON.stringify(down).includes(TOKEN) && !JSON.stringify(down).includes('127.0.0.1'));
    gw.stop();
  });
}

test('chooseModels (injected probes): auto-assigns per tier, probes the top 2 per tier and takes the first that answers; excluded models are never probed', async () => {
  const probed = [];
  const answer = { 'deepseek-r1': 'unavailable' }; // the best "high" model does not answer -> the next candidate of the tier is used
  const r = await chooseModels({ useGateway: true, detect: true, env: { ANTHROPIC_BASE_URL: 'http://gw.local:1' }, settingsFile: '/nonexistent.json', listFn: async () => ({ ok: true, models: GW_MODELS.map((id) => ({ id })) }), probeFn: (id) => { probed.push(id); return answer[id] || 'available'; }, log: () => {} });
  assert.equal(r.modelSource, 'gateway'); assert.equal(r.gateway, 'http://gw.local:1');
  assert.deepEqual(r.tierModels, { top: 'llama-3.3-70b-versatile', senior: 'llama-3.3-70b-versatile', standard: 'llama-3.3-70b-versatile', light: 'gpt-4o-mini' });
  assert.deepEqual([...probed].sort(), ['deepseek-r1', 'gpt-4o', 'gpt-4o-mini', 'llama-3.3-70b-versatile']); assert.ok(!probed.some((p) => /embedding|whisper/.test(p)));
  assert.deepEqual(r.alternatives.top, []);
  // gateway without detection consent in non-interactive mode and without the flag: nothing happens
  assert.equal(await chooseModels({ detect: 'ask', interactive: false, env: { ANTHROPIC_BASE_URL: 'http://gw.local:1' }, settingsFile: '/nonexistent.json', listFn: async () => { throw new Error('must not be called'); } }), null);
  // interactive: ONE prompt (default Yes when a gateway is configured). A gateway never gets the stronger-model prompt any more: empty tiers are filled from the pool (plan 4.1)
  const asked = []; const answers = ['', 'y'];
  const q = await chooseModels({ detect: 'ask', interactive: true, ask: async (s) => { asked.push(s); return answers.shift(); }, env: { ANTHROPIC_BASE_URL: 'http://gw.local:1' }, settingsFile: '/nonexistent.json',
    listFn: async () => ({ ok: true, models: [{ id: 'big-pro-model' }] }), probeFn: () => 'available', log: () => {} });
  assert.match(asked[0], /Detect available models and assign them to agent roles automatically\? .*\[Y\/n\]/); assert.equal(asked.length, 1, 'no upgrade prompt on a gateway'); assert.deepEqual(Object.keys(q.tierFilled).sort(), ['light', 'standard']);
  assert.deepEqual(q.tierModels, { top: 'big-pro-model', senior: 'big-pro-model', standard: 'big-pro-model', light: 'big-pro-model' });
  const noUp = await chooseModels({ useGateway: true, detect: true, env: { ANTHROPIC_BASE_URL: 'http://gw.local:1' }, settingsFile: '/nonexistent.json', listFn: async () => ({ ok: true, models: [{ id: 'big-pro-model' }] }), probeFn: () => 'available', log: () => {} });
  assert.deepEqual(noUp.tierModels, { top: 'big-pro-model', senior: 'big-pro-model', standard: 'big-pro-model', light: 'big-pro-model' }); assert.deepEqual(noUp.blocked, {}, 'nothing is blocked on a gateway'); assert.deepEqual(noUp.tierFilled, { standard: 'big-pro-model', light: 'big-pro-model' });
  // --choose-models: the owner types an id per tier (Enter accepts the suggestion)
  const typed = ['my/own:1', '', '', 'gpt-4o-mini']; const c = await chooseModels({ useGateway: true, choose: true, detect: 'ask', interactive: true, ask: async () => typed.shift() ?? '', env: { ANTHROPIC_BASE_URL: 'http://gw.local:1' }, settingsFile: '/nonexistent.json', listFn: async () => ({ ok: true, models: GW_MODELS.map((id) => ({ id })) }), log: () => {} });
  assert.deepEqual(c.tierModels, { top: 'my/own:1', senior: 'deepseek-r1', standard: 'llama-3.3-70b-versatile', light: 'gpt-4o-mini' });
});

test('install --yes --detect-models with a gateway: automatic role -> model table, verified with probes, token never written anywhere, plain --yes never contacts the gateway', async () => {
  const home = tempHome(); const c = seedClaude(home); const gw = await startGateway('openai', GW_MODELS, home);
  const env = { ...withFakeClaude(home, ['deepseek-r1']), ANTHROPIC_BASE_URL: gw.url, ANTHROPIC_API_KEY: TOKEN };
  const plain = run(INSTALL, ['--yes'], { home, env }); assert.equal(plain.code, 0, plain.err); assert.equal(gw.requests().length, 0, 'no discovery without consent'); assert.equal(cfgOf(c).tierModels, undefined);
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /top\s+llama-3\.3-70b-versatile\s+available\s+cto-advisor/); assert.match(r.out, /light\s+gpt-4o-mini\s+available\s+.*tech-writer/); assert.match(r.out, /aih models set <tier>=<model-id>/); assert.match(r.out, /SUGGESTION/);
  assert.equal(gw.requests().length, 1); assert.equal(gw.requests()[0].auth, 'ok');
  const cfg = cfgOf(c); assert.equal(cfg.modelSource, 'gateway'); assert.equal(cfg.gateway, gw.url); assert.deepEqual(cfg.tierModels, { top: 'llama-3.3-70b-versatile', senior: 'llama-3.3-70b-versatile', standard: 'llama-3.3-70b-versatile', light: 'gpt-4o-mini' });
  assert.equal(cfg.availableModels['deepseek-r1'], 'unavailable'); assert.ok(!cfg.discoveredModels.includes('whisper-1'), JSON.stringify(cfg.discoveredModels)); assert.equal(cfg.modelMap, undefined);
  for (const n of ['cto-advisor', 'solution-architect', 'security-reviewer', 'backend-developer', 'qa-tester']) assert.equal(model(c, n), 'llama-3.3-70b-versatile', n);
  for (const n of ['tech-writer', 'graphify-knowledge-manager']) assert.equal(model(c, n), 'gpt-4o-mini', n);
  // aih models shows tier -> model, availability, source, agents
  const A = (args) => aihRunIn(home, args, env); const s = A(['models']); assert.equal(s.code, 0, s.err); assert.match(s.out, /source: gateway/); assert.match(s.out, /standard\s+llama-3\.3-70b-versatile\s+available\s+.*backend-developer/);
  // set: validated id; not in the discovered list -> refused without --force; with --force accepted; hand-edited agents kept
  assert.notEqual(A(['models', 'set', 'bogus=sonnet']).code, 0); assert.notEqual(A(['models', 'set', 'top=bad id!']).code, 0);
  const refused = A(['models', 'set', 'light=brand-new-model']); assert.notEqual(refused.code, 0); assert.match(refused.err, /not in the discovered model list.*--force/);
  const ok = A(['models', 'set', 'light=brand-new-model', '--force']); assert.equal(ok.code, 0, ok.err); assert.match(ok.out, /tech-writer: gpt-4o-mini -> brand-new-model/); assert.match(ok.out, /new sessions/); assert.equal(model(c, 'tech-writer'), 'brand-new-model');
  assert.equal(A(['models', 'set', 'top=deepseek-r1']).code, 0, 'a discovered id needs no --force'); assert.equal(model(c, 'cto-advisor'), 'deepseek-r1');
  const det = A(['models', 'detect', '--gateway']); assert.equal(det.code, 0, det.err + det.out); assert.equal(model(c, 'tech-writer'), 'gpt-4o-mini');
  assert.match(readFileSync(join(c, 'ai-house', 'audit.jsonl'), 'utf8'), /config\.tierModels/);
  const reset = A(['models', 'reset']); assert.equal(reset.code, 0, reset.err); assert.equal(model(c, 'cto-advisor'), 'llama-3.3-70b-versatile', 'a gateway advisor defaults to the top tier model, which is what the agent file shipped with'); assert.equal(model(c, 'tech-writer'), 'haiku'); assert.equal(cfgOf(c).tierModels, undefined);
  noTokenAnywhere(home); assert.ok(!r.out.includes(TOKEN) && !r.err.includes(TOKEN) && !det.out.includes(TOKEN));
  const u = run(UNINSTALL, [], { home, env }); assert.equal(u.code, 0, u.err); noTokenAnywhere(home);
  gw.stop();
});

test('install --models-from-gateway (Anthropic-format gateway, token via settings.json env): suggestions without probes; the token stays out of every file', { skip: IS_WIN && 'POSIX marker script' }, async () => {
  const home = tempHome(); const c = seedClaude(home); const gw = await startGateway('anthropic', GW_MODELS, home); const marker = join(home, 'probed');
  const s = J(join(c, 'settings.json')); s.env = { ANTHROPIC_BASE_URL: gw.url, ANTHROPIC_AUTH_TOKEN: TOKEN }; writeFileSync(join(c, 'settings.json'), JSON.stringify(s));
  const env = withFakeClaude(home, [], `touch "${marker}"`);
  const r = run(INSTALL, ['--yes', '--models-from-gateway'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  assert.ok(!existsSync(marker), 'no probe without --detect-models'); assert.deepEqual(gw.requests().map((x) => x.auth), ['ok']); assert.equal(gw.requests()[0].viaKey, false); assert.equal(gw.requests()[0].viaBearer, true);
  assert.equal(cfgOf(c).tierModels.top, 'deepseek-r1'); assert.equal(model(c, 'security-reviewer'), 'deepseek-r1'); assert.equal(model(c, 'tech-writer'), 'gpt-4o-mini');
  // the token lives in the user's own settings.json - the only file that may contain it; everything AI House wrote must not
  for (const [f, b64] of Object.entries(snapshot(home))) if (f !== '.claude/settings.json' && !f.startsWith('.claude/backups/')) assert.ok(!Buffer.from(b64, 'base64').toString('utf8').includes(TOKEN), f);
  gw.stop();
});

test('install --detect-models without a gateway, only fable available: asks/needs --allow-upgrade, never upgrades silently', () => {
  const home = tempHome(); const c = seedClaude(home);
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env: withFakeClaude(home, ['haiku', 'sonnet', 'opus']) }); assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /Only stronger\/more expensive models/); assert.match(r.out, /fable/); assert.match(r.out, /--allow-upgrade/);
  assert.deepEqual(cfgOf(c).tierModels, {}); for (const n of ['security-reviewer', 'cto-advisor']) assert.equal(model(c, n), 'opus', 'kept the shipped model'); assert.equal(model(c, 'backend-developer'), 'sonnet');
  const up = run(INSTALL, ['--yes', '--detect-models', '--allow-upgrade'], { home, env: withFakeClaude(home, ['haiku', 'sonnet', 'opus']) }); assert.equal(up.code, 0, up.err + up.out);
  assert.deepEqual(cfgOf(c).tierModels, { top: 'fable', senior: 'fable', standard: 'fable', light: 'fable' }); assert.equal(model(c, 'tech-writer'), 'fable'); assert.equal(model(c, 'cto-advisor'), 'fable');
});

test('install --detect-models with a fake claude (opus missing): agents rendered from their tier, table, nothing real is called; uninstall is byte-exact', () => {
  const home = tempHome(); const c = seedClaude(home); const original = snapshot(c);
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env: withFakeClaude(home, ['opus', 'fable']) }); assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /Model availability on your plan/); assert.match(r.out, /senior\s+sonnet\s+available\s+.*solution-architect/); assert.match(r.out, /light\s+haiku\s+available/);
  const cfg = cfgOf(c); assert.equal(cfg.modelSource, 'anthropic'); assert.deepEqual(cfg.tierModels, { top: 'sonnet', senior: 'sonnet', standard: 'sonnet', light: 'haiku' });
  assert.deepEqual(cfg.availableModels, { haiku: 'available', sonnet: 'available', opus: 'unavailable', fable: 'unavailable' });
  for (const n of ['solution-architect', 'security-reviewer', 'cto-advisor']) assert.equal(model(c, n), 'sonnet', n);
  assert.equal(model(c, 'graphify-knowledge-manager'), 'haiku'); assert.equal(model(c, 'backend-developer'), 'sonnet');
  assert.equal(J(join(c, 'ai-house', 'models-base.json'))['solution-architect'], 'opus'); assert.equal(J(join(c, 'ai-house', 'agent-tiers.json'))['code-reviewer'], 'senior');
  const r2 = run(INSTALL, ['--yes'], { home, env: withFakeClaude(home, ['opus', 'fable']) }); assert.equal(r2.code, 0, r2.err); assert.equal(model(c, 'security-reviewer'), 'sonnet'); assert.match(r2.out, /kept your tier models/);
  const u = run(UNINSTALL, [], { home, env: withFakeClaude(home, []) }); assert.equal(u.code, 0, u.err);
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('backups/')));
  assert.deepEqual(strip(snapshot(c)), original, 'uninstall is byte-exact (config patch and agents were tracked)');
});

test('install without --detect-models (non-interactive) never calls claude for models and keeps the shipped models', { skip: IS_WIN && 'fake claude uses a POSIX shell snippet' }, () => {
  const home = tempHome(); const c = seedClaude(home); const marker = join(home, 'called');
  const r = run(INSTALL, ['--yes'], { home, env: withFakeClaude(home, ['opus'], `touch "${marker}"`) }); assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(marker), 'no probe request'); assert.equal(model(c, 'security-reviewer'), 'opus'); assert.equal(cfgOf(c).tierModels, undefined);
});

test('probe failures other than model_not_found are "unknown" and keep the model', { skip: IS_WIN && 'fake claude uses a POSIX shell snippet' }, () => {
  const home = tempHome(); const c = seedClaude(home);
  const env = withFakeClaude(home, [], 'if [ "$model" = "opus" ]; then echo "network error" >&2; exit 1; fi');
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  assert.equal(cfgOf(c).availableModels.opus, 'unknown'); assert.equal(model(c, 'security-reviewer'), 'opus');
});

test('migration: a v0.3 install with modelMap keeps working (agents rendered through it), and the first aih models write converts it to tierModels', () => {
  const home = tempHome(); const c = seedClaude(home); const env = withFakeClaude(home, []);
  assert.equal(run(INSTALL, ['--yes'], { home, env }).code, 0);
  const cf = join(c, 'ai-house', 'config.json'); const cfg = cfgOf(c); cfg.modelMap = { opus: 'sonnet', fable: 'sonnet' }; writeFileSync(cf, JSON.stringify(cfg, null, 2) + '\n');
  const r = run(INSTALL, ['--yes'], { home, env }); assert.equal(r.code, 0, r.err); assert.match(r.out, /kept your tier models/);
  for (const n of ['solution-architect', 'security-reviewer', 'cto-advisor']) assert.equal(model(c, n), 'sonnet', n); assert.equal(model(c, 'tech-writer'), 'haiku');
  const show = aihRunIn(home, ['models'], env); assert.match(show.out, /senior\s+sonnet/); assert.match(show.out, /v0\.3 modelMap/);
  const s = aihRunIn(home, ['models', 'set', 'light=sonnet'], env); assert.equal(s.code, 0, s.err); assert.equal(model(c, 'tech-writer'), 'sonnet');
  const after = cfgOf(c); assert.equal(after.modelMap, undefined); assert.deepEqual(after.tierModels, { top: 'sonnet', senior: 'sonnet', standard: 'sonnet', light: 'sonnet' });
  assert.equal(aihRunIn(home, ['models', 'reset'], env).code, 0); assert.equal(model(c, 'cto-advisor'), 'opus');
});

test('aih models: hand-edited agents are kept; unknown id needs --force; audited; applies to new sessions; custom agents can declare a tier', () => {
  const home = tempHome(); const c = seedClaude(home); const env = withFakeClaude(home, []);
  assert.equal(run(INSTALL, ['--yes'], { home, env }).code, 0);
  const A = (args) => aihRunIn(home, args, env);
  assert.match(A(['models']).out, /availability not checked yet/);
  const sec = join(c, 'agents', 'security-reviewer.md'); writeFileSync(sec, readFileSync(sec, 'utf8').replace(/^model: opus$/m, 'model: haiku'));
  const s = A(['models', 'set', 'senior=sonnet']); assert.equal(s.code, 0, s.err); assert.match(s.out, /solution-architect: opus -> sonnet/); assert.match(s.out, /security-reviewer: kept haiku \(changed by hand\)/); assert.match(s.out, /new sessions/);
  assert.equal(model(c, 'solution-architect'), 'sonnet'); assert.equal(model(c, 'security-reviewer'), 'haiku'); assert.equal(model(c, 'cto-advisor'), 'opus');
  assert.deepEqual(cfgOf(c).tierModels, { senior: 'sonnet' });
  assert.match(readFileSync(join(c, 'ai-house', 'audit.jsonl'), 'utf8'), /"config\.tierModels"/);
  // custom agent with a tier
  writeFileSync(join(c, 'agents', 'my-helper.md'), '---\nname: my-helper\ndescription: x\nmodel: sonnet\n---\nHi\n');
  const reg = A(['agent', 'register', 'my-helper', '--dept', 'engineering', '--tier', 'light']); assert.equal(reg.code, 0, reg.err); assert.notEqual(A(['agent', 'register', 'my-helper', '--dept', 'engineering', '--tier', 'huge']).code, 0);
  assert.match(A(['models']).out, /Custom agents.*my-helper=light/);
  // dashboard data: tier of shipped and custom agents
  const script = join(home, 'tiers.mjs'); writeFileSync(script, `import { agentConfigs } from ${JSON.stringify(pathToFileURL(join(c, 'ai-house', 'lib', 'analytics.mjs')).href)};\nconsole.log(JSON.stringify(Object.fromEntries(agentConfigs().agents.map((a) => [a.id, a.tier + ':' + a.model]))));`);
  const t = run(script, [], { home, env: { AI_HOUSE_ROOT: join(c, 'ai-house') } }); assert.equal(t.code, 0, t.err); const tiers = JSON.parse(t.out);
  assert.equal(tiers['solution-architect'], 'senior:sonnet'); assert.equal(tiers['my-helper'], 'light:sonnet'); assert.equal(tiers['cto-advisor'], 'top:opus');
  const rs = A(['models', 'reset']); assert.equal(rs.code, 0, rs.err); assert.equal(model(c, 'solution-architect'), 'opus'); assert.equal(model(c, 'security-reviewer'), 'haiku');
  const u = run(UNINSTALL, [], { home, env }); assert.equal(u.code, 0, u.err); assert.doesNotMatch(u.out, /kept: agents\/(solution-architect|cto-advisor)/);
});

test('CEO block: retry once with the next model of the SAME tier, then a lower tier; never more expensive without consent', () => {
  const b = readFileSync(join(REPO, 'claude-md', 'block.md'), 'utf8');
  assert.match(b, /model_not_found[\s\S]*retry ONCE[\s\S]*SAME tier[\s\S]*LOWER tier[\s\S]*never use a more expensive model without the owner's consent/);
  assert.match(b, /aih models set <tier>=<model-id>/);
});
