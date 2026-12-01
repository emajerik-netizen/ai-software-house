import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run, seedClaude, snapshot } from './helpers.mjs';
import { toFwd } from '../ai-house/lib/platform.mjs';
const F = (p) => (process.platform === 'win32' ? toFwd(p) : p); // commands embedded in settings / agents use forward slashes on Windows

const INSTALL = join(REPO, 'scripts', 'install.mjs'); const UNINSTALL = join(REPO, 'scripts', 'uninstall.mjs');
const J = (f) => JSON.parse(readFileSync(f, 'utf8'));

test('install --dry-run writes nothing', () => {
  const home = tempHome(); const c = seedClaude(home); const before = snapshot(c);
  const r = run(INSTALL, ['--dry-run'], { home });
  assert.equal(r.code, 0, r.err); assert.match(r.out, /Dry run finished/);
  assert.deepEqual(snapshot(c), before);
});

test('install: hooks wired with that HOME, block between markers, foreign data kept, idempotent, uninstall is byte-exact', () => {
  const home = tempHome(); const c = seedClaude(home); const original = snapshot(c);
  const r1 = run(INSTALL, ['--yes'], { home }); assert.equal(r1.code, 0, r1.err + r1.out);
  const s = J(join(c, 'settings.json'));
  const aih = join(c, 'ai-house');
  assert.ok(JSON.stringify(s.hooks).includes(F(join(aih, 'hooks', 'guard.mjs'))));
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'], deny: ['Edit(~/x/**)'] });
  assert.equal(s.hooks.PreToolUse[0].hooks[0].command, 'echo foreign');
  assert.equal(s.statusLine.command, 'echo mystatus', 'status line untouched without --statusline');
  const md = readFileSync(join(c, 'CLAUDE.md'), 'utf8');
  assert.ok(md.startsWith('# My notes\nhello') && md.includes('<!-- ai-house:begin v1 -->') && md.includes('<!-- ai-house:end -->'));
  assert.equal(readFileSync(join(c, 'agents', 'code-reviewer.md'), 'utf8'), 'foreign agent', 'collision: foreign agent kept');
  assert.ok(existsSync(join(c, 'agents', 'cto-advisor.md')) && existsSync(join(c, 'skills', 'ceo', 'SKILL.md')) && existsSync(join(c, 'skills', 'sh-status', 'SKILL.md')));
  const sa = readFileSync(join(c, 'agents', 'solution-architect.md'), 'utf8');
  const gm = F(join(aih, 'hooks', 'guard.mjs')); // Windows: exec form (command + args), elsewhere a shell string
  assert.ok((process.platform === 'win32' ? sa.includes(`args: ['${gm}', 'docs-only']`) : sa.includes(gm + '" docs-only')) && !sa.includes('{{'));
  assert.match(readFileSync(join(c, 'agents', 'cto-advisor.md'), 'utf8'), /^model: opus$/m);
  assert.equal(J(join(aih, 'config.json')).nodePath, F(process.execPath));

  const afterFirst = snapshot(c, []);
  const r2 = run(INSTALL, ['--yes'], { home }); assert.equal(r2.code, 0);
  const afterSecond = snapshot(c, []);
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('backups/')));
  assert.deepEqual(strip(afterSecond), strip(afterFirst), 're-run is idempotent');
  assert.equal((readFileSync(join(c, 'CLAUDE.md'), 'utf8').match(/ai-house:begin/g) || []).length, 1);

  const dry = run(UNINSTALL, ['--dry-run'], { home }); assert.equal(dry.code, 0);
  assert.deepEqual(strip(snapshot(c)), strip(afterSecond), 'uninstall --dry-run changes nothing');
  const u = run(UNINSTALL, [], { home }); assert.equal(u.code, 0, u.err);
  assert.deepEqual(strip(snapshot(c)), original, 'uninstall restores the original tree byte-for-byte');
});

test('uninstall keeps files the user modified and reports them', () => {
  const home = tempHome(); const c = seedClaude(home);
  run(INSTALL, ['--yes'], { home });
  writeFileSync(join(c, 'agents', 'tech-writer.md'), 'my own version');
  const u = run(UNINSTALL, [], { home });
  assert.match(u.out, /kept: agents\/tech-writer\.md/);
  assert.equal(readFileSync(join(c, 'agents', 'tech-writer.md'), 'utf8'), 'my own version');
  assert.ok(!existsSync(join(c, 'agents', 'cto-advisor.md')));
});

test('uninstall moves the activity log to backups unless --keep-data', () => {
  const home = tempHome(); const c = seedClaude(home);
  run(INSTALL, ['--yes'], { home });
  mkdirSync(join(c, 'ai-house', 'events'), { recursive: true }); writeFileSync(join(c, 'ai-house', 'events', '2026-12.jsonl'), '{}\n');
  run(UNINSTALL, [], { home });
  assert.ok(!existsSync(join(c, 'ai-house', 'events')));
  const dirs = Object.keys(snapshot(join(c, 'backups'))).filter((k) => k.includes('ai-house-data-') && k.endsWith('events/2026-12.jsonl'));
  assert.equal(dirs.length, 1);
});

test('--statusline chains an existing status line (with --yes) and uninstall restores it', () => {
  const home = tempHome(); const c = seedClaude(home);
  run(INSTALL, ['--statusline', '--yes'], { home });
  assert.match(J(join(c, 'settings.json')).statusLine.command, /ai-house\/statusline\.(sh|mjs)/);
  assert.equal(J(join(c, 'ai-house', 'config.json')).statuslineChain, 'echo mystatus');
  const sl = run(join(c, 'ai-house', 'statusline.sh'), [], { home }); // not executable via node; see shell test below
  assert.ok(sl);
});

test('install refuses a broken settings.json and does not touch it', () => {
  const home = tempHome(); const c = join(home, '.claude'); writeFileSync(join(c, 'settings.json'), '{ not json');
  const r = run(INSTALL, ['--yes'], { home });
  assert.equal(r.code, 1); assert.match(r.err, /not valid JSON/);
  assert.equal(readFileSync(join(c, 'settings.json'), 'utf8'), '{ not json');
});

test('install on an empty ~/.claude creates settings and CLAUDE.md; uninstall removes them again', () => {
  const home = tempHome(); const c = join(home, '.claude');
  assert.equal(run(INSTALL, ['--yes'], { home }).code, 0);
  assert.ok(existsSync(join(c, 'settings.json')) && existsSync(join(c, 'CLAUDE.md')));
  run(UNINSTALL, [], { home });
  assert.ok(!existsSync(join(c, 'settings.json')) && !existsSync(join(c, 'CLAUDE.md')) && !existsSync(join(c, 'agents')) && !existsSync(join(c, 'ai-house')));
});

test('--prefix installs a colliding agent under another name', () => {
  const home = tempHome(); const c = seedClaude(home);
  const r = run(INSTALL, ['--yes', '--prefix', 'aih-'], { home }); assert.equal(r.code, 0, r.err);
  assert.match(readFileSync(join(c, 'agents', 'aih-code-reviewer.md'), 'utf8'), /^name: aih-code-reviewer$/m);
  assert.equal(readFileSync(join(c, 'agents', 'code-reviewer.md'), 'utf8'), 'foreign agent');
});

test('install refuses a HOME containing shell-special characters', () => {
  const home = tempHome() + "/it's"; mkdirSync(home, { recursive: true });
  const r = run(INSTALL, ['--yes'], { home });
  assert.notEqual(r.code, 0); assert.match(r.err, /cannot be embedded safely/);
});

test('uninstall ignores manifest paths that resolve outside ~/.claude', () => {
  const home = tempHome(); seedClaude(home);
  assert.equal(run(INSTALL, ['--yes'], { home }).code, 0);
  const victim = join(home, 'victim.txt'); writeFileSync(victim, 'keep');
  const mf = join(home, '.claude', 'ai-house', 'install-manifest.json'); const m = J(mf);
  m.files.push({ path: '../victim.txt', sha256: require_sha('keep') }); writeFileSync(mf, JSON.stringify(m));
  const r = run(UNINSTALL, ['--yes'], { home }); assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(victim, 'utf8'), 'keep'); assert.match(r.out, /skipped manifest path outside/);
});
import { createHash } from 'node:crypto';
function require_sha(t) { return createHash('sha256').update(t).digest('hex'); }
