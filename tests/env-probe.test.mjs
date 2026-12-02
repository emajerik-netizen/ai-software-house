// Environment discovery (Extension 4, slice P1c, plan 5): absolute resolution, PATH hygiene, Windows PATHEXT rules, planted binaries, missing + hints.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, chmodSync, rmSync, mkdtempSync, realpathSync, readdirSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { IS_WIN } from './helpers.mjs';
import { resolveBinary, probeEnvironment, probeEnvironment as pe, probeInvocation, loadProbes, probesFor, probeEnv } from '../ai-house/lib/env-probe.mjs';

const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'aih-env-')));
after(() => rmSync(BASE, { recursive: true, force: true }));
const mk = (...p) => { const d = join(BASE, ...p); mkdirSync(d, { recursive: true }); return d; };
const script = (dir, name, body) => { const f = join(dir, name); writeFileSync(f, body); chmodSync(f, 0o755); return f; };

test('the probe catalog is well formed: fixed args, hints with "TO VERIFY", every division tool present', () => {
  const { probes } = loadProbes();
  for (const [id, p] of Object.entries(probes)) {
    assert.ok(p.label && p.label.en && p.label.sk, id); assert.ok(p.hint && /TO VERIFY/.test(p.hint.size), id + ' size must say TO VERIFY'); assert.ok(typeof p.required === 'boolean');
    if (p.kind !== 'node-package') { assert.ok(Array.isArray(p.bins) && p.bins.every((b) => /^[A-Za-z0-9._-]+$/.test(b)), id); assert.ok(Array.isArray(p.args)); assert.ok(!p.bins.includes('npx'), 'never npx'); }
  }
  assert.deepEqual(probesFor(['android']).sort(), ['adb', 'emulator', 'gradle', 'java', 'sdkmanager']);
  assert.ok(probesFor(['windows']).includes('dotnet'));
});
test('resolveBinary (POSIX rules): relative PATH entries, project dirs, node_modules and temp dirs are skipped; the first safe absolute entry wins', () => {
  // pure posix paths (a Windows host would put drive-letter colons into a ':'-separated PATH and resolve '/x' against a drive)
  const proj = '/w/proj'; const nm = '/w/proj2/node_modules/.bin'; const tmpd = '/w/tmpish'; const good = '/w/good'; const good2 = '/w/good2';
  const isFile = (p) => p.endsWith('/java');
  const env = { PATH: ['', '.', 'bin', proj, nm, tmpd, good, good2].join(':') };
  const r = resolveBinary('java', { env, platform: 'linux', productRoots: [proj], tmpDirs: [tmpd], isFile });
  assert.equal(r.path, '/w/good/java');
  const reasons = Object.fromEntries(r.skipped.map((s) => [s.dir, s.reason]));
  assert.equal(reasons['.'], 'relative'); assert.equal(reasons.bin, 'relative'); assert.equal(reasons[proj], 'project'); assert.equal(reasons[nm], 'node_modules'); assert.equal(reasons[tmpd], 'temp');
  assert.equal(resolveBinary('java', { env: { PATH: '.:' + proj }, platform: 'linux', productRoots: [proj], isFile }).path, null);
  assert.equal(resolveBinary('../evil', { env, platform: 'linux', isFile }).path, null, 'a name with a path is refused');
});
test('resolveBinary (Windows rules, pure): .exe first, .cmd only under Program Files / ANDROID_HOME / JAVA_HOME with a plain path', () => {
  const env = { PATH: ['C:\\Tools', 'C:\\Program Files\\nodejs', 'C:\\Android\\cmdline-tools\\latest\\bin', 'relative\\dir'].join(';'), PATHEXT: '.COM;.EXE;.BAT;.CMD', ProgramFiles: 'C:\\Program Files', ANDROID_HOME: 'C:\\Android' };
  const present = new Set(['C:\\Tools\\npm.cmd', 'C:\\Program Files\\nodejs\\npm.cmd', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\Tools\\node.exe', 'C:\\Android\\cmdline-tools\\latest\\bin\\sdkmanager.bat', 'C:\\Tools\\tool.bat']);
  const isFile = (p) => present.has(p);
  assert.equal(resolveBinary('npm', { env, platform: 'win32', isFile }).path, 'C:\\Program Files\\nodejs\\npm.cmd', '.cmd outside Program Files is skipped');
  assert.equal(resolveBinary('node', { env, platform: 'win32', isFile }).path, 'C:\\Tools\\node.exe', 'an .exe is accepted anywhere safe');
  assert.equal(resolveBinary('sdkmanager', { env, platform: 'win32', isFile }).path, 'C:\\Android\\cmdline-tools\\latest\\bin\\sdkmanager.bat', 'under ANDROID_HOME');
  assert.equal(resolveBinary('tool', { env, platform: 'win32', isFile }).path, null, 'a .bat in a random folder is not run');
  const odd = { ...env, PATH: 'C:\\Program Files\\we;ird%dir', ProgramFiles: 'C:\\Program Files' };
  assert.equal(resolveBinary('x', { env: odd, platform: 'win32', isFile: (p) => p === 'C:\\Program Files\\we;ird%dir\\x.cmd' }).path, null);
  const cwdOnly = { PATH: '.;C:\\Tools', PATHEXT: '.EXE' }; assert.equal(resolveBinary('node', { env: cwdOnly, platform: 'win32', productRoots: ['C:\\proj'], isFile: (p) => p === '.\\node.exe' || p === 'C:\\Tools\\node.exe' }).path, 'C:\\Tools\\node.exe', 'the current directory (".") is never used');
});
test('probeInvocation: Windows .cmd goes through the command interpreter; unsafe characters are refused', () => {
  const inv = probeInvocation('C:\\Program Files\\nodejs\\npm.cmd', ['--version'], { platform: 'win32', env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' } });
  assert.equal(inv.cmd, 'C:\\Windows\\System32\\cmd.exe'); assert.equal(inv.windowsVerbatimArguments, true); assert.match(inv.args[3], /^"".*npm\.cmd" "--version"\s*"$|npm\.cmd/);
  assert.equal(probeInvocation('C:\\x&y\\a.cmd', [], { platform: 'win32' }), null); assert.equal(probeInvocation('C:\\ok\\a.cmd', ['a&b'], { platform: 'win32' }), null);
  assert.deepEqual(probeInvocation('/usr/bin/java', ['-version'], { platform: 'linux' }), { cmd: '/usr/bin/java', args: ['-version'], windowsVerbatimArguments: false });
});
test('probeEnv passes only what a tool needs - no secrets', () => {
  const e = probeEnv({ PATH: '/x', HOME: '/h', JAVA_HOME: '/j', SOME_TOKEN: 'x1', SOME_API_KEY: 'x2', SOME_SECRET_VALUE: 'x3' });
  assert.deepEqual(Object.keys(e).sort(), ['HOME', 'JAVA_HOME', 'PATH']);
});
test('a planted "java" in the project folder or in a relative PATH entry is never executed (real files)', { skip: IS_WIN }, () => {
  const proj = mk('planted'); const marker = join(proj, 'RAN');
  script(proj, 'java', `#!/bin/sh\ntouch "${marker}"\necho 'java version "17.0.1"' >&2\n`);
  script(proj, 'adb', `#!/bin/sh\ntouch "${marker}"\n`);
  const safe = mk('safebin'); script(safe, 'java', `#!/bin/sh\necho 'openjdk version "21.0.2"' >&2\n`);
  const cwd0 = process.cwd();
  try {
    process.chdir(proj); // a relative PATH entry "." now points at the planted files
    const r = probeEnvironment({ ids: ['java', 'adb'], productRoot: proj, tmpDirs: [], env: { PATH: ['.', proj, safe].join(delimiter), HOME: BASE } });
    const java = r.results.find((x) => x.id === 'java'); assert.equal(java.found, true); assert.equal(java.path, join(safe, 'java')); assert.equal(java.version, '21.0.2');
    assert.equal(r.results.find((x) => x.id === 'adb').found, false);
    assert.ok(!readdirSync(proj).includes('RAN'), 'the planted program did not run');
  } finally { process.chdir(cwd0); }
});
test('probes run from a fresh EMPTY temp folder (nothing from the project is in the cwd)', { skip: IS_WIN }, () => {
  const bin = mk('cwdbin'); const out = join(BASE, 'cwd-listing.txt');
  script(bin, 'java', `#!/bin/sh\nls -A . > "${out}"\npwd >> "${out}"\necho 'java version "11.0.1"' >&2\n`);
  const proj = mk('cwdproj'); writeFileSync(join(proj, 'planted.txt'), 'x');
  const r = probeEnvironment({ ids: ['java'], productRoot: proj, tmpDirs: [], env: { PATH: bin, HOME: BASE } });
  assert.equal(r.results[0].found, true);
  const listing = readdirSync(BASE).includes('cwd-listing.txt') ? require_read(out) : '';
  assert.ok(!/planted\.txt/.test(listing), listing); assert.match(listing, /aih-probe-/);
});
import { readFileSync } from 'node:fs';
const require_read = (f) => readFileSync(f, 'utf8');
test('missing tools produce missing[] with hints (source / version TO VERIFY / size TO VERIFY / command), never an install', { skip: IS_WIN }, () => {
  const empty = mk('emptybin');
  const r = probeEnvironment({ divisionIds: ['android'], productRoot: mk('mproj'), env: { PATH: empty, HOME: BASE } });
  assert.equal(r.ok, false); assert.deepEqual(r.missing.map((m) => m.id).sort(), ['adb', 'gradle', 'java', 'sdkmanager']);
  for (const m of r.missing) { assert.ok(m.hint.source); assert.match(m.hint.size, /TO VERIFY/); assert.ok(m.hint.command); }
  assert.ok(!r.missing.some((m) => m.id === 'emulator'), 'optional tools never block');
  assert.equal(r.results.find((x) => x.id === 'emulator').required, false);
});
test('a PATH entry inside the temp folder is skipped (default tmpDirs)', { skip: IS_WIN }, () => {
  const bin = mk('tmpbin'); script(bin, 'java', '#!/bin/sh\necho \'java version "8"\' >&2\n');
  const r = probeEnvironment({ ids: ['java'], productRoot: mk('tproj'), env: { PATH: bin, HOME: BASE } }); assert.equal(r.results[0].found, false);
});
test('a stub that exits non-zero (like the macOS /usr/bin/java without a JDK) counts as missing', { skip: IS_WIN }, () => {
  const bin = mk('stubbin'); script(bin, 'java', `#!/bin/sh\necho "No Java runtime present" >&2\nexit 1\n`);
  const r = probeEnvironment({ ids: ['java'], productRoot: mk('sproj'), tmpDirs: [], env: { PATH: bin, HOME: BASE } });
  assert.equal(r.results[0].found, false); assert.equal(r.results[0].reason, 'not-runnable'); assert.equal(r.ok, false);
});
test('Playwright: the version comes from node_modules/@playwright/test/package.json of the product - no process is started', () => {
  const proj = mk('pw'); const d = join(proj, 'node_modules', '@playwright', 'test'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'package.json'), JSON.stringify({ name: '@playwright/test', version: '1.49.1' }));
  const r = pe({ ids: ['playwright'], productRoot: proj, env: { PATH: '' } }); assert.equal(r.results[0].found, true); assert.equal(r.results[0].version, '1.49.1');
  assert.equal(pe({ ids: ['playwright'], productRoot: mk('pw2'), env: { PATH: '' } }).results[0].found, false);
});
test('unknown probe ids are ignored (only catalog probes ever run)', () => {
  const r = pe({ ids: ['rm -rf', 'java;ls', '../x'], productRoot: BASE, env: { PATH: '' } }); assert.deepEqual(r.results, []); assert.equal(r.ok, true);
});
