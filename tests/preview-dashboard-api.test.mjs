// App preview in the Control Center (Extension 4, slice P1b / task B2): ticket -> /preview-frame, listing, owner review, approval detail
// (finding N1), demo read-only allow-list, dashboard CSP unchanged. Real server processes with a temporary HOME.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import http from 'node:http';
import { REPO, tempHome, baseEnv, NAV_HEADERS, tokenFromHtml } from './helpers.mjs';

const HOME = tempHome('aih-pvapi-');
const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(join(AIH, 'events'), { recursive: true });
writeFileSync(join(AIH, 'config.json'), JSON.stringify({ language: 'en' }));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const P = await import('../ai-house/lib/preview.mjs');
const DD = await import('../dashboard/demo-data.mjs');

const mock = (title, extra = '') => `<!doctype html><html lang="en"><head><title>${title}</title><style>body{background:#fff;color:#111}[data-theme=dark] body{background:#111;color:#eee}</style></head><body><h1>${title}</h1><p>MOCK-${extra}</p><button type="button">Go</button></body></html>`;
mkdirSync(join(HOME, 'work', 'a'), { recursive: true });
const product = S.productInit({ name: 'Portal', root: join(HOME, 'work', 'a') }).product;
const addP = (html, o = {}) => P.previewAdd({ productId: product.id, buf: Buffer.from(html), filename: 'm.html', screen: 'login', title: 'Login', themes: 'light,dark', ...o }).manifest;
const p1 = addP(mock('Login v1', 'one'), { review: true });
const p2 = addP(mock('Login v2', 'two'), { supersedes: p1.id, review: true });
const p3 = addP(mock('Orders', 'three'), { screen: 'orders', title: 'Orders', review: true });
// a plan approval bound to the product (security finding N1: the owner must see WHAT is approved)
S.setPlanInputs(product.id, { level: 'L3', ui: true, authDataPii: true });
const cmds = { tests: { argv: ['npm', 'test'], line: 'Run the automated tests' }, deploy: { argv: ['sh', '-c', 'echo custom'], line: 'Do something unusual' } };
S.setCommandsProposed(product.id, cmds);
const planAp = M.approvalRequest({ kind: 'plan', title: 'Plan Portal', reason: 'r', requestedBy: 'ceo', subject: { productId: product.id, planHash: S.hashPlan(S.getProduct(product.id)), commandsHash: S.hashCommands(cmds) } });

let live, demo, tokL, tokD;
const spawnSrv = (args, env) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), ...args, '--port', '0', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 10000);
  c.stdout.on('data', (d) => { buf += d; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve({ c, port: Number(m[1]) }); } }); c.stderr.on('data', (d) => { buf += d; });
});
const call = (srv, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: srv.port, path, method, headers: { Host: `127.0.0.1:${srv.port}`, ...headers } }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(ch).toString('utf8') })); });
  r.on('error', reject); if (body) r.write(body); r.end();
});
const J = (r) => JSON.parse(r.text);
before(async () => {
  live = await spawnSrv([], { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH });
  tokL = tokenFromHtml((await call(live, '/', { headers: NAV_HEADERS })).text);
  const dh = tempHome('aih-pvdemo-');
  demo = await spawnSrv(['--demo'], baseEnv(dh)); demo.home = dh;
  tokD = tokenFromHtml((await call(demo, '/', { headers: NAV_HEADERS })).text);
});
after(() => { live?.c.kill(); demo?.c.kill(); rmSync(HOME, { recursive: true, force: true }); if (demo?.home) rmSync(demo.home, { recursive: true, force: true }); });
const post = (srv, tok, path, obj, extra = {}) => call(srv, '/api/agents/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { 'X-AIH-Token': tok } : {}), ...extra }, body: JSON.stringify(obj) });
const strict = (srv) => ({ Origin: `http://127.0.0.1:${srv.port}`, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' });
const ticket = async (srv, tok, pid, theme = 'light', prod = product.id) => J(await post(srv, tok, 'preview-ticket', { product: prod, preview: pid, theme })).result?.ticket;

test('the dashboard CSP is unchanged and preview-view.js is served', async () => {
  const r = await call(live, '/', { headers: NAV_HEADERS });
  assert.equal(r.headers['content-security-policy'], "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  assert.equal(r.headers['x-frame-options'], 'DENY'); assert.ok(r.text.includes('/preview-view.js'));
  assert.equal((await call(live, '/preview-view.js')).status, 200);
});

test('ticket: needs the token; the frame answers with exactly previewHeaders(), applies the theme, and the ticket is single use', async () => {
  assert.equal((await post(live, null, 'preview-ticket', { product: product.id, preview: p1.id, theme: 'light' })).status, 403);
  assert.equal((await post(live, 'wrong', 'preview-ticket', { product: product.id, preview: p1.id, theme: 'light' })).status, 403);
  const t = await ticket(live, tokL, p2.id, 'dark'); assert.match(t, /^[a-f0-9]{64}$/);
  const f = await call(live, '/preview-frame/' + t); // no token on purpose: the iframe cannot send one
  assert.equal(f.status, 200);
  const want = P.previewHeaders(); for (const [k, v] of Object.entries(want)) assert.equal(f.headers[k.toLowerCase()], v, k);
  const extra = Object.keys(f.headers).filter((k) => !['connection', 'date', 'content-length', 'keep-alive', 'transfer-encoding', ...Object.keys(want).map((x) => x.toLowerCase())].includes(k)); assert.deepEqual(extra, [], 'no other headers');
  assert.match(f.text, /<html[^>]*data-theme="dark"/); assert.ok(f.text.includes('MOCK-two'));
  const again = await call(live, '/preview-frame/' + t);
  assert.equal(again.status, 404); assert.match(again.headers['content-type'], /^text\/plain/); assert.ok(!again.text.includes(HOME) && !/MOCK|sha|\//.test(again.text.replace('Preview not available / Náhľad nie je dostupný', '')));
  assert.equal((await call(live, '/preview-frame/' + 'a'.repeat(64))).status, 404);
  assert.equal((await call(live, '/preview-frame/..%2F..%2Fetc')).status, 404);
  assert.equal(J(await post(live, tokL, 'preview-ticket', { product: product.id, preview: 'p-999', theme: 'light' })).error, 'not found');
  assert.equal((await post(live, tokL, 'preview-ticket', { product: product.id, preview: p1.id, theme: 'neon' })).status, 400);
  assert.equal((await post(live, tokL, 'preview-ticket', { product: 'prd-00000000', preview: p1.id, theme: 'light' })).status, 404);
});

test('GET previews is token-gated, newest first, grouped by screen, with the products that have previews', async () => {
  assert.equal((await call(live, '/api/agents/previews')).status, 403);
  const j = J(await call(live, '/api/agents/previews?product=' + product.id, { headers: { 'X-AIH-Token': tokL } }));
  assert.equal(j.product, product.id); assert.equal(j.products[0].id, product.id); assert.equal(j.products[0].count, 3);
  const login = j.screens.find((g) => g.screen === 'login'); assert.deepEqual(login.items.map((x) => x.id), [p2.id, p1.id]); assert.equal(login.items[0].iteration, 2);
  assert.ok(j.screens.find((g) => g.screen === 'orders'));
  assert.ok(!JSON.stringify(j).includes(HOME), 'no filesystem paths');
  const none = J(await call(live, '/api/agents/previews?product=prd-ffffffff', { headers: { 'X-AIH-Token': tokL } })); assert.equal(none.product, product.id, 'unknown product falls back to the first one');
});

test('review: token + strictOk, comment required for a change, a decision is final; the linked design approval records decidedVia gui', async () => {
  const body = (verdict, comment, pid = p1.id) => ({ product: product.id, preview: pid, verdict, comment });
  assert.equal((await post(live, null, 'preview-review', body('approve'), strict(live))).status, 403);
  assert.equal((await post(live, tokL, 'preview-review', body('approve'))).status, 403, 'no Origin / Sec-Fetch-Site: not strict');
  assert.equal((await post(live, tokL, 'preview-review', body('approve'), { Origin: 'http://127.0.0.1:' + live.port })).status, 403, 'Origin alone is not enough');
  assert.equal(P.getPreview(product.id, p1.id).manifest.status, 'in-review');
  const noC = await post(live, tokL, 'preview-review', body('changes', '  '), strict(live)); assert.equal(noC.status, 400); assert.equal(J(noC).code, 'COMMENT_REQUIRED');
  assert.equal((await post(live, tokL, 'preview-review', body('maybe', 'x'), strict(live))).status, 400);
  const ch = await post(live, tokL, 'preview-review', body('changes', 'Bigger button'), strict(live)); assert.equal(ch.status, 200);
  assert.equal(J(ch).result.status, 'changes-requested'); assert.equal(J(ch).result.review.comment, 'Bigger button');
  const again = await post(live, tokL, 'preview-review', body('approve'), strict(live)); assert.equal(again.status, 409); assert.equal(J(again).code, 'ALREADY_DECIDED');
  const ok = await post(live, tokL, 'preview-review', body('approve', '', p2.id), strict(live)); assert.equal(ok.status, 200); assert.equal(J(ok).result.status, 'approved');
  const ap = M.getApproval(P.getPreview(product.id, p2.id).manifest.approvalId); assert.equal(ap.status, 'APPROVED'); assert.equal(ap.decidedVia, 'gui');
});

test('Approvals show WHAT is approved: decoded plan, command lines (standard / custom), changed-after-request warning; design approvals carry the preview link data', async () => {
  const d = J(await call(live, '/api/agents?fresh'));
  const r = d.approvals.requests.find((x) => x.id === planAp.id); assert.ok(r && r.detail, 'plan approval has detail');
  assert.equal(r.detail.kind, 'plan'); assert.equal(r.detail.level, 'L3'); assert.equal(r.detail.ui, true); assert.equal(r.detail.authDataPii, true); assert.equal(r.detail.product, 'Portal'); assert.equal(r.detail.matches, true);
  const byGate = Object.fromEntries(r.detail.commands.map((c) => [c.gate, c])); assert.equal(byGate.tests.line, 'Run the automated tests'); assert.deepEqual(byGate.tests.argv, ['npm', 'test']); assert.equal(byGate.deploy.standard, false);
  const dz = d.approvals.requests.find((x) => x.kind === 'design' && x.subject?.previewId === p3.id); assert.deepEqual(dz.detail, { kind: 'design', productId: product.id, previewId: p3.id, set: null, setLabel: null, screen: 'orders' });
  S.setPlanInputs(product.id, { level: 'L2' }); // the plan changes after the request
  assert.equal(J(await call(live, '/api/agents?days=29')).approvals.requests.find((x) => x.id === planAp.id).detail.matches, false) // another days value = another cache key;
});

test('demo: synthetic previews are served read-only through an explicit allow-list; the review answers "read only"; everything else stays refused', async () => {
  const j = J(await call(demo, '/api/agents/previews?product=prd-de000001', { headers: { 'X-AIH-Token': tokD } }));
  assert.equal(j.demo, true); assert.ok(j.products.length >= 2); const g = j.screens.find((x) => x.screen === 'login'); assert.equal(g.items.length, 2, 'one screen with an older iteration'); assert.ok(g.items[0].iteration > g.items[1].iteration);
  const pid = g.items[0].id; const t = await ticket(demo, tokD, pid, 'dark', j.product); assert.match(t, /^[a-f0-9]{64}$/);
  const f = await call(demo, '/preview-frame/' + t); assert.equal(f.status, 200);
  for (const [k, v] of Object.entries(P.previewHeaders())) assert.equal(f.headers[k.toLowerCase()], v, k);
  assert.match(f.text, /data-theme="dark"/); assert.match(f.text, /<style>/); assert.equal((await call(demo, '/preview-frame/' + t)).status, 404, 'single use in the demo too');
  assert.equal((await post(demo, tokD, 'preview-ticket', { product: 'prd-de000001', preview: 'p-001', theme: 'neon' })).status, 400);
  assert.equal((await post(demo, tokD, 'preview-ticket', { product: 'prd-de000001', preview: 'p-777', theme: 'light' })).status, 404);
  const rv = await post(demo, tokD, 'preview-review', { product: j.product, preview: pid, verdict: 'approve' }, strict(demo)); assert.equal(rv.status, 403); assert.equal(J(rv).code, 'DEMO');
  assert.equal((await post(demo, tokD, 'config', { patch: { mode: 'MAX' } }, strict(demo))).status, 403);
  assert.equal((await call(demo, '/api/agents/export', { headers: { 'X-AIH-Token': tokD } })).status, 403);
  const ap = J(await call(demo, '/api/agents')).approvals.requests; assert.equal(ap.find((x) => x.kind === 'plan')?.detail?.commands?.length, 2); assert.equal(ap.find((x) => x.kind === 'design')?.detail?.previewId, 'p-002');
});

test('demo mockups pass the real sanitiser (so they are valid examples for the designer)', () => {
  for (const p of DD.demoPreviews()) { const r = P.sanitizePreview(Buffer.from(p.html), 'html'); assert.deepEqual(r.errors, [], p.manifest.id); assert.ok(p.html.includes('[data-theme=dark]')); }
});

test('Approval detail (M3, L5): a long argv item is shown in full (<= 1000), a decided approval that did not lock the plan shows no locked data', async () => {
  mkdirSync(join(HOME, 'work', 'b'), { recursive: true });
  const pb = S.productInit({ name: 'Long', root: join(HOME, 'work', 'b') }).product; const long = 'x'.repeat(900);
  S.setPlanInputs(pb.id, { level: 'L2' }); const c2 = { tests: { argv: ['node', '-e', long], line: 'Run tests' } }; S.setCommandsProposed(pb.id, c2);
  const ap = M.approvalRequest({ kind: 'plan', title: 'Plan Long', reason: 'r', requestedBy: 'ceo', subject: { productId: pb.id, planHash: S.hashPlan(S.getProduct(pb.id)), commandsHash: S.hashCommands(c2) } });
  let d = J(await call(live, '/api/agents?fresh')).approvals.requests.find((x) => x.id === ap.id).detail;
  assert.equal(d.commands[0].argv[2].length, 900); assert.equal(d.commands[0].argvCut, 0);
  M.approvalDecide(ap.id, 'REJECTED', 'no', 'owner', { via: 'gui' });
  d = J(await call(live, '/api/agents?fresh')).approvals.requests.find((x) => x.id === ap.id).detail;
  assert.equal(S.getProduct(pb.id).lockedBy, null); assert.equal(d.kind, 'plan'); assert.deepEqual(d.commands[0].argv, ['node', '-e', long]);
  const src = readFileSync(join(REPO, 'dashboard', 'agenti.js'), 'utf8'); assert.match(src, /r\.status === 'PENDING' && \(r\.kind !== 'design' \|\| \(r\.detail && r\.detail\.stage === 'baseline'\)\)/, 'no generic Approve/Reject for design approvals, except a baseline approval (phase V, gui only)');
});

test('design sets: sets[] per product (newest first, pending count), ?set filter, _none = older designs, product param never falls to another app, design-product groups by set', async () => {
  const dir2 = join(HOME, 'work', 'sets-shop'); mkdirSync(dir2, { recursive: true });
  const prod2 = S.productInit({ name: 'Shop', root: dir2 }).product;
  const add2 = (id, html, o) => P.previewAdd({ productId: id, buf: Buffer.from(html), filename: 'm.html', screen: 'cart', title: 'Cart', ...o }).manifest;
  const s1 = add2(prod2.id, mock('Cart A', 'sa'), { session: 'AAAA-1111-xxxx', review: true });
  const s2 = add2(prod2.id, mock('Cart B', 'sb'), { session: 'BBBB-2222-yyyy', set: 'round-2', setLabel: 'Round 2' });
  const s2b = add2(prod2.id, mock('Cart B2', 'sb2'), { set: 'round-2', screen: 'pay', title: 'Pay' });
  const get = async (qs) => J(await call(live, '/api/agents/previews?' + qs, { headers: { 'X-AIH-Token': tokL } }));
  const j = await get('product=' + prod2.id);
  assert.equal(j.product, prod2.id); assert.deepEqual(j.sets.map((x) => x.id), ['round-2', 's-aaaa1111'], 'newest set first');
  assert.equal(j.sets[0].label, 'Round 2'); assert.equal(j.sets[0].count, 2); assert.equal(j.sets[0].pending, 0);
  assert.equal(j.sets[1].count, 1); assert.equal(j.sets[1].pending, 1); assert.equal(j.sets[1].session8, 'aaaa1111'); assert.equal(j.sets[1].label, null);
  assert.equal(j.set, 'round-2'); assert.deepEqual(j.screens.map((g) => g.screen).sort(), ['cart', 'pay']); assert.equal(j.screens.flatMap((g) => g.items).length, 2, 'only the chosen set');
  const it = j.screens.flatMap((g) => g.items).find((x) => x.id === s2.id); assert.equal(it.set, 'round-2'); assert.equal(it.setLabel, 'Round 2'); assert.equal(it.session, 'bbbb2222');
  const a = await get('product=' + prod2.id + '&set=s-aaaa1111'); assert.equal(a.set, 's-aaaa1111'); assert.deepEqual(a.screens.flatMap((g) => g.items).map((x) => x.id), [s1.id]);
  const bogus = await get('product=' + prod2.id + '&set=nope'); assert.equal(bogus.set, 'round-2', 'unknown set falls back to the newest set of THIS product');
  // old manifests (no set) of the first product form one "no set" group; the set param never crosses products
  const old = await get('product=' + product.id); assert.deepEqual(old.sets.map((x) => x.id), [null]); assert.equal(old.sets[0].count, 3); assert.equal(old.set, null); assert.equal(old.screens.flatMap((g) => g.items).length, 3);
  assert.equal(old.screens.flatMap((g) => g.items)[0].set, null);
  const cross = await get('product=' + product.id + '&set=round-2'); assert.equal(cross.product, product.id); assert.equal(cross.screens.flatMap((g) => g.items).length, 3);
  const none = await get('product=' + product.id + '&set=_none'); assert.equal(none.set, null); assert.equal(none.screens.flatMap((g) => g.items).length, 3);
  assert.ok(!JSON.stringify(j).includes(HOME));
  // the design overview lists previews with their set (concepts + mockups of the Design Studio)
  const dp = J(await call(live, '/api/agents/design-product?id=' + prod2.id, { headers: { 'X-AIH-Token': tokL } }));
  if (dp.previews) { const m = dp.previews.mockups; assert.ok(m.some((x) => x.set === 'round-2' && x.setLabel === 'Round 2'), 'mockups carry set + label'); assert.ok(m.some((x) => x.set === 's-aaaa1111' && x.session8 === 'aaaa1111')); }
  void s2b;
});

test('preview-review-set: token + strictOk, validation, happy path decides the whole set once, a repeat is 409, audit carries the batchId; demo is 403', async () => {
  mkdirSync(join(HOME, 'work', 'setapp'), { recursive: true });
  const prod = S.productInit({ name: 'SetApp', root: join(HOME, 'work', 'setapp') }).product;
  const mk = (i) => P.previewAdd({ productId: prod.id, buf: Buffer.from(mock('Set ' + i, 'set' + i)), filename: 'm.html', screen: 'scr' + i, title: 'S' + i, themes: 'light,dark', review: true, set: 'mail-set' }).manifest;
  const ms = [mk(1), mk(2), mk(3)]; const ids = ms.map((m) => m.id);
  const body = (o = {}) => ({ product: prod.id, set: 'mail-set', verdict: 'approve', comment: '', expect: ids, ...o });
  assert.equal((await post(live, null, 'preview-review-set', body(), strict(live))).status, 403, 'no token');
  assert.equal((await post(live, tokL, 'preview-review-set', body())).status, 403, 'no Origin / Sec-Fetch-Site: not strictOk');
  assert.equal((await post(live, tokL, 'preview-review-set', body(), { Origin: 'http://127.0.0.1:' + live.port })).status, 403, 'Origin alone is not enough');
  for (const [o, code] of [[{ verdict: 'maybe' }, 'INVALID_VERDICT'], [{ expect: [] }, 'INVALID_EXPECT'], [{ expect: ['x1'] }, 'INVALID_EXPECT'], [{ expect: [ids[0], ids[0]] }, 'INVALID_EXPECT'], [{ expect: 'p-001' }, 'INVALID_EXPECT'], [{ verdict: 'changes', comment: ' ' }, 'COMMENT_REQUIRED'], [{ set: 'Bad Set' }, 'INVALID_SET'], [{ product: 'nope' }, 'INVALID_PRODUCT']]) {
    const r = await post(live, tokL, 'preview-review-set', body(o), strict(live)); assert.equal(r.status, 400, JSON.stringify(o)); assert.equal(J(r).code, code);
  }
  for (const m of ms) assert.equal(M.getApproval(m.approvalId).status, 'PENDING', 'nothing decided so far');
  const stale = await post(live, tokL, 'preview-review-set', body({ expect: ids.slice(0, 2) }), strict(live)); assert.equal(stale.status, 409); assert.equal(J(stale).code, 'SET_CHANGED');
  const sets = J(await call(live, '/api/agents/previews?product=' + prod.id + '&set=mail-set', { headers: { 'X-AIH-Token': tokL } })).sets; assert.equal(sets[0].decidable, 3);
  // per-picture decidable flag: a changed file is reported (reason bytes) so the view leaves it out of `expect`
  const lst = (await call(live, '/api/agents/previews?product=' + prod.id + '&set=mail-set', { headers: { 'X-AIH-Token': tokL } })); const flat = () => J(lst).screens.flatMap((g) => g.items);
  assert.ok(flat().every((x) => x.decidable === true && x.reason === null));
  const ok = await post(live, tokL, 'preview-review-set', body(), strict(live)); assert.equal(ok.status, 200);
  const res = J(ok).result; assert.equal(res.decided, 3); assert.equal(res.results.length, 3); assert.ok(res.batchId);
  for (const m of ms) { assert.equal(M.getApproval(m.approvalId).status, 'APPROVED'); assert.equal(M.getApproval(m.approvalId).decidedVia, 'gui'); assert.equal(P.getPreview(prod.id, m.id).manifest.status, 'approved'); }
  const again = await post(live, tokL, 'preview-review-set', body(), strict(live)); assert.equal(again.status, 409); assert.equal(J(again).code, 'SET_CHANGED');
  const lines = readFileSync(join(AIH, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const src = lines.filter((l) => l.action === 'preview.review.source' && l.batchId === res.batchId); assert.equal(src.length, 3); assert.ok(src.every((l) => l.origin && l.secFetchSite === 'same-origin'));
  assert.equal(lines.filter((l) => l.action === 'approval.decide' && l.batchId === res.batchId).length, 3);
  // demo
  const dr = await post(demo, tokD, 'preview-review-set', body(), strict(demo)); assert.equal(dr.status, 403, 'the demo server refuses every POST outside its allow-list');
  const { previewReviewSetAction, setDemo } = await import('../dashboard/agents-api.mjs'); setDemo(true, {}); await assert.rejects(() => previewReviewSetAction(body(), { strictOk: true }), (e) => e.status === 403 && e.code === 'DEMO'); setDemo(false, null);
});
