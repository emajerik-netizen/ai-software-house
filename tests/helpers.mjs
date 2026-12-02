// Test helpers: temporary HOME, running scripts with that HOME, reading fixtures. Never touches the real ~/.claude.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const IS_WIN = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';
// environment for child processes with a temporary home (HOME for POSIX, USERPROFILE/APPDATA for Windows, where os.homedir() reads USERPROFILE)
export const baseEnv = (home) => ({
  PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
  ...(IS_WIN ? { SystemRoot: process.env.SystemRoot, windir: process.env.windir, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, TEMP: process.env.TEMP, TMP: process.env.TMP } : {}),
});
export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

export function tempHome(prefix = 'aih-test-') {
  const home = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(home, '.claude'), { recursive: true });
  return home;
}

export function run(script, args = [], { home, input, env = {} } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    input, encoding: 'utf8', timeout: 30000,
    env: { ...baseEnv(home), ...env },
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

// run the installed aih launcher: the POSIX script on macOS/Linux, `node aih.mjs` (what aih.cmd / aih.ps1 call) on Windows
export function aihRunIn(home, args, env = {}) {
  const bin = join(home, '.claude', 'ai-house', 'bin');
  const [cmd, argv] = IS_WIN ? [process.execPath, [join(bin, 'aih.mjs'), ...args]] : [join(bin, 'aih'), args];
  const r = spawnSync(cmd, argv, { encoding: 'utf8', timeout: 30000, env: { ...baseEnv(home), ...env } });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

// a fake `claude` for the model probe: --version works, --model <alias> fails with model_not_found for the aliases in `missing`.
// POSIX: a /bin/sh script (`extra` = extra shell lines). Windows: claude.cmd -> node fake script (`extra` is not supported there: pass '' or skip the test).
export function fakeClaude(dir, missing, extra = '') {
  mkdirSync(dir, { recursive: true });
  if (IS_WIN) {
    writeFileSync(join(dir, 'fake-claude.mjs'), `const a = process.argv.slice(2); if (a[0] === '--version') { console.log('2.1.400 (Claude Code)'); process.exit(0); }
const model = a[a.indexOf('--model') + 1]; if (${JSON.stringify(missing)}.includes(model)) { console.error("API Error: 404 model_not_found: There's an issue with the selected model (" + model + ")"); process.exit(1); }
console.log('OK');\n`);
    writeFileSync(join(dir, 'claude.cmd'), `@"${process.execPath}" "${join(dir, 'fake-claude.mjs')}" %*\r\n`);
    return dir;
  }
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
export const withFakeClaude = (home, missing = [], extra = '') => ({ PATH: fakeClaude(join(home, 'fakebin'), missing, extra) + delimiter + process.env.PATH, AIH_SKIP_LAUNCHCTL: '1' });

// A real browser navigation sends these; the Control Center injects its token only into a GET / that carries them (Extension 4).
// A plain request (curl, a probe, an agent) gets the page without the token.
export const NAV_HEADERS = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' };
// what a same-origin fetch() from the served page sends on its POSTs (plus Origin, which the caller builds from the port)
export const SAME_ORIGIN_FETCH = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
export const MARKER = '<meta name="aih-app" content="control-center">';
export const tokenFromHtml = (html) => /name="aih-token" content="([0-9a-f]{48})"/.exec(String(html))?.[1];
