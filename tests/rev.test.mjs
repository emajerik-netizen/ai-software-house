// Product revision (Extension 4, slice P1c, plan 3.5): state writes do not change it, edits do, siblings and build dirs are ignored, git and walk agree.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync, rmSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { IS_WIN } from './helpers.mjs';
import { computeRev, makeExcluder, TOO_LARGE, MAX_FILES, EXCL, globToRe } from '../ai-house/lib/rev.mjs';
import { readFileSync, truncateSync } from 'node:fs';

const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'aih-rev-')));
after(() => rmSync(BASE, { recursive: true, force: true }));
let n = 0;
const proj = () => { const d = join(BASE, 'p' + ++n); mkdirSync(d, { recursive: true }); return d; };
const put = (root, rel, text) => { const f = join(root, ...rel.split('/')); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); };
const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.email=t@t.t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
const HAS_GIT = spawnSync('git', ['--version']).status === 0;
const rev = (root, o = {}) => computeRev({ root, ...o });

test('same files -> same rev; an edit changes it; walk mode needs no git', () => {
  const r = proj(); put(r, 'src/a.txt', 'one'); put(r, 'b.txt', 'two');
  const a = rev(r, { useGit: false }); assert.equal(a.mode, 'walk'); assert.equal(a.files, 2);
  assert.equal(rev(r, { useGit: false }).rev, a.rev);
  put(r, 'src/a.txt', 'one!'); assert.notEqual(rev(r, { useGit: false }).rev, a.rev);
});
test('factory state, build output and other excluded folders do not change the rev; a new source file does', () => {
  const r = proj(); put(r, 'src/a.kt', 'x'); put(r, 'App.csproj', '<Project/>'); put(r, 'app/build.gradle', ''); const base = rev(r, { useGit: false }).rev;
  for (const rel of ['.ai-house/product.json', 'build/outputs/app.apk', 'bin/Debug/a.dll', 'obj/x.cache', '.gradle/v', '.kotlin/e', 'TestResults/r.trx', 'node_modules/p/i.js', 'dist/o.js', 'app/build/x', '.idea/w.xml', 'DerivedData/z']) put(r, rel, 'junk ' + rel);
  assert.equal(rev(r, { useGit: false }).rev, base);
  put(r, 'src/b.kt', 'y'); assert.notEqual(rev(r, { useGit: false }).rev, base);
});
test('per-profile revExclude (names, globs, sub-paths) joins the same exclude set', () => {
  const r = proj(); put(r, 'src/a.kt', 'x'); put(r, 'local.properties', 'sdk=1'); put(r, 'sharepoint/solution/x.sppkg', 'pk'); put(r, 'proj.iml', '1');
  const base = rev(r, { useGit: false, revExclude: ['local.properties', '*.iml', 'sharepoint/solution'] }).rev;
  put(r, 'local.properties', 'sdk=2'); put(r, 'sharepoint/solution/x.sppkg', 'pk2'); put(r, 'proj.iml', '2');
  assert.equal(rev(r, { useGit: false, revExclude: ['local.properties', '*.iml', 'sharepoint/solution'] }).rev, base);
  assert.notEqual(rev(r, { useGit: false }).rev, base, 'without the profile exclude they count');
  const ex = makeExcluder(['sharepoint/solution']); assert.equal(ex('sharepoint/solution/a'), true); assert.equal(ex('sharepoint/solutions/a'), false); assert.equal(ex('src/build/a'), false, 'an ambiguous output name is not excluded anywhere (S-F1)'); assert.equal(ex('build/a'), true, 'but at the product root it is');
});
test('a sibling product in the same repository does not change this product rev (productPath scoping)', () => {
  const r = proj(); put(r, 'apps/one/a.txt', '1'); put(r, 'apps/two/b.txt', '2');
  const one = rev(r, { productPath: 'apps/one', useGit: false }).rev; put(r, 'apps/two/b.txt', '22'); put(r, 'apps/two/new.txt', 'n');
  assert.equal(rev(r, { productPath: 'apps/one', useGit: false }).rev, one);
});
test('git mode: same rev as walk mode, ignores .gitignore-d files, includes untracked, is scoped to productPath, state writes change nothing', { skip: !HAS_GIT }, () => {
  const r = proj(); put(r, '.gitignore', 'secret.log\n'); put(r, 'apps/one/a.txt', '1'); put(r, 'apps/two/b.txt', '2'); put(r, 'apps/one/secret.log', 's');
  git(r, 'init', '-q'); git(r, 'add', '.'); git(r, 'commit', '-q', '-m', 'x');
  const g = rev(r, { productPath: 'apps/one' }); assert.equal(g.mode, 'git');
  put(r, 'apps/one/untracked.txt', 'u'); const g2 = rev(r, { productPath: 'apps/one' }); assert.notEqual(g2.rev, g.rev, 'untracked files count');
  put(r, 'apps/one/secret.log', 'changed'); assert.equal(rev(r, { productPath: 'apps/one' }).rev, g2.rev, 'ignored files do not count');
  put(r, 'apps/one/.ai-house/readiness.json', '{}'); put(r, 'apps/one/build/x', 'x'); assert.equal(rev(r, { productPath: 'apps/one' }).rev, g2.rev, 'state + build dirs ignored in git mode too');
  put(r, 'apps/two/b.txt', '22'); assert.equal(rev(r, { productPath: 'apps/one' }).rev, g2.rev, 'sibling');
  fs_rm(join(r, 'apps/one/a.txt')); assert.notEqual(rev(r, { productPath: 'apps/one' }).rev, g2.rev, 'a deleted tracked file changes the rev');
  // the same tree without git (no .gitignore handling): walk of the committed-equivalent files agrees when nothing is ignored
  const w = proj(); put(w, 'a.txt', '1'); git(w, 'init', '-q'); git(w, 'add', '.'); git(w, 'commit', '-q', '-m', 'x');
  assert.equal(rev(w).rev, rev(w, { useGit: false }).rev);
});
import { rmSync as fs_rm } from 'node:fs';
test('git hardening: a repository config with fsmonitor / hooks cannot run anything', { skip: !HAS_GIT || IS_WIN }, () => {
  const r = proj(); put(r, 'a.txt', '1'); git(r, 'init', '-q'); put(r, 'marker-script.sh', '#!/bin/sh\ntouch "$0.ran"\n');
  spawnSync('chmod', ['+x', join(r, 'marker-script.sh')]);
  git(r, 'config', 'core.fsmonitor', join(r, 'marker-script.sh'));
  const hooks = join(r, '.git', 'hooks'); mkdirSync(hooks, { recursive: true });
  rev(r);
  assert.ok(!require_exists(join(r, 'marker-script.sh.ran')), 'the fsmonitor hook was not executed');
});
import { existsSync } from 'node:fs';
const require_exists = existsSync;
test('symlinks are hashed by their link text and never followed; special files are skipped', { skip: IS_WIN }, () => {
  const r = proj(); const outside = proj(); put(outside, 'secret.txt', 'A'); put(r, 'a.txt', '1');
  symlinkSync(join(outside, 'secret.txt'), join(r, 'link'));
  const a = rev(r, { useGit: false }); assert.equal(a.files, 2);
  put(outside, 'secret.txt', 'B'); assert.equal(rev(r, { useGit: false }).rev, a.rev, 'the target content is not part of the rev');
  rmSync(join(r, 'link')); symlinkSync(join(outside, 'other'), join(r, 'link')); assert.notEqual(rev(r, { useGit: false }).rev, a.rev, 'a different link text changes the rev');
  symlinkSync(outside, join(r, 'dirlink')); assert.doesNotThrow(() => rev(r, { useGit: false }), 'a symlink to a directory is not walked');
  const withDirLink = rev(r, { useGit: false }); put(outside, 'x/y.txt', 'new'); assert.equal(rev(r, { useGit: false }).rev, withDirLink.rev);
});
test('too many files or bytes -> rev is "too-large" (walk and git mode)', () => {
  const r = proj(); for (let i = 0; i < 30; i++) put(r, 'f' + i, 'x'.repeat(10));
  assert.equal(rev(r, { useGit: false, maxFiles: 10 }).rev, TOO_LARGE);
  assert.equal(rev(r, { useGit: false, maxBytes: 100 }).rev, TOO_LARGE);
  assert.notEqual(rev(r, { useGit: false }).rev, TOO_LARGE);
  assert.equal(MAX_FILES, 50000);
  if (HAS_GIT) { git(r, 'init', '-q'); assert.equal(rev(r, { maxFiles: 10 }).rev, TOO_LARGE); }
});
test('the path order does not depend on creation order (deterministic)', () => {
  const a = proj(); put(a, 'b', '2'); put(a, 'a', '1'); const b = proj(); put(b, 'a', '1'); put(b, 'b', '2');
  assert.equal(rev(a, { useGit: false }).rev, rev(b, { useGit: false }).rev);
});

// ---------------------------------------------------------------- fix cycle (S-F1, CR-4, CR-5, CR-3, S-F4, CR-15)
const DIV = JSON.parse(readFileSync(new URL('../ai-house/factory/divisions.json', import.meta.url), 'utf8')).divisions;
test('S-F1 git mode: TRACKED source files in lib/, bin/, build/ folders always count, whatever the exclude names say', { skip: !HAS_GIT }, () => {
  const r = proj(); const files = ['src/lib/auth.ts', 'ai-house/bin/house.mjs', 'app/src/main/java/build/Config.kt', 'tools/out/x.mjs', 'src/dist/d.ts', 'a/temp/t.ts', 'a/release/r.ts'];
  for (const f of files) put(r, f, 'v1'); put(r, 'main.ts', 'm');
  git(r, 'init', '-q'); git(r, 'add', '.'); git(r, 'commit', '-q', '-m', 'x');
  for (const rx of [DIV.m365.revExclude, DIV.android.revExclude, DIV.windows.revExclude, DIV.web.revExclude, []]) {
    const base = rev(r, { revExclude: rx }); assert.equal(base.mode, 'git');
    for (const f of files) { put(r, f, 'edited ' + f); assert.notEqual(rev(r, { revExclude: rx }).rev, base.rev, f + ' must count (' + JSON.stringify(rx) + ')'); put(r, f, 'v1'); }
  }
});
test('S-F1 walk mode: ambiguous output names are excluded only where they are outputs (root, next to a Gradle / .NET project file); source folders named lib/bin/build count', () => {
  const r = proj(); put(r, 'src/lib/a.ts', '1'); put(r, 'tool/bin/run.mjs', '1'); put(r, 'java/build/Config.kt', '1'); put(r, 'main.ts', 'm');
  const ex = DIV.m365.revExclude; const base = rev(r, { useGit: false, revExclude: ex }).rev;
  for (const f of ['src/lib/a.ts', 'tool/bin/run.mjs', 'java/build/Config.kt']) { put(r, f, '2'); assert.notEqual(rev(r, { useGit: false, revExclude: ex }).rev, base, f); put(r, f, '1'); }
  // real outputs stay excluded: root build/dist/out, <module>/build beside build.gradle, <proj>/bin|obj beside a .csproj, and the root-anchored m365 entries
  put(r, 'build/x', '1'); put(r, 'dist/y', '1'); put(r, 'out/z', '1'); put(r, 'mod/build.gradle', ''); put(r, 'mod/build/o.apk', '1'); put(r, 'cs/App.csproj', ''); put(r, 'cs/bin/a.dll', '1'); put(r, 'cs/obj/o', '1'); put(r, 'lib/o.js', '1'); put(r, 'temp/t', '1'); put(r, 'release/r', '1');
  const withOutputs = rev(r, { useGit: false, revExclude: ex }).rev; put(r, 'mod/build.gradle', ''); put(r, 'cs/App.csproj', '');
  for (const f of ['build/x', 'dist/y', 'out/z', 'mod/build/o.apk', 'cs/bin/a.dll', 'cs/obj/o', 'lib/o.js', 'temp/t', 'release/r']) put(r, f, 'changed');
  assert.equal(rev(r, { useGit: false, revExclude: ex }).rev, withOutputs, 'outputs do not change the rev');
});
test('S-F1 the revExclude entries of the shipped profiles are root-anchored where they name common source folders', () => {
  for (const e of DIV.m365.revExclude.filter((x) => ['dist', 'lib', 'temp', 'release'].some((n) => x.replace(/^\//, '') === n))) assert.ok(e.startsWith('/'), e + ' must be anchored');
  for (const d of ['android', 'windows', 'web', 'backend']) for (const e of DIV[d].revExclude) assert.ok(!['build', 'bin', 'obj', 'lib', 'dist', 'out', 'temp', 'release'].includes(e), d + ': ' + e);
});
test('CR-4 the result names its mode (git | walk) so records can tell a mode change from a real change', { skip: !HAS_GIT }, () => {
  const r = proj(); put(r, 'a.txt', '1'); git(r, 'init', '-q'); git(r, 'add', '.'); git(r, 'commit', '-q', '-m', 'x');
  assert.equal(rev(r).mode, 'git'); assert.equal(rev(r, { useGit: false }).mode, 'walk');
});
test('CR-5 git mode: the size limit is checked on lstat BEFORE a file is hashed (a 2 GB sparse tracked file is too-large at once)', { skip: !HAS_GIT || IS_WIN }, () => {
  const r = proj(); put(r, 'big.bin', 'x'); put(r, 'a.txt', '1'); git(r, 'init', '-q'); git(r, 'add', '.'); git(r, 'commit', '-q', '-m', 'x');
  truncateSync(join(r, 'big.bin'), 2 * 1024 * 1024 * 1024);
  const t0 = Date.now(); const res = rev(r); assert.equal(res.rev, TOO_LARGE); assert.equal(res.mode, 'git'); assert.ok(Date.now() - t0 < 1500, 'it must not read the file first: ' + (Date.now() - t0) + ' ms');
});
test('CR-3 computeRev calls the beat callback while it works (a caller keeps its heartbeat alive)', () => {
  const r = proj(); for (let i = 0; i < 1300; i++) put(r, 'd' + (i % 10) + '/f' + i, 'x');
  let beats = 0; rev(r, { useGit: false, beat: () => { beats++; } }); assert.ok(beats >= 3, 'beats: ' + beats);
  if (HAS_GIT) { git(r, 'init', '-q'); beats = 0; assert.equal(rev(r, { beat: () => { beats++; } }).mode, 'git'); assert.ok(beats >= 3, 'git beats: ' + beats); }
});
test('S-F4 an ignore file that is not a regular file (symlink) sends the rev to walk mode - git never reads it', { skip: !HAS_GIT || IS_WIN }, () => {
  const r = proj(); const o = proj(); put(o, 'ign', '*.log\n'); put(r, 'a.txt', '1'); git(r, 'init', '-q'); assert.equal(rev(r).mode, 'git');
  symlinkSync(join(o, 'ign'), join(r, '.gitignore')); assert.equal(rev(r).mode, 'walk');
  rmSync(join(r, '.gitignore')); put(r, '.gitignore', '*.log\n'); assert.equal(rev(r).mode, 'git');
  rmSync(join(r, '.git', 'info', 'exclude'), { force: true }); symlinkSync(join(o, 'ign'), join(r, '.git', 'info', 'exclude')); assert.equal(rev(r).mode, 'walk', '.git/info/exclude too');
});
test('CR-15 one exclude list: EXCL is exported and globToRe is shared', () => {
  for (const n of ['.git', '.ai-house', 'node_modules', 'build', 'bin', 'obj', 'dist', 'out']) assert.ok(EXCL.includes(n), n);
  assert.ok(globToRe('*.iml').test('a.iml')); assert.ok(!globToRe('*.iml').test('a/b.iml'));
});

test('CR L-1 the beat callback runs after every git call (a slow git cannot starve a heartbeat), and the git cap is 10 s', { skip: !HAS_GIT }, () => {
  const r = proj(); put(r, 'a.txt', '1'); git(r, 'init', '-q'); git(r, 'add', '.'); git(r, 'commit', '-q', '-m', 'x');
  let beats = 0; assert.equal(rev(r, { beat: () => { beats++; } }).mode, 'git'); assert.ok(beats >= 4, 'beats: ' + beats);
  assert.match(readFileSync(new URL('../ai-house/lib/rev.mjs', import.meta.url), 'utf8'), /GIT_TIMEOUT_MS = 10000/);
});
