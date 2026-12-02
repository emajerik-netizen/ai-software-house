// aih launcher, dashboard --background / --stop / --status, optional macOS LaunchAgent. Always in a temporary HOME.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, run, seedClaude, snapshot, IS_WIN, IS_MAC, aihRunIn, baseEnv, NAV_HEADERS, MARKER, tokenFromHtml } from './helpers.mjs';
import { launchAgentPlist, launchAgentPath, LAUNCH_AGENT_LABEL } from '../scripts/launch-agent.mjs';

const INSTALL = join(REPO, 'scripts', 'install.mjs'); const UNINSTALL = join(REPO, 'scripts', 'uninstall.mjs');
const ENV = { AIH_SKIP_LAUNCHCTL: '1' };
const stripBackups = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('backups/')));
const fetchRoot = (url, headers = {}) => new Promise((resolve, reject) => { const r = http.get(url, { headers, timeout: 3000 }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, text: d, pid: res.headers['x-aih-pid'] })); }); r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout'))); });

function installed(extra = []) {
  const home = tempHome(); const c = seedClaude(home); const original = snapshot(c);
  const r = run(INSTALL, ['--yes', ...extra], { home, env: ENV }); assert.equal(r.code, 0, r.err + r.out);
  return { home, c, original, out: r.out, aih: join(c, 'ai-house', 'bin', 'aih'), house: join(c, 'ai-house', 'bin', 'house.mjs') };
}
const aihRun = (ctx, args, env = {}) => aihRunIn(ctx.home, args, { ...ENV, ...env });

test('install: aih launcher is executable, rendered with the node path, and the end of install.sh output says how to start it', { skip: IS_WIN && 'POSIX shell launcher (Windows: see the aih.cmd test)' }, () => {
  const x = installed();
  assert.ok(statSync(x.aih).mode & 0o111, 'executable');
  const t = readFileSync(x.aih, 'utf8');
  assert.ok(t.includes(`NODE="${process.execPath}"`) && t.includes(`HOUSE="${join(x.c, 'ai-house')}/bin/house.mjs"`) && !t.includes('{{'));
  assert.match(x.out, /bin\/aih dashboard/); assert.match(x.out, /alias aih=/); assert.match(x.out, /\/sh-dashboard/);
  const h = aihRun(x, ['help']); assert.equal(h.code, 0, h.err); assert.match(h.out, /aih dashboard/);
  assert.equal(aihRun(x, []).code, 0, 'no args prints help');
  const s = aihRun(x, ['status']); assert.equal(s.code, 0, s.err); assert.match(s.out, /AI House · mode/);
  const a = aihRun(x, ['agents']); assert.equal(a.code, 0, a.err); assert.match(a.out, /Running agents: 0/);
});

test('aih falls back to node on PATH when the embedded node path vanished', { skip: IS_WIN && 'POSIX shell launcher' }, () => {
  const x = installed();
  writeFileSync(x.aih, readFileSync(x.aih, 'utf8').replace(`NODE="${process.execPath}"`, 'NODE="/nonexistent/node"'), { mode: 0o755 });
  const r = aihRun(x, ['status'], { PATH: dirname(process.execPath) + ':' + process.env.PATH }); assert.equal(r.code, 0, r.err + r.out);
});

test('background dashboard: start -> GET / 200 -> idempotent re-run -> status -> stop -> gone; uninstall is byte-identical', async () => {
  const x = installed();
  const pidFile = join(x.c, 'ai-house', 'state', 'dashboard.pid.json');
  let url;
  try {
    const s = aihRun(x, ['dashboard', '--port', '0', '--no-open']); assert.equal(s.code, 0, s.err + s.out);
    url = /(http:\/\/127\.0\.0\.1:\d+\/)/.exec(s.out)?.[1]; assert.ok(url, s.out);
    const pid = JSON.parse(readFileSync(pidFile, 'utf8')); assert.equal(pid.url, url); assert.ok(pid.pid > 1);
    const g = await fetchRoot(url); assert.equal(g.status, 200); assert.ok(g.text.includes(MARKER), 'marker'); assert.ok(!g.text.includes('aih-token'), 'a plain GET / gets no token'); assert.equal(g.pid, String(pid.pid), 'X-AIH-Pid');
    assert.ok(tokenFromHtml((await fetchRoot(url, NAV_HEADERS)).text), 'a navigation does get the token');
    const again = aihRun(x, ['dashboard', '--port', '0', '--no-open']); assert.equal(again.code, 0); assert.match(again.out, /already running/); assert.ok(again.out.includes(url));
    assert.equal(JSON.parse(readFileSync(pidFile, 'utf8')).pid, pid.pid, 'no second server');
    const st = aihRun(x, ['dashboard', '--status']); assert.equal(st.code, 0); assert.ok(st.out.includes(url));
  } finally {
    const stop = aihRun(x, ['dashboard', '--stop']); assert.equal(stop.code, 0, stop.err); assert.match(stop.out, /stopped/);
  }
  assert.ok(!existsSync(pidFile), 'pid file removed');
  await assert.rejects(() => fetchRoot(url), 'server is gone');
  assert.equal(aihRun(x, ['dashboard', '--status']).code, 3);
  assert.match(aihRun(x, ['dashboard', '--stop']).out, /not running/);
  const u = run(UNINSTALL, [], { home: x.home, env: ENV }); assert.equal(u.code, 0, u.err + u.out);
  assert.deepEqual(stripBackups(snapshot(x.c)), x.original, 'uninstall restores the original tree byte-for-byte');
});

test('uninstall stops a still-running background dashboard and removes its pid/log files', async () => {
  const x = installed();
  const s = aihRun(x, ['dashboard', '--port', '0', '--no-open']); assert.equal(s.code, 0, s.err + s.out);
  const url = /(http:\/\/127\.0\.0\.1:\d+\/)/.exec(s.out)[1];
  const u = run(UNINSTALL, [], { home: x.home, env: ENV }); assert.equal(u.code, 0, u.err + u.out);
  await assert.rejects(() => fetchRoot(url), 'uninstall stopped the server');
  assert.deepEqual(stripBackups(snapshot(x.c)), x.original);
});

test('--stop never kills a process whose pid file is stale (pid reused by something that is not our dashboard)', async () => {
  const x = installed();
  const victim = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    const pidFile = join(x.c, 'ai-house', 'state', 'dashboard.pid.json'); mkdirSync(dirname(pidFile), { recursive: true });
    writeFileSync(pidFile, JSON.stringify({ pid: victim.pid, port: 1, url: 'http://127.0.0.1:1/', started: new Date().toISOString() }));
    const r = aihRun(x, ['dashboard', '--stop']); assert.equal(r.code, 0); assert.match(r.out, /not running \(stale pid file removed\)/);
    assert.doesNotThrow(() => process.kill(victim.pid, 0), 'the unrelated process is still alive');
    assert.ok(!existsSync(pidFile));
  } finally { victim.kill(); }
});

test('background start fails cleanly when the port is taken (no pid file left, exit 1)', async () => {
  const x = installed();
  const net = await import('node:net'); const srv = net.createServer(); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const r = aihRun(x, ['dashboard', '--port', String(srv.address().port), '--no-open']);
    assert.equal(r.code, 1); assert.match(r.err, /did not start/); assert.match(r.err, /in use/);
    assert.ok(!existsSync(join(x.c, 'ai-house', 'state', 'dashboard.pid.json')));
  } finally { srv.close(); }
});

test('LaunchAgent plist: user-level content, escaped paths, no launchctl call, 127.0.0.1-only server', () => {
  const p = launchAgentPlist({ node: '/opt/n&n/node', aih: '/opt/x/.claude/ai-house' });
  assert.match(p, new RegExp(`<string>${LAUNCH_AGENT_LABEL}</string>`));
  assert.ok(p.includes('<string>/opt/n&amp;n/node</string>') && p.includes('<string>/opt/x/.claude/ai-house/dashboard/server.mjs</string>'));
  assert.ok(p.includes('<string>--no-open</string>') && /<key>RunAtLoad<\/key>\s*<true\/>/.test(p) && /<key>KeepAlive<\/key>\s*<false\/>/.test(p));
  assert.equal(launchAgentPath('/h'), '/h/Library/LaunchAgents/' + LAUNCH_AGENT_LABEL + '.plist');
  assert.match(readFileSync(join(REPO, 'dashboard', 'server.mjs'), 'utf8'), /server\.listen\(PORT, '127\.0\.0\.1'/);
});

test('install --dashboard-autostart: macOS writes the plist (never loaded) and uninstall removes it byte-exact; elsewhere it is skipped; default writes nothing', () => {
  const none = installed(); assert.ok(!existsSync(launchAgentPath(none.home)), 'default OFF');
  assert.match(run(INSTALL, ['--dry-run'], { home: none.home, env: ENV }).out, /(LaunchAgent|Startup-folder entry)\): not installed/);
  const x = installed(['--dashboard-autostart']);
  const plist = launchAgentPath(x.home);
  if (IS_MAC) {
    assert.ok(existsSync(plist)); const t = readFileSync(plist, 'utf8');
    assert.ok(t.includes(`<string>${process.execPath}</string>`) && t.includes(join(x.c, 'ai-house', 'dashboard', 'server.mjs')) && t.includes('dashboard.pid.json'));
    assert.match(x.out, /LaunchAgent com\.ai-software-house\.dashboard written \(not loaded\)/);
    const again = run(INSTALL, ['--yes', '--dashboard-autostart'], { home: x.home, env: ENV }); assert.equal(again.code, 0, again.err); assert.equal(readFileSync(plist, 'utf8'), t);
    const u = run(UNINSTALL, [], { home: x.home, env: ENV }); assert.equal(u.code, 0, u.err + u.out);
    assert.ok(!existsSync(plist), 'plist removed');
    assert.deepEqual(stripBackups(snapshot(x.c)), x.original);
    const y = installed(['--dashboard-autostart']); run(INSTALL, ['--yes', '--dashboard-autostart=off'], { home: y.home, env: ENV });
    assert.ok(!existsSync(launchAgentPath(y.home)), '=off removes it');
  } else if (!IS_WIN) {
    assert.ok(!existsSync(plist)); assert.match(x.out, /macOS and Windows/);
  }
});

test('a foreign plist at the same path is never overwritten or removed', { skip: process.platform !== 'darwin' }, () => {
  const home = tempHome(); seedClaude(home); const plist = launchAgentPath(home); mkdirSync(dirname(plist), { recursive: true }); writeFileSync(plist, 'foreign');
  const r = run(INSTALL, ['--yes', '--dashboard-autostart'], { home, env: ENV }); assert.equal(r.code, 0, r.err); assert.match(r.out, /exists and was not created by this installer/);
  assert.equal(readFileSync(plist, 'utf8'), 'foreign');
  assert.equal(run(UNINSTALL, [], { home, env: ENV }).code, 0); assert.equal(readFileSync(plist, 'utf8'), 'foreign');
});

test('dashboard --status / re-run detect the server by the marker + X-AIH-Pid, not by the token; a look-alike without the marker is not trusted', async () => {
  const x = installed(); const pidFile = join(x.c, 'ai-house', 'state', 'dashboard.pid.json'); mkdirSync(dirname(pidFile), { recursive: true });
  // a tiny look-alike server in a CHILD process (the launcher runs synchronously): it answers with its own pid in X-AIH-Pid and the body from $BODY
  const code = "const b=process.env.BODY;require('http').createServer((q,r)=>{r.writeHead(200,{'X-AIH-Pid':String(process.pid),'Content-Type':'text/html'});r.end(b)}).listen(0,'127.0.0.1',function(){console.log('PORT '+this.address().port)})";
  const start = async (body) => { const c = spawn(process.execPath, ['-e', code], { env: { ...baseEnv(x.home), BODY: body }, stdio: ['ignore', 'pipe', 'ignore'] });
    const port = await new Promise((res, rej) => { let b = ''; const t = setTimeout(() => rej(new Error('no start')), 5000); c.stdout.on('data', (d) => { b += d; const m = /PORT (\d+)/.exec(b); if (m) { clearTimeout(t); res(Number(m[1])); } }); }); return { c, url: `http://127.0.0.1:${port}/` }; };
  const point = (c, url) => writeFileSync(pidFile, JSON.stringify({ pid: c.pid, port: Number(new URL(url).port), url, started: new Date().toISOString() }));
  const old = await start('<html><head><meta name="aih-token" content="' + 'a'.repeat(48) + '"></head></html>'); // the OLD scraping signal only
  try { point(old.c, old.url); assert.equal(aihRun(x, ['dashboard', '--status']).code, 3, 'a token-only page is not recognised'); assert.ok(!existsSync(pidFile), 'stale pid file removed'); } finally { old.c.kill(); }
  const good = await start('<html><head>' + MARKER + '</head></html>'); // the marker, no token
  try { point(good.c, good.url); const st = aihRun(x, ['dashboard', '--status']); assert.equal(st.code, 0, st.err + st.out); assert.ok(st.out.includes(good.url)); } finally { good.c.kill(); }
});
