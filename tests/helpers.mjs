// Test helpers: temporary HOME, running scripts with that HOME, reading fixtures. Never touches the real ~/.claude.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

export function tempHome(prefix = 'aih-test-') {
  const home = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(home, '.claude'), { recursive: true });
  return home;
}

export function run(script, args = [], { home, input, env = {} } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    input, encoding: 'utf8', timeout: 30000,
    env: { PATH: process.env.PATH, HOME: home, ...env },
  });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

export const fixture = (name) => readFileSync(join(REPO, 'tests', 'fixtures', name), 'utf8');
export const payload = (name) => fixture(`hook-payloads/${name}.json`);

// every file below a dir -> { relPath: content } (for before/after comparisons)
export function snapshot(dir, skip = []) {
  const out = {};
  const walk = (d, base) => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e); const rel = base ? base + '/' + e : e;
      if (skip.includes(rel)) continue;
      if (statSync(p).isDirectory()) walk(p, rel); else out[rel] = readFileSync(p).toString('base64');
    }
  };
  walk(dir, '');
  return out;
}

export function readEvents(home) {
  const dir = join(home, '.claude', 'ai-house', 'events');
  let files = []; try { files = readdirSync(dir); } catch { return []; }
  return files.flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}

export function seedClaude(home) {
  const c = join(home, '.claude');
  mkdirSync(join(c, 'agents'), { recursive: true });
  writeFileSync(join(c, 'settings.json'), JSON.stringify({
    permissions: { allow: ['Bash(ls)'], deny: ['Edit(~/x/**)'] },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo foreign' }] }] },
    statusLine: { type: 'command', command: 'echo mystatus' }, theme: 'dark',
  }));
  writeFileSync(join(c, 'CLAUDE.md'), '# My notes\nhello');
  writeFileSync(join(c, 'agents', 'code-reviewer.md'), 'foreign agent');
  return c;
}
