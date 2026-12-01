// Model availability: classification, map (never upwards), agent rendering, install --detect-models with a FAKE claude binary
// (no real API calls), aih models set/reset/detect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, tempHome, run, seedClaude, snapshot } from './helpers.mjs';
import { classifyProbe, buildMap, cleanMap, applyMap, renderAgentModel, frontmatterModel } from '../ai-house/lib/models.mjs';

const INSTALL = join(REPO, 'scripts', 'install.mjs'); const UNINSTALL = join(REPO, 'scripts', 'uninstall.mjs');
const J = (f) => JSON.parse(readFileSync(f, 'utf8'));
const model = (c, name) => frontmatterModel(readFileSync(join(c, 'agents', name + '.md'), 'utf8'));

// fake `claude`: --version works; --model <alias> fails with model_not_found for the aliases listed in FAKE_MISSING
function fakeClaude(dir, missing, extra = '') {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'claude');
  writeFileSync(f, `#!/bin/sh
case "$1" in --version) echo "2.1.400 (Claude Code)"; exit 0 ;; esac
model=""; while [ $# -gt 0 ]; do [ "$1" = "--model" ] && model="$2"; shift; done
${extra}
for m in ${missing.join(' ')}; do
  if [ "$m" = "$model" ]; then echo "API Error: 404 model_not_found: There's an issue with the selected model ($model)" >&2; exit 1; fi
done
echo OK
`);
  chmodSync(f, 0o755); return dir;
}
const withFake = (home, missing, extra) => ({ PATH: fakeClaude(join(home, 'fakebin'), missing, extra) + ':' + process.env.PATH, AIH_SKIP_LAUNCHCTL: '1' });

test('classifyProbe: model_not_found / unrecognized_model / no access = unavailable; other failures = unknown (kept); success = available', () => {
  assert.equal(classifyProbe({ status: 0, stdout: 'OK' }), 'available');
  assert.equal(classifyProbe({ status: 1, stderr: 'API Error 404 model_not_found' }), 'unavailable');
  assert.equal(classifyProbe({ status: 1, stderr: '[claude-code:unrecognized_model] x' }), 'unavailable');
  assert.equal(classifyProbe({ status: 1, stderr: 'Your account may not have access to model opus' }), 'unavailable');
  assert.equal(classifyProbe({ status: 1, stderr: 'ECONNREFUSED network down' }), 'unknown');
  assert.equal(classifyProbe({ status: null, error: new Error('ETIMEDOUT') }), 'unknown');
});

test('buildMap: falls down the chain fable->opus->sonnet->haiku, never upwards, unknown counts as usable', () => {
  assert.deepEqual(buildMap({ haiku: 'available', sonnet: 'available', opus: 'unavailable', fable: 'unavailable' }), { opus: 'sonnet', fable: 'sonnet' });
  assert.deepEqual(buildMap({ haiku: 'available', sonnet: 'available', opus: 'available', fable: 'unavailable' }), { fable: 'opus' });
  assert.deepEqual(buildMap({ haiku: 'available', sonnet: 'unavailable', opus: 'unavailable', fable: 'unavailable' }), { sonnet: 'haiku', opus: 'haiku', fable: 'haiku' });
  assert.deepEqual(buildMap({ haiku: 'unavailable', sonnet: 'unknown', opus: 'unavailable' }), { opus: 'sonnet' });
  assert.deepEqual(buildMap({ haiku: 'available', sonnet: 'available', opus: 'available', fable: 'available' }), {});
  assert.throws(() => cleanMap({ sonnet: 'opus' }), /cheaper/); assert.throws(() => cleanMap({ opus: 'gpt' }), /use haiku/); assert.throws(() => cleanMap({ opus: 'opus' }), /cheaper/);
  assert.equal(applyMap('fable', { fable: 'opus', opus: 'sonnet' }), 'sonnet'); assert.equal(applyMap('inherit', { opus: 'sonnet' }), 'inherit');
});

test('renderAgentModel changes only the frontmatter model line', () => {
  const t = '---\nname: x\nmodel: opus\ntools: Read\n---\nBody says model: opus here.\n';
  assert.equal(renderAgentModel(t, { opus: 'sonnet' }), '---\nname: x\nmodel: sonnet\ntools: Read\n---\nBody says model: opus here.\n');
  assert.equal(renderAgentModel(t, { fable: 'opus' }), t);
});

test('install --detect-models with a fake claude (opus missing): agents are rendered through the map, config + summary table, nothing real is called', () => {
  const home = tempHome(); const c = seedClaude(home); const original = snapshot(c);
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env: withFake(home, ['opus', 'fable']) }); assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /Model availability on your plan/); assert.match(r.out, /opus\s+unavailable\s+agents that ask for opus use sonnet/); assert.match(r.out, /haiku\s+available/);
  const cfg = J(join(c, 'ai-house', 'config.json'));
  assert.deepEqual(cfg.availableModels, { haiku: 'available', sonnet: 'available', opus: 'unavailable', fable: 'unavailable' });
  assert.deepEqual(cfg.modelMap, { opus: 'sonnet', fable: 'sonnet' });
  for (const n of ['solution-architect', 'security-reviewer', 'cto-advisor']) assert.equal(model(c, n), 'sonnet', n);
  assert.equal(model(c, 'graphify-knowledge-manager'), 'haiku'); assert.equal(model(c, 'backend-developer'), 'sonnet');
  assert.equal(J(join(c, 'ai-house', 'models-base.json'))['solution-architect'], 'opus');
  // re-install without the flag keeps the map; idempotent
  const r2 = run(INSTALL, ['--yes'], { home, env: withFake(home, ['opus', 'fable']) }); assert.equal(r2.code, 0, r2.err);
  assert.equal(model(c, 'security-reviewer'), 'sonnet'); assert.match(r2.out, /kept your model map/);
  const u = run(UNINSTALL, [], { home, env: withFake(home, []) }); assert.equal(u.code, 0, u.err);
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('backups/')));
  assert.deepEqual(strip(snapshot(c)), original, 'uninstall is byte-exact (config patch and agents were tracked)');
});

test('install without --detect-models (non-interactive) never calls claude for models and keeps the shipped models', () => {
  const home = tempHome(); const c = seedClaude(home); const marker = join(home, 'called');
  const r = run(INSTALL, ['--yes'], { home, env: withFake(home, ['opus'], `touch "${marker}"`) }); assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(marker), 'no probe request'); assert.equal(model(c, 'security-reviewer'), 'opus');
  assert.equal(J(join(c, 'ai-house', 'config.json')).modelMap, undefined);
});

test('probe failures other than model_not_found are "unknown" and keep the model', () => {
  const home = tempHome(); const c = seedClaude(home);
  const env = withFake(home, [], 'if [ "$model" = "opus" ]; then echo "network error" >&2; exit 1; fi');
  const r = run(INSTALL, ['--yes', '--detect-models'], { home, env }); assert.equal(r.code, 0, r.err + r.out);
  assert.equal(J(join(c, 'ai-house', 'config.json')).availableModels.opus, 'unknown'); assert.equal(model(c, 'security-reviewer'), 'opus');
});

test('aih models: show, set (cheaper only), reset, detect; hand-edited agents are kept; audited; applies to new sessions', () => {
  const home = tempHome(); const c = seedClaude(home);
  const env = { ...withFake(home, []) };
  assert.equal(run(INSTALL, ['--yes'], { home, env }).code, 0);
  const aih = join(c, 'ai-house', 'bin', 'aih');
  const A = (args, e = env) => { const r = spawnSync(aih, args, { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, ...e } }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  assert.match(A(['models']).out, /not detected yet/);
  const bad = A(['models', 'set', 'sonnet=opus']); assert.notEqual(bad.code, 0); assert.match(bad.err, /cheaper/);
  // hand edit one agent, then set
  const sec = join(c, 'agents', 'security-reviewer.md'); writeFileSync(sec, readFileSync(sec, 'utf8').replace(/^model: opus$/m, 'model: haiku'));
  const s = A(['models', 'set', 'opus=sonnet']); assert.equal(s.code, 0, s.err); assert.match(s.out, /solution-architect: opus -> sonnet/); assert.match(s.out, /security-reviewer: kept haiku \(changed by hand\)/); assert.match(s.out, /new sessions/);
  assert.equal(model(c, 'solution-architect'), 'sonnet'); assert.equal(model(c, 'security-reviewer'), 'haiku');
  assert.deepEqual(J(join(c, 'ai-house', 'config.json')).modelMap, { opus: 'sonnet' });
  assert.match(readFileSync(join(c, 'ai-house', 'audit.jsonl'), 'utf8'), /"agent\.model"[\s\S]*"config\.modelMap"|config\.modelMap/);
  assert.match(A(['models']).out, /opus\s+not checked\s+-> agents that ask for opus use sonnet/);
  const rs = A(['models', 'reset']); assert.equal(rs.code, 0, rs.err); assert.equal(model(c, 'solution-architect'), 'opus'); assert.deepEqual(J(join(c, 'ai-house', 'config.json')).modelMap, {});
  const d = A(['models', 'detect'], withFake(home, ['fable'])); assert.equal(d.code, 0, d.err); assert.match(d.out, /fable\s+unavailable/);
  assert.deepEqual(J(join(c, 'ai-house', 'config.json')).modelMap, { fable: 'opus' }); assert.equal(model(c, 'cto-advisor'), 'opus');
  // the manifest follows the re-rendered files, so uninstall still removes them (nothing is "kept because modified")
  const u = run(UNINSTALL, [], { home, env }); assert.equal(u.code, 0, u.err); assert.doesNotMatch(u.out, /kept: agents\/(solution-architect|cto-advisor)/);
});

test('CEO block carries the retry-once rule without silent upgrades', () => {
  const b = readFileSync(join(REPO, 'claude-md', 'block.md'), 'utf8');
  assert.match(b, /model_not_found[\s\S]*retry ONCE[\s\S]*one tier lower[\s\S]*never silently upgrade/);
});
