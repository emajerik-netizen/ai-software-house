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

// ---------------------------------------------------------------- Mission Control v2 / WP-D2: lifecycle (concept 06)
const FV = readFileSync(join(REPO, 'dashboard', 'factory-view.js'), 'utf8');
const { default: vmMod } = await import('node:vm');
const FA = await import('../dashboard/factory-api.mjs');
const DD = await import('../dashboard/demo-data.mjs');
// a tiny DOM: enough for the view's h() helper; text nodes and classes are inspectable
class FNode { constructor(t) { this.tag = t; this.kids = []; this.attrs = {}; this.nodeType = 1; this.className = ''; } append(...k) { this.kids.push(...k); } setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } addEventListener() {} replaceChildren(...k) { this.kids = k; } get isConnected() { return false; } querySelector() { return null; } contains() { return false; } }
const walk = (n, f) => { if (!n || typeof n !== 'object') return; f(n); (n.kids || []).forEach((k) => walk(k, f)); };
const textOf = (n) => { let s = ''; walk(n, (x) => { if (x.nodeType === 3) s += x.text + ' '; }); return s; };
const hasClass = (n, c) => typeof n.className === 'string' && n.className.split(' ').includes(c);
async function loadView(routes) {
  const win = { AIH_VIEWS: {}, AIH_LANG: 'en', AIH_NAVIGATE: () => {} };
  const doc = { createElement: (t) => new FNode(t), createTextNode: (s) => ({ nodeType: 3, text: String(s) }), createElementNS: (_ns, t) => new FNode(t), querySelector: () => null, hidden: false, activeElement: null };
  const fetchStub = async (url) => { const u = new URL(url, 'http://x'); const fn = routes[u.pathname.replace('/api/agents/', '')]; if (!fn) return { ok: false, status: 404, json: async () => ({}) }; return { ok: true, status: 200, json: async () => fn(u.searchParams) }; };
  const ctx = vmMod.createContext({ window: win, document: doc, location: { hash: '', search: '' }, fetch: fetchStub, setInterval: () => 0, clearInterval() {}, setTimeout, Intl, Date, console, JSON, Object, Array, Map, Set, String, Number, isFinite, Promise });
  vmMod.runInContext(FV, ctx); await new Promise((r) => setTimeout(r, 30)); return win;
}

test('Factory is ALWAYS registered in the sidebar (also before data arrives and with no product) and shows an honest empty state', async () => {
  const win = await loadView({ factory: () => ({ available: true, products: [] }) });
  assert.equal(typeof win.AIH_VIEWS.tovaren.show, 'function', 'registered at load, not after the first product');
  assert.ok(!/products\.length > 0 && !S\.registered|registerIfNeeded/.test(FV), 'the old "register only with >= 1 product" gate is gone');
  const out = win.AIH_VIEWS.tovaren.show(); const txt = out.map(textOf).join(' ');
  assert.match(txt, /No product yet/); assert.match(txt, /house\.mjs factory/); assert.match(txt, /Nothing on this page is made up/);
  let kpis = 0; out.forEach((n) => walk(n, (x) => { if (hasClass(x, 'mc-kpi')) kpis++; })); assert.equal(kpis, 0, 'no KPI numbers without a product');
  const failing = await loadView({}); assert.equal(typeof failing.AIH_VIEWS.tovaren.show, 'function', 'registered even when the API fails');
});

test('the list API carries every gate (status only) for the lifecycle strip: real store and demo', async () => {
  const j = JSON.parse((await get(live, tokL, 'factory')).text); const a = j.products.find((x) => x.id === pa.id);
  assert.ok(Array.isArray(a.allGates) && a.allGates.length >= 10 && a.allGates.every((g) => typeof g.gate === 'string' && typeof g.status === 'string' && typeof g.state === 'string' && Object.keys(g).length === 4));
  assert.ok(a.allGates.some((g) => g.gate === 'build' && g.status === 'FAIL'));
  const d = JSON.parse((await get(demo, tokD, 'factory')).text); assert.ok(d.products.every((p) => p.allGates.length >= 10), 'demo cards get the gates of their detail');
});

const stub = (map, pending = []) => ({ id: 'prd-00000000', name: 'X', targets: ['web'], pending, allGates: Object.entries(map).map(([gate, status]) => ({ gate, status, state: status === 'NA' ? 'na' : 'mandatory' })) });
const ALL = ['requirements', 'architecture', 'environment', 'build', 'unit-tests', 'code-review', 'docs', 'security', 'visual-qa', 'design-review', 'package', 'checksums', 'release'];
const allOf = (st) => Object.fromEntries(ALL.map((g) => [g, st]));
test('lifecycle: 8 stages, sequential and consistent (no later failure before an earlier stage ran; waiting approval = lock; connectors neutral into failed / waiting / not run)', async () => {
  const win = await loadView({ factory: () => ({ available: true, products: [] }) }); const lc = (c) => win.AIH_FACTORY.lifecycle(c);
  const full = lc(stub(allOf('PASS'))); assert.equal(full.length, 8); assert.ok(full.every((s) => s.st === 'd')); assert.deepEqual(JSON.parse(JSON.stringify(full.map((s) => s.conn))), ['', 'cg', 'cg', 'cg', 'cg', 'cg', 'cg', 'cg']);
  // earlier gates ran, build failed: failed + neutral connector, later stages not run
  const f = lc(stub({ ...allOf('MISSING'), requirements: 'PASS', architecture: 'PASS', environment: 'PASS', 'code-review': 'PASS', 'design-review': 'PASS', build: 'FAIL' }));
  assert.equal(f[3].st, 'f'); assert.equal(f[3].conn, ''); assert.equal(f[3].ooo, false); assert.ok(f.slice(4).every((s) => s.st === 'n'));
  // a recorded FAIL is NEVER hidden: the design stage never ran, build failed -> still failed, the tooltip says that earlier stages did not run (M1a)
  const o = lc(stub({ ...allOf('MISSING'), requirements: 'PASS', build: 'FAIL' })); assert.equal(o[1].st, 'n'); assert.equal(o[3].st, 'f'); assert.equal(o[3].ooo, true);
  const o2 = lc(stub({ ...allOf('PASS'), requirements: 'MISSING', security: 'FAIL' })); assert.equal(o2[0].st, 'n'); assert.equal(o2[5].st, 'f');
  // BLOCKED is a stopping problem like FAIL (the same set as the blockers "Stops the handover") (M1c)
  const bl = lc(stub({ ...allOf('PASS'), environment: 'BLOCKED' })); assert.equal(bl[2].st, 'f'); assert.equal(bl[2].blocked, true);
  const bl2 = lc(stub({ ...allOf('PASS'), signing: 'BLOCKED', package: 'PASS' })); assert.equal(bl2[7].st, 'f');
  // an old server without allGates: only the lite gates are known; stages without data are UNKNOWN (never "not run"), a later FAIL is shown (M1b)
  const lite = lc({ id: 'prd-00000000', name: 'X', targets: ['web'], pending: [], gates: [{ gate: 'build', status: 'PASS' }, { gate: 'security', status: 'FAIL' }] });
  assert.equal(lite[0].st, 'unk'); assert.equal(lite[3].st, 'd'); assert.equal(lite[5].st, 'f'); assert.equal(lite[5].ooo, false, 'unknown stages never trigger the not-run note'); assert.ok(lite.every((s) => s.st !== 'n' || false) || lite.filter((s) => s.st === 'n').length === 0);
  // a waiting release approval = lock on the release stage, connector neutral
  const w = lc(stub({ ...allOf('PASS'), release: 'MISSING', package: 'PASS' }, [{ kind: 'release', title: 'R', id: 'A-1' }])); assert.equal(w[7].st, 'w'); assert.equal(w[7].icon, 'lock'); assert.equal(w[7].conn, '');
  // stale results = amber warning (not a lock), not a failure
  const st = lc(stub({ ...allOf('PASS'), 'unit-tests': 'STALE' })); assert.equal(st[4].st, 'w'); assert.equal(st[4].icon, 'warn');
  // a stage made only of "not needed" gates is skipped, a passed stage after it keeps a green connector
  const sk = lc(stub({ ...allOf('PASS'), 'design-review': 'NA', architecture: 'NA' })); assert.equal(sk[1].st, 'skip'); assert.equal(sk[2].st, 'd'); assert.equal(sk[2].conn, 'cg', 'a skipped stage does not break the green line');
  const only = lc(stub({ requirements: 'PASS', architecture: 'NA' })); assert.equal(only[1].st, 'skip');
  // property: the strip, the row tag, the KPI and the rail AGREE. Over many random products (a) a stage is failed iff the product has a live FAIL / BLOCKED gate, (b) a connector is green only between passed stages, never into failed / waiting / not-run,
  // (c) the rendered page: KPI "Failed or blocked gates" = the sum of failedOf, the red row tags = the products with such a gate, the red stage cells = the sum of failed stages
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648; const ST = ['PASS', 'FAIL', 'MISSING', 'STALE', 'UNVERIFIED', 'BLOCKED', 'NA'];
  const prods = []; let expF = 0, expTagged = 0;
  for (let i = 0; i < 60; i++) {
    const pend = rnd() < 0.3 ? [{ kind: ['plan', 'design', 'acceptance', 'release'][Math.floor(rnd() * 4)], title: 'T', id: 'A-' + i }] : [];
    const c = { ...stub(Object.fromEntries(ALL.map((g) => [g, ST[Math.floor(rnd() * ST.length)]])), pend), id: 'prd-' + String(i).padStart(8, '0'), name: 'P' + i, gates: [], blockers: [] }; prods.push(c);
    const s = lc(c); const hard = win.AIH_FACTORY.failedOf(c).length;
    assert.equal(s.some((x) => x.st === 'f'), hard > 0, 'strip red iff a FAIL/BLOCKED gate exists');
    s.forEach((x, k) => { if (x.conn === 'cg') assert.ok(x.st === 'd' && ['d', 'skip'].includes(s[k - 1].st)); if (['f', 'w', 'n', 'unk'].includes(x.st)) assert.equal(x.conn, ''); });
    expF += s.filter((x) => x.st === 'f').length; if (hard) expTagged++;
  }
  const failed = prods.reduce((n, c) => n + win.AIH_FACTORY.failedOf(c).length, 0);
  const w2 = await loadView({ factory: () => ({ available: true, products: prods }) }); const page = w2.AIH_VIEWS.tovaren.show();
  let redCells = 0, redTags = 0, blkTags = 0, kpiVal = null;
  page.forEach((n) => walk(n, (x) => { if (hasClass(x, 'mc-gate') && hasClass(x, 'f') && x.kids.length && x.kids[0].attrs && x.kids[0].attrs.role === 'img') redCells++; if (hasClass(x, 'mc-tag') && hasClass(x, 'r')) redTags++; if (hasClass(x, 'mc-tag') && hasClass(x, 'a') && /Gate blocked|Without a tool/.test(textOf(x))) blkTags++; if (hasClass(x, 'mc-kpi') && /^Failed gates/.test(textOf(x))) kpiVal = Number(textOf(x).split(' ').filter(Boolean)[ 'Failed gates'.split(' ').length ]); }));
  assert.equal(kpiVal, failed, 'KPI = number of FAIL/BLOCKED gates'); assert.equal(redTags + blkTags, expTagged, 'a red (failed) or amber (blocked) row tag for every product with such a gate and no other'); assert.equal(redCells, expF - 0, 'the red stage cells of the strip');
});

test('divisions: Android / Windows / iOS and macOS / Web / Microsoft 365 first, other targets after; the page renders divisions, one row per product, the rail and ONE primary button', async () => {
  const win = await loadView({}); const dv = win.AIH_FACTORY.divOf;
  assert.deepEqual(['android', 'windows', 'ios', 'macos', 'web', 'm365'].map((t) => dv({ targets: [t] })[1]), ['Android', 'Windows', 'iOS and macOS', 'iOS and macOS', 'Web', 'Microsoft 365']);
  assert.equal(dv({ targets: ['backend'] })[1], 'Backend'); assert.equal(dv({ targets: [] })[1], 'Other');
  const ctx = { demo: DD.demoFactory(), tt: { t: (k) => k } };
  const w2 = await loadView({ factory: () => FA.factoryList(ctx), 'factory-product': (q) => FA.factoryProduct(ctx, q.get('id')) });
  const page = w2.AIH_VIEWS.tovaren.show(); let rows = 0, pri = 0, cells = 0, aside = 0, labels = [];
  page.forEach((n) => walk(n, (x) => { if (hasClass(x, 'fa-pr')) rows++; if (/\bpri\b/.test(x.className)) pri++; if (hasClass(x, 'mc-gate') && hasClass(x, 'd') || hasClass(x, 'mc-gate')) cells++; if (x.tag === 'aside') aside++; if (hasClass(x, 'fa-dv')) labels.push(textOf(x)); }));
  assert.equal(rows, 2, 'both demo products'); assert.equal(cells, 16 + 7, '8 stage cells per product + 7 legend cells'); assert.equal(aside, 1); assert.equal(pri, 1, 'one primary button (Open approvals)');
  assert.ok(labels.some((l) => /Android/.test(l)) && labels.some((l) => /Web/.test(l)));
  const txt = page.map(textOf).join(' '); assert.match(txt, /Approvals waiting/); assert.match(txt, /Failed gates/); assert.match(txt, /Without a tool/); assert.match(txt, /Legend/);
});

test('factory.css: no orange outside the primary button / active nav; chip counters use the -ink tokens', () => {
  const css = readFileSync(join(REPO, 'dashboard', 'factory.css'), 'utf8');
  assert.ok(!/--mc-accent/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'factory.css never uses the accent colour');
  assert.match(css, /\.fa-cnt \{[^}]*var\(--mc-error-ink\)/);
});

test('Wave 3: gate labels are not doubled, the gate strip wrapper is a div, one header pattern, failures split from tool-less blocks, rail fallback uses the gate status', async () => {
  const ctx = { demo: DD.demoFactory(), tt: { t: (k) => k } };
  const w2 = await loadView({ factory: () => FA.factoryList(ctx), 'factory-product': (q) => FA.factoryProduct(ctx, q.get('id')) });
  const page = w2.AIH_VIEWS.tovaren.show(); const labels = []; let spanGates = 0, secs = []; 
  page.forEach((n) => walk(n, (x) => { if (hasClass(x, 'mc-gates') && x.tag === 'span') spanGates++; if (x.attrs && x.attrs.role === 'img' && x.attrs['aria-label']) labels.push(x.attrs['aria-label']); if (hasClass(x, 'mc-sec')) secs.push(textOf(x)); }));
  assert.ok(labels.length >= 16); assert.deepEqual(labels.filter((l) => /^(.+?): (.+?) \(\1: \2(;|\))/.test(l)), [], 'no "Requirements: Passed (Requirements: Passed)"'); assert.equal(spanGates, 0, 'div wrapper, not span, around the gate cells');
  assert.equal(secs.length, 1); assert.ok(!/Software factory/.test(secs[0]), 'the duplicate section label is gone');
  const src = readFileSync(join(REPO, 'dashboard', 'factory-view.js'), 'utf8');
  assert.match(src, /toolless = \(g\) => g\.status === 'BLOCKED' && g\.reason === 'tool-not-yet-available'/); assert.match(src, /\|\| stOf\(g\.status\)\[0\]/); assert.ok(!/stOf\('FAIL'\)\[0\]/.test(src));
  const demoList = JSON.parse(JSON.stringify(await FA.factoryList(ctx))); const withTool = demoList.products.flatMap((p) => p.allGates).filter((g) => g.reason === 'tool-not-yet-available');
  assert.ok(withTool.length >= 4, 'the demo has BLOCKED gates whose tool does not exist yet, they are counted apart');
});

test('polish: blocked has its own legend entry and icon, the no-tool count is amber and last, the KPI strip has section spacing', () => {
  const src = readFileSync(join(REPO, 'dashboard', 'factory-view.js'), 'utf8'); const css = readFileSync(join(REPO, 'dashboard', 'factory.css'), 'utf8');
  assert.match(src, /\['f bk', T\('Blocked'\), ico\('pause'\)\]/); assert.match(src, /s\.blocked \? ico\('pause'\) : ico\('x'\)/); assert.match(src, /noTool \? 'a' : null\]\]/);
  assert.match(css, /\.mc-gate\.bk \.cc \{ color: var\(--mc-warning-ink\)/); assert.match(css, /\.fa-root \.mc-kpis \{ margin-bottom: 28px; \}/); assert.ok(!/fa-rh em\.r/.test(css));
});
