// Test double for a Gradle build (used by tests/exec.test.mjs, tests/factory.test.mjs). Behaviour is chosen by the word in fake-mode.txt (default "ok").
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
const dir = process.cwd(); const args = process.argv.slice(2);
let mode = 'ok'; try { mode = readFileSync(join(dir, 'fake-mode.txt'), 'utf8').trim() || 'ok'; } catch { /* default */ }
const w = (rel, text) => { const f = join(dir, ...rel.split('/')); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); };
console.log('fake gradle ' + args.join(' ') + ' mode=' + mode);
// a Gradle-like build writes into build/ and .kotlin/ (both are excluded from the rev)
w('app/build/intermediates/x.bin', String(Date.now())); w('.kotlin/errors/e.log', 'x'); w('.gradle/cache.bin', 'x');
if (mode === 'secret') console.log('using password=hunter2 and AKIAABCDEFGHIJKLMNOP');
if (mode === 'fail') { console.error('BUILD FAILED'); process.exit(1); }
if (mode === 'slow' || mode === 'orphan') {
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)'], { stdio: 'ignore' }); w('grandchild.pid', String(child.pid)); // a grandchild that must die with the group
  setTimeout(() => process.exit(0), 60000);
} else if (mode === 'short') setTimeout(() => finish(), 1500);
else finish();
function finish() {
  const task = args.find((a) => a.startsWith(':app:')) || '';
  if (task === ':app:assembleDebug' && mode !== 'noartifact' && mode !== 'incremental') w('app/build/outputs/apk/debug/app-debug.apk', 'APK' + Date.now());
  if (task === ':app:assembleRelease' && mode !== 'noartifact') w('app/build/outputs/apk/release/app-release.apk', 'APKR' + Date.now());
  if (task === ':app:testDebugUnitTest') {
    const n = mode === 'notests' ? 0 : 3; const f = mode === 'testfail' ? 1 : 0;
    if (mode !== 'noreport' && mode !== 'stalereport') w('app/build/test-results/testDebugUnitTest/TEST-a.xml', `<?xml version="1.0"?><testsuite name="a" tests="${n}" skipped="0" failures="${f}" errors="0">${'<testcase name="t"/>'.repeat(n)}</testsuite>`);
    if (mode === 'garbage') w('app/build/test-results/testDebugUnitTest/TEST-a.xml', 'not xml at all');
  }
  process.exit(0);
}
void existsSync;
