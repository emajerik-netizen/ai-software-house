// Control Center "Design Studio" (Extension 5 / E3): GET /api/agents/design and /design-product?id=&days=, token gate, read-only, demo data (measured vs AI parts, findings, DoD),
// real store (a product with a design block), no path leaks, the view file's safety rules, the navigation sub-views and the shell wiring. Real server processes with a temporary HOME.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { REPO, tempHome, baseEnv, NAV_HEADERS, tokenFromHtml } from './helpers.mjs';

const HOME = tempHome('aih-dsg-'); const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(join(AIH, 'events'), { recursive: true }); writeFileSync(join(AIH, 'config.json'), JSON.stringify({ language: 'en' }));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const D = await import('../ai-house/lib/design.mjs');
const work = join(HOME, 'work', 'a'); mkdirSync(join(work, 'design'), { recursive: true }); mkdirSync(join(HOME, 'work', 'b'), { recursive: true });
const pa = S.productInit({ name: 'Portal', root: work, projectKey: 'demo/dsg', targets: ['web'], level: 'L2' }).product;
const pn = S.productInit({ name: 'Plain', root: join(HOME, 'work', 'b'), projectKey: 'demo/plain', targets: ['web'], level: 'L2' }).product; // no design block
D.designInit(pa.id, { platforms: ['web'] });

let live, demo, empty, tokL, tokD, tokE, emptyHome;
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
const json = async (srv, tok, path) => JSON.parse((await get(srv, tok, path)).text);
before(async () => {
  live = await spawnSrv([], { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH }); tokL = tokenFromHtml((await call(live, '/', { headers: NAV_HEADERS })).text);
  const dh = tempHome('aih-dsgdemo-'); demo = await spawnSrv(['--demo'], baseEnv(dh)); demo.home = dh; tokD = tokenFromHtml((await call(demo, '/', { headers: NAV_HEADERS })).text);
  emptyHome = tempHome('aih-dsgempty-'); mkdirSync(join(emptyHome, '.claude', 'ai-house', 'events'), { recursive: true });
  empty = await spawnSrv([], { ...baseEnv(emptyHome), AI_HOUSE_ROOT: join(emptyHome, '.claude', 'ai-house') }); tokE = tokenFromHtml((await call(empty, '/', { headers: NAV_HEADERS })).text);
});
after(() => { live?.c.kill(); demo?.c.kill(); empty?.c.kill(); rmSync(HOME, { recursive: true, force: true }); rmSync(emptyHome, { recursive: true, force: true }); if (demo?.home) rmSync(demo.home, { recursive: true, force: true }); });

test('static files are served, the page loads them after agenti.js, the CSP is unchanged', async () => {
  const r = await call(live, '/', { headers: NAV_HEADERS });
  assert.ok(r.text.indexOf('/agenti.js') < r.text.indexOf('/design-view.js') && r.text.includes('/design.css'));
  assert.equal(r.headers['content-security-policy'], "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  assert.equal((await call(live, '/design-view.js')).status, 200); assert.equal((await call(live, '/design.css')).status, 200);
});

test('both routes need the token; POST is not accepted', async () => {
  for (const p of ['design', 'design-product?id=' + pa.id]) { assert.equal((await get(live, null, p)).status, 403, p); assert.equal((await get(live, 'wrong', p)).status, 403, p); }
  const r = await call(live, '/api/agents/design', { method: 'POST', headers: { 'X-AIH-Token': tokL, 'Content-Type': 'application/json' }, body: '{}' });
  assert.ok(r.status >= 400, 'design has no write action');
});

test('no design project: an empty list; a product without a design block is not listed', async () => {
  assert.deepEqual((await json(empty, tokE, 'design')).products, []);
  const j = await json(live, tokL, 'design'); assert.deepEqual(j.products.map((p) => p.id), [pa.id]);
  assert.equal((await get(live, tokL, 'design-product?id=' + pn.id)).status, 404);
});

test('real store: card + detail shapes, honest empty state (DQS incomplete, dash not 0), no absolute path or nonce', async () => {
  const c = (await json(live, tokL, 'design')).products[0];
  assert.equal(c.name, 'Portal'); assert.equal(c.designPhase, 'discovery'); assert.equal(c.dqs.blended.complete, false); assert.equal(c.dqs.measured.value, null); assert.equal(c.dqs.assessed.value, null);
  assert.deepEqual(c.gates.map((g) => g.gate), ['design-direction', 'accessibility', 'design-quality']);
  const r = await get(live, tokL, 'design-product?id=' + pa.id + '&days=7'); const d = JSON.parse(r.text);
  assert.equal(d.dod.length, 15); assert.equal(d.dqsFull.categories.length, 7); assert.ok(d.checks.some((x) => x.status === 'notrun' && x.hint === 'phase-v'), 'browser checks wait for phase V');
  assert.ok(d.gates.every((g) => g.status !== 'PASS')); assert.ok(d.gates.some((g) => g.text), 'a plain-language reason');
  assert.equal(d.utilisation.days, 7); assert.ok(d.utilisation.agents.every((a) => a.tokens === null || typeof a.tokens === 'number'));
  assert.ok(!r.text.includes(HOME) && !r.text.includes(work) && !/nonce/i.test(r.text), 'nothing from the file system leaks');
});

test('bad ids and days: 400 / 404, days outside the allow-list fall back to 30', async () => {
  for (const id of ['x', '../etc', 'prd-zzzzzzzz', 'prd-1234567']) assert.equal((await get(live, tokL, 'design-product?id=' + encodeURIComponent(id))).status, 400, id);
  assert.equal((await get(live, tokL, 'design-product?id=prd-00000000')).status, 404);
  assert.equal((await json(live, tokL, 'design-product?id=' + pa.id + '&days=99999')).utilisation.days, 30);
});

test('demo: two design projects, measured and AI parts kept apart, 15 DoD lines, findings with evidence, utilisation from the log, phase V hints', async () => {
  const j = await json(demo, tokD, 'design'); assert.equal(j.demo, true); assert.equal(j.products.length, 2);
  const p = j.products[0]; assert.equal(p.dqs.measured.value, 75); assert.equal(p.dqs.assessed.value, 68.1); assert.equal(p.dqs.blended.value, 70.1); assert.equal(p.dqs.meetsThreshold, false);
  assert.equal(j.products[1].dqs.blended.complete, false); assert.equal(j.products[1].dqs.blended.value, null);
  const d = await json(demo, tokD, 'design-product?id=' + p.id);
  assert.equal(d.dod.length, 15); assert.deepEqual(d.dodSummary, { pass: 7, fail: 4, blocked: 3, na: 1 }); assert.equal(d.dod.filter((x) => x.status === 'PASS').length, 7);
  assert.equal(d.findingList.length, 4); assert.deepEqual(d.findingList.map((f) => f.status).sort(), ['open', 'open', 'resolved', 'unverified']);
  assert.ok(d.findingList.some((f) => f.evidence.previewId === 'p-002') && d.findingList.some((f) => f.evidence.file) && d.findingList.some((f) => f.evidence.recId));
  assert.equal(d.findings.openCritical, 1); assert.equal(d.gates.find((g) => g.gate === 'design-quality').status, 'FAIL');
  assert.ok(d.checks.filter((c) => c.status === 'notrun').every((c) => c.hint === 'phase-v' || c.category === 'a11y'));
  const ui = d.utilisation.agents.find((a) => a.agent === 'ui-designer'); assert.equal(ui.runs, 3); assert.ok(ui.tokens > 0); assert.equal(d.utilisation.quality.tokens, 'MEASURED'); assert.equal(d.utilisation.events.quality.concepts, 'DERIVED');
  assert.ok(d.utilisation.agents.every((a) => a.runs === null || a.tokens === null || a.tokens >= 0));
  assert.equal((await get(demo, tokD, 'design-product?id=prd-de0000ff')).status, 404);
});

test('demo mode stays read-only: only the two GET routes are allowed', async () => {
  const r = await call(demo, '/api/agents/design', { method: 'POST', headers: { 'X-AIH-Token': tokD, 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(r.status, 403);
});

test('view safety: text nodes only (no HTML strings), no inline handlers, no network but the two routes, no write calls', () => {
  const src = readFileSync(join(REPO, 'dashboard', 'design-view.js'), 'utf8');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|document\.write|eval\(|new Function|outerHTML/.test(src));
  assert.ok(!/method:\s*'(POST|PUT|DELETE)'/.test(src), 'read-only view');
  assert.deepEqual([...src.matchAll(/api\('([a-z-]+)/g)].map((m) => m[1]).sort(), ['design', 'design-product']);
  assert.ok(!/setAttribute\('style'|\bstyle:/.test(src), 'no inline style attributes (CSP)');
  const css = readFileSync(join(REPO, 'dashboard', 'design.css'), 'utf8');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'only tokens, no colour literals'); assert.ok(css.includes('forced-colors') && css.includes('max-width: 720px'));
});

test('navigation model: the Design Studio has the five sub-views, simple mode only Overview / Previews / Findings', () => {
  const ctx = vm.createContext({ window: {} }); vm.runInContext(readFileSync(join(REPO, 'dashboard', 'mc', 'nav-model.js'), 'utf8'), ctx);
  const it = ctx.window.AIH_NAV.table((s) => s).byRoute['tvorba/dizajn'];
  assert.deepEqual([...it.views.map((v) => v.id)], ['prehlad', 'nahlady', 'nalezy', 'kvalita', 'porovnanie']);
  assert.deepEqual([...it.views.filter((v) => v.simple).map((v) => v.id)], ['prehlad', 'nahlady', 'nalezy']);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.window.AIH_NAV.resolve({ hash: '#tvorba/dizajn/kvalita', search: '' }, ctx.window.AIH_NAV.table((s) => s)))), { route: 'tvorba/dizajn', view: 'kvalita', redirected: false });
});

test('comparison hook: design-view hands the Comparison sub-view to compare-view.js and carries no picture itself; every UI word has a Slovak entry', () => {
  const src = readFileSync(join(REPO, 'dashboard', 'design-view.js'), 'utf8'); const SK = JSON.parse(readFileSync(join(REPO, 'dashboard', 'i18n', 'sk.json'), 'utf8'));
  const cmp = src.slice(src.indexOf('function renderCompare'), src.indexOf('// ---------------------------------------------------------------- routing'));
  assert.ok(cmp.includes('AIH_COMPARE') && !/<img|createElement\('img'\)|'img'/.test(cmp));
  const missing = [...src.matchAll(/\bT\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'")).filter((k) => !(k in SK)); assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------- Mission Control v2 / WP-D2: DQS split + concept 07 rules
test('DQS split: measured / AI estimate / not run counts (never merged into one number); in the list, the detail and the demo', async () => {
  const { dqsSplit } = await import('../dashboard/design-api.mjs');
  assert.deepEqual(dqsSplit([{ measured: { value: 100 }, assessed: { rating: null } }, { measured: { value: null }, assessed: { rating: 4 } }, { measured: { value: 50 }, assessed: { rating: 3 } }, { measured: { value: null }, assessed: { rating: null } }]), { total: 4, measured: 2, ai: 2, notRun: 1 });
  assert.deepEqual(dqsSplit(null), { total: 0, measured: 0, ai: 0, notRun: 0 });
  const l = await json(live, tokL, 'design'); const sp = l.products[0].dqs.split; assert.equal(sp.total, 7); assert.equal(sp.measured + sp.ai + sp.notRun >= 7, true, 'counted per category'); assert.ok(sp.notRun >= 0 && Number.isInteger(sp.ai));
  const dd = await json(live, tokL, 'design-product?id=' + pa.id); assert.deepEqual(dd.dqsFull.split, dqsSplit(dd.dqsFull.categories));
  const dl = await json(demo, tokD, 'design'); const portal = dl.products.find((p) => p.name.startsWith('Customer')); assert.deepEqual(portal.dqs.split, { total: 7, measured: 2, ai: 6, notRun: 1 }, 'the portal demo: 6 AI estimates, 2 measured, 1 not run');
});
test('design-view.js (concept 07): three DQS groups, AI on a 1-5 scale with ODHAD, no overall number on the Overview, NAVRH tag, ONE primary button, no orange chips', () => {
  const dv = readFileSync(join(REPO, 'dashboard', 'design-view.js'), 'utf8'); const css = readFileSync(join(REPO, 'dashboard', 'design.css'), 'utf8');
  assert.match(dv, /function dqsCard\(d\)/); assert.match(dv, /T\('ESTIMATE'\)/); assert.match(dv, /T\('NOT RUN'\)/); assert.match(dv, /' \/ 5'/);
  const overview = dv.slice(dv.indexOf('function dqsCard'), dv.indexOf('function findingsBlock') > dv.indexOf('function dqsCard') ? dv.indexOf('function findingsBlock') : undefined);
  assert.ok(!/blended\.value|score\(b\.value\)|of 100/.test(overview), 'the Overview card shows no overall score');
  const body = dv.slice(dv.indexOf('function renderOverview'), dv.indexOf('// ---------------------------------------------------------------- Findings')); assert.match(body, /dqsCard\(d\)/); assert.ok(!/dqsBlock\(d\)/.test(body), 'the combined DERIVED block is only in the advanced Quality tab');
  assert.equal((dv.match(/mc-btn pri/g) || []).length, 1, 'one primary action: the owner decision'); assert.match(dv, /mc-tag nv/);
  assert.ok(!/chip\([^)]*'ac'/.test(dv), 'no accent (orange) chips');
  assert.ok(!/--mc-accent/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'design.css never uses the accent colour');
  assert.match(css, /\.ds-badge \{[^}]*var\(--mc-error-ink\)/);
  assert.ok(!/\bcard\(\) \? .*real/i.test(dv), 'no "real" cards are created on the Overview (real screenshots live in the Comparison)');
});

test('Wave 3 (design 07): project cards carry one colour chip at most, a red gate turns its measured bar neutral and shows the reason, steps have 16 px padding, dimmed results use colour not opacity', () => {
  const dv = readFileSync(join(REPO, 'dashboard', 'design-view.js'), 'utf8'); const css = readFileSync(join(REPO, 'dashboard', 'design.css'), 'utf8');
  const card = dv.slice(dv.indexOf('function projectCard'), dv.indexOf('function steps(d)')); assert.equal((card.match(/\bchip\(/g) || []).length, 2, 'two chip() call sites, mutually exclusive (error / open findings)');
  assert.ok(!/chip\([^)]*'da'/.test(card), 'no phase chip'); assert.match(card, /TP\('1 design gate failed', '\{0\} design gates failed'/);
  assert.match(dv, /CAT_GATE = \{ a11y: 'accessibility' \}/); assert.match(dv, /hard \? 'n' : 'g'/); assert.match(css, /\.ds-dqg \.mc-bar > i\.n \{ background: var\(--mc-text-3\)/);
  assert.match(css, /\.ds-root \.ds-steps \{[^}]*padding: 16px;/); assert.ok(!/\.ds-res td, \.ds-res th \{ opacity/.test(css));
});

test('Design Studio sections: app tabs + app in the URL + per-tab storage, Previews pinned to the studio app, design sets, no innerHTML, Slovak texts', () => {
  const dv = readFileSync(join(REPO, 'dashboard', 'design-view.js'), 'utf8'); const pv = readFileSync(join(REPO, 'dashboard', 'preview-view.js'), 'utf8'); const SK = JSON.parse(readFileSync(join(REPO, 'dashboard', 'i18n', 'sk.json'), 'utf8'));
  assert.match(dv, /'#tvorba\/dizajn\/' \+ S\.view \+ '\/' \+ S\.sel/, 'the URL carries view and app');
  assert.match(dv, /appFromHash/); assert.match(dv, /sessionStorage\.(get|set)Item\(APP_KEY/); assert.ok(!/localStorage/.test(dv), 'per tab, not shared between windows');
  assert.match(dv, /pvRoot\.parentNode === content/, 'the live preview root is never re-attached (a re-attached iframe reloads a used one-time ticket: 404)');
  assert.match(dv, /'aria-pressed': String\(p\.id === S\.sel\)/, 'app tabs are toggle buttons'); assert.match(dv, /list\.length > 8/, 'many apps fall back to a select');
  assert.match(dv, /AIH_PREVIEW\.setProduct/); assert.match(dv, /AIH_PREVIEW\.open = /);
  assert.match(pv, /setProduct\(id, name\)/); assert.match(pv, /if \(S\.pin\) product = S\.pin/, 'a pinned preview view never asks for another app');
  assert.match(pv, /S\.pin && j\.product !== S\.pin/, 'another app is never shown instead of the pinned one'); assert.match(pv, /renderSets/);
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML/.test(pv + dv));
  for (const k of ['Design sets', 'Older designs', 'Applications']) assert.ok(SK[k], k);
  assert.equal(SK['Older designs'], 'Staršie návrhy'); assert.equal(SK['Design sets'], 'Sady návrhov');
  const nav = readFileSync(join(REPO, 'dashboard', 'mc', 'nav-model.js'), 'utf8'); assert.match(nav, /ROUTE_RE = .*\{0,40\}/);
});
