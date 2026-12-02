// Control Center "Factory" tab (Extension 4 / P1d, task D1'): GET /api/agents/factory and /factory-product?id=, token gate, read-only, no path leaks,
// demo data (one "code verified", one blocked), AC-14 ("—" never 0 for missing tokens), the view file's safety rules. Real server processes with a temporary HOME.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, baseEnv, NAV_HEADERS, tokenFromHtml } from './helpers.mjs';

const HOME = tempHome('aih-fact-');
const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(join(AIH, 'events'), { recursive: true });
writeFileSync(join(AIH, 'config.json'), JSON.stringify({ language: 'en' }));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const M = await import('../ai-house/lib/manage.mjs');

mkdirSync(join(HOME, 'work', 'a'), { recursive: true }); mkdirSync(join(HOME, 'work', 'b'), { recursive: true });
const pa = S.productInit({ name: 'Portal', root: join(HOME, 'work', 'a'), projectKey: 'demo/shared', targets: ['web'], level: 'L2' }).product;
const pb = S.productInit({ name: 'Notes', root: join(HOME, 'work', 'b'), projectKey: 'demo/shared', targets: ['android'], level: 'L2' }).product;
S.appendRecord(pa.id, { type: 'gate', gate: 'build', verdict: 'FAIL', reason: 'exit-code', evidenceType: 'local-build', writer: 'exec-runner', exitCode: 1, durationMs: 4200, argv: ['npm', 'run', 'build'], revStart: 'r1', revEnd: 'r1', claimedBy: 'qa-tester' });
S.appendRecord(pa.id, { type: 'gate', gate: 'package', verdict: 'PASS', evidenceType: 'local-build', writer: 'exec-runner', exitCode: 0, revStart: 'r1', revEnd: 'r1', artifacts: [{ path: 'dist/app.zip', sha256: 'a'.repeat(64), bytes: 1234 }, { path: join(HOME, 'secret', 'abs.zip'), sha256: 'b'.repeat(64), bytes: 5 }] });
M.approvalRequest({ kind: 'plan', title: 'Plan Portal', reason: 'r', requestedBy: 'ceo', subject: { productId: pa.id } });

let live, demo, empty, tokL, tokD, tokE; let emptyHome;
const spawnSrv = (args, env) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), ...args, '--port', '0', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 10000);
  c.stdout.on('data', (d) => { buf += d; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve({ c, port: Number(m[1]) }); } }); c.stderr.on('data', (d) => { buf += d; });
});
const call = (srv, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: srv.port, path, method, headers: { Host: `127.0.0.1:${srv.port}`, ...headers } }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(ch).toString('utf8') })); });
  r.on('error', reject); if (body) r.write(body); r.end();
});
const get = (srv, tok, path) => call(srv, '/api/agents/' + path, { headers: tok ? { 'X-AIH-Token': tok } : {} });
before(async () => {
  live = await spawnSrv([], { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH });
  tokL = tokenFromHtml((await call(live, '/', { headers: NAV_HEADERS })).text);
  const dh = tempHome('aih-factdemo-'); demo = await spawnSrv(['--demo'], baseEnv(dh)); demo.home = dh;
  tokD = tokenFromHtml((await call(demo, '/', { headers: NAV_HEADERS })).text);
  emptyHome = tempHome('aih-factempty-'); mkdirSync(join(emptyHome, '.claude', 'ai-house', 'events'), { recursive: true });
  empty = await spawnSrv([], { ...baseEnv(emptyHome), AI_HOUSE_ROOT: join(emptyHome, '.claude', 'ai-house') });
  tokE = tokenFromHtml((await call(empty, '/', { headers: NAV_HEADERS })).text);
});
after(() => { live?.c.kill(); demo?.c.kill(); empty?.c.kill(); rmSync(HOME, { recursive: true, force: true }); rmSync(emptyHome, { recursive: true, force: true }); if (demo?.home) rmSync(demo.home, { recursive: true, force: true }); });

test('static files are served; the page loads them; the CSP is unchanged', async () => {
  const r = await call(live, '/', { headers: NAV_HEADERS });
  assert.ok(r.text.includes('/factory-view.js') && r.text.includes('/factory.css'));
  assert.equal(r.headers['content-security-policy'], "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  assert.equal((await call(live, '/factory-view.js')).status, 200); assert.equal((await call(live, '/factory.css')).status, 200);
});

test('both routes need the token', async () => {
  for (const p of ['factory', 'factory-product?id=' + pa.id]) { assert.equal((await get(live, null, p)).status, 403, p); assert.equal((await get(live, 'wrong', p)).status, 403, p); }
});

test('no product yet: an empty list (the tab stays hidden)', async () => {
  const r = await get(empty, tokE, 'factory'); assert.equal(r.status, 200); const j = JSON.parse(r.text);
  assert.equal(j.available, true); assert.deepEqual(j.products, []);
});

test('list: cards with plain-language state, blockers with reason texts, tokens "—" (null, never 0), shared key counted', async () => {
  const j = JSON.parse((await get(live, tokL, 'factory')).text); assert.equal(j.products.length, 2);
  const a = j.products.find((x) => x.id === pa.id);
  assert.equal(a.name, 'Portal'); assert.equal(a.state, 'none'); assert.equal(a.codeVerified, false); assert.equal(a.deliveryReady, false);
  assert.ok(a.blockerCount >= 3); assert.ok(a.blockers.every((b) => typeof b.gate === 'string'));
  assert.ok(a.blockers.some((b) => b.gate === 'build' && b.status === 'FAIL' && /failed/i.test(b.text)), 'the failed build is explained in words');
  assert.equal(a.pending.length, 1); assert.equal(a.pending[0].kind, 'plan');
  assert.equal(a.tokens.value, null, 'no measured tokens -> null, never 0'); assert.equal(a.tokens.quality, 'MEASURED'); assert.equal(a.tokens.shared, 2);
});

test('detail: gates, blockers, approvals, artifacts (relative paths only), history; unknown / invalid id', async () => {
  const j = JSON.parse((await get(live, tokL, 'factory-product?id=' + pa.id)).text);
  assert.equal(j.id, pa.id); assert.ok(j.gates.length > 5); assert.ok(j.allBlockers.length >= 3);
  assert.equal(j.approvals.length, 1);
  const paths = j.artifacts.map((x) => x.path); assert.ok(paths.includes('dist/app.zip')); assert.ok(paths.includes('abs.zip'), 'an absolute path is cut to its file name'); assert.ok(!paths.some((x) => x.includes('secret')));
  assert.ok(j.history.some((x) => x.gate === 'build' && x.verdict === 'FAIL' && x.exitCode === 1));
  assert.equal((await get(live, tokL, 'factory-product?id=prd-ffffffff')).status, 404);
  assert.equal((await get(live, tokL, 'factory-product?id=../etc')).status, 400);
  assert.equal((await get(live, tokL, 'factory-product')).status, 400);
});

test('GET routes write nothing and leak no path, nonce or hash chain', async () => {
  const before = readdirSync(join(AIH, 'factory-state', pa.id)).sort();
  const t1 = (await get(live, tokL, 'factory')).text, t2 = (await get(live, tokL, 'factory-product?id=' + pa.id)).text;
  assert.deepEqual(readdirSync(join(AIH, 'factory-state', pa.id)).sort(), before); assert.ok(!existsSync(join(AIH, 'factory-state', pa.id, 'readiness.json')));
  for (const t of [t1, t2]) { assert.ok(!t.includes(HOME), 'no absolute path'); assert.ok(!/nonce|prevHash|chainHead|"root"/i.test(t)); }
});

test('demo: two synthetic products - one "code verified", one blocked - both routes work and demo stays read-only', async () => {
  const j = JSON.parse((await get(demo, tokD, 'factory')).text); assert.equal(j.demo, true); assert.equal(j.products.length, 2);
  const ok = j.products.find((p) => p.codeVerified), bad = j.products.find((p) => !p.codeVerified);
  assert.ok(ok && bad); assert.equal(ok.deliveryReady, false); assert.ok(ok.blockers.length >= 1); assert.ok(bad.blockers.some((b) => b.status === 'FAIL'));
  assert.equal(ok.tokens.value, null); assert.ok(bad.tokens.value > 0);
  for (const p of j.products) { const d = JSON.parse((await get(demo, tokD, 'factory-product?id=' + p.id)).text); assert.equal(d.id, p.id); assert.ok(d.gates.length && d.history.length && d.artifacts.length); assert.ok(!JSON.stringify(d).includes(demo.home)); }
  assert.equal((await get(demo, tokD, 'factory-product?id=prd-ffffffff')).status, 404);
  assert.equal((await get(demo, tokD, 'manifest')).status, 403, 'other API routes stay closed in demo');
});

test('the view file: text only through text nodes, no innerHTML / eval, no inline handlers', () => {
  const js = readFileSync(join(REPO, 'dashboard', 'factory-view.js'), 'utf8');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js));
  assert.ok(!/setAttribute\(\s*['"]on/i.test(js));
});

test('toolbar breakpoint: the Filters button is hidden by a rule that beats .mc-btn and shown only below 1400 px (never both it and the inline filters)', () => {
  const css = readFileSync(join(REPO, 'dashboard', 'mc', 'mc.css'), 'utf8');
  assert.match(css, /\.mc-filterwrap > \.mc-filtersbtn \{ display: none; \}/);
  const media = /@media \(max-width: 1399px\) \{([\s\S]*?)\n\}/.exec(css); assert.ok(media);
  assert.match(media[1], /\.mc-filterwrap > \.mc-filtersbtn \{ display: inline-flex; \}/);
  assert.match(media[1], /\.mc-filters \{ display: none;/);
  assert.ok(!/^\.mc-filtersbtn \{ display: none/m.test(css), 'a bare .mc-filtersbtn rule loses against .mc-btn');
});
test('readiness texts follow the state (view source): the positive sentences are only used under their condition', () => {
  const js = readFileSync(join(REPO, 'dashboard', 'factory-view.js'), 'utf8');
  assert.match(js, /d\.codeVerified \? T\('Build, tests and the independent checks have passed/);
  assert.match(js, /d\.deliveryReady \? T\('Everything needed for handover is in place\.'\)/);
  assert.ok(!/T\('Readiness'\) \+ ' 1'/.test(js));
});

// E5 round 2 (#1): the client asks for its UI language (?lang=sk) - the server config language (en here) must not leak into reasons / hints / notes.
const EN_REASONS = ['the command failed', 'does not exist yet', 'no result recorded yet', 'out of date', 'you have not approved the release', 'an open critical design defect', 'Run: house.mjs', 'non-zero exit code'];
test('?lang=sk renders Factory + Design API reasons, hints and notes in Slovak although the server config is en', async () => {
  const en = (await get(live, tokL, 'factory-product?id=' + pa.id)).text; assert.ok(/failed/i.test(en), 'without ?lang the config language (en) is used');
  for (const p of ['factory?lang=sk', 'factory-product?id=' + pa.id + '&lang=sk', 'design?lang=sk', 'design-product?id=' + pa.id + '&lang=sk']) {
    const r = await get(live, tokL, p); if (r.status !== 200) continue; // a non-UI product may have no design view
    for (const s of EN_REASONS) assert.ok(!r.text.includes(s), p + ' must not contain "' + s + '"');
  }
  const sk = JSON.parse((await get(live, tokL, 'factory-product?id=' + pa.id + '&lang=sk')).text);
  assert.ok(sk.allBlockers.length > 0 && sk.allBlockers.every((b) => b.text === null || /[áäčďéíĺľňóôŕšťúýž]|nie|bol|chýba|zatiaľ|ešte/i.test(b.text)), 'blocker texts are Slovak');
  assert.equal((await get(live, tokL, 'factory?lang=xx')).status, 200, 'an unknown language is ignored');
});
