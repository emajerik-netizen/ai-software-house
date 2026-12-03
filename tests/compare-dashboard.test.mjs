// Control Center "Comparison" workspace (Extension 5, phase V UI): GET /api/agents/design-compare (data) and /api/agents/preview-image (PNG bytes), token gate, read-only, provenance,
// baseline states, the stored diff, the Approvals detail of a baseline approval and its GUI decision, demo mode (synthetic pictures, read-only) and the view file's safety rules.
// Real server processes with a temporary HOME; the store is seeded through the real libraries (captureArtifactAdd, baselineRequest, visualDiff).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, statSync, renameSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { REPO, tempHome, baseEnv, NAV_HEADERS, tokenFromHtml } from './helpers.mjs';

const HOME = tempHome('aih-cmp-'); const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(join(AIH, 'events'), { recursive: true }); writeFileSync(join(AIH, 'config.json'), JSON.stringify({ language: 'en' }));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const D = await import('../ai-house/lib/design.mjs');
const P = await import('../ai-house/lib/preview.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const V = await import('../ai-house/lib/visual-capture.mjs');
const PNG = await import('../ai-house/lib/png-diff.mjs');
const work = join(HOME, 'work', 'a'); mkdirSync(join(work, 'design'), { recursive: true }); mkdirSync(join(HOME, 'work', 'b'), { recursive: true });
const pa = S.productInit({ name: 'Portal', root: work, projectKey: 'demo/cmp', targets: ['web'], level: 'L2' }).product;
const pn = S.productInit({ name: 'Plain', root: join(HOME, 'work', 'b'), projectKey: 'demo/plain2', targets: ['web'], level: 'L2' }).product; // no design block
D.designInit(pa.id, { platforms: ['web'] });

const picture = (w, h, seed) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) { const x = i % w; const y = (i / w) | 0; const v = (x * 3 + y * 5 + seed * 40) % 256; data.set([v, 255 - v, (seed * 70) % 256, 255], i * 4); } return data; };
const pngOf = (w, h, seed) => PNG.encodePng({ width: w, height: h, data: picture(w, h, seed) });
const capture = (extra = {}) => ({ tool: 'house.mjs visual capture', engine: 'playwright', toolVersion: '1.99.0', browser: 'Chromium 141.0.1', url: 'http://127.0.0.1:4599/app', viewport: { width: 64, height: 48 }, dpr: 1, theme: 'light', locale: 'en', state: 'default', fixture: 'demo-data', capturedAt: new Date().toISOString(), env: { os: 'linux', browserMajor: 141 }, mode: 'playwright', ...extra });
const shot = (buf, o = {}) => P.captureArtifactAdd({ productId: pa.id, buf, artifact: 'screenshot', screen: 'Home', title: 'Home', capture: capture(o.capture), supersedes: o.supersedes }).manifest;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const decideGui = (id, d = 'APPROVED') => M.approvalDecide(id, d, 'ok', 'owner', { via: 'gui' });

// seed: Home light 64px v1 (approved baseline) -> v2 (differs, supersedes v1) + a stored diff; Home dark 64px (baseline pending); a mockup PNG; an HTML mockup (not a picture)
const v1 = shot(pngOf(64, 48, 1)); decideGui(V.baselineRequest(pa.id, { preview: v1.id }).approvalId);
const v2 = shot(pngOf(64, 48, 2), { supersedes: v1.id });
const dk = shot(pngOf(64, 48, 3), { capture: { theme: 'dark' } }); const pendingReq = V.baselineRequest(pa.id, { preview: dk.id });
const vd = V.visualDiff(pa.id, { screen: 'Home', theme: 'light' });
const mockPng = P.previewAdd({ productId: pa.id, buf: pngOf(64, 48, 5), filename: 'mock.png', screen: 'Home', title: 'Home design' }).manifest;
const mockHtml = P.previewAdd({ productId: pa.id, buf: Buffer.from('<!doctype html><html><body><p>Hi</p></body></html>'), filename: 'x.html', screen: 'Landing', title: 'Landing design' }).manifest;

let live, demo, tokL, tokD;
const spawnSrv = (args, env) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), ...args, '--port', '0', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 15000);
  c.stdout.on('data', (d) => { buf += d; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve({ c, port: Number(m[1]) }); } }); c.stderr.on('data', (d) => { buf += d; });
});
const call = (srv, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: srv.port, path, method, headers: { Host: `127.0.0.1:${srv.port}`, ...headers } }, (res) => { const ch = []; res.on('data', (c) => ch.push(c)); res.on('end', () => { const buf = Buffer.concat(ch); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8') }); }); });
  r.on('error', reject); if (body) r.write(body); r.end();
});
const get = (srv, tok, path) => call(srv, '/api/agents/' + path, { headers: tok ? { 'X-AIH-Token': tok } : {} });
const json = async (srv, tok, path) => JSON.parse((await get(srv, tok, path)).text);
const img = (srv, tok, pid, id) => get(srv, tok, 'preview-image?product=' + encodeURIComponent(pid) + '&preview=' + encodeURIComponent(id));
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
before(async () => {
  live = await spawnSrv([], { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH }); tokL = tokenFromHtml((await call(live, '/', { headers: NAV_HEADERS })).text);
  const dh = tempHome('aih-cmpdemo-'); demo = await spawnSrv(['--demo'], baseEnv(dh)); demo.home = dh; tokD = tokenFromHtml((await call(demo, '/', { headers: NAV_HEADERS })).text);
});
after(() => { live?.c.kill(); demo?.c.kill(); rmSync(HOME, { recursive: true, force: true }); if (demo?.home) rmSync(demo.home, { recursive: true, force: true }); });

test('the view file is served, loaded before design-view.js, and the CSP is unchanged (img-src data: only)', async () => {
  const r = await call(live, '/', { headers: NAV_HEADERS });
  assert.ok(r.text.indexOf('/agenti.js') < r.text.indexOf('/compare-view.js') && r.text.indexOf('/compare-view.js') < r.text.indexOf('/design-view.js'));
  assert.equal((await call(live, '/compare-view.js')).status, 200);
  assert.equal(r.headers['content-security-policy'], "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
});

test('design-compare: token gate, read-only, id checks, a product without a design block is 404', async () => {
  const q = 'design-compare?id=' + pa.id;
  assert.equal((await get(live, null, q)).status, 403); assert.equal((await get(live, 'wrong', q)).status, 403);
  assert.ok((await call(live, '/api/agents/design-compare', { method: 'POST', headers: { 'X-AIH-Token': tokL, 'Content-Type': 'application/json' }, body: '{}' })).status >= 400);
  for (const id of ['x', '../etc', 'prd-zzzzzzzz']) assert.equal((await get(live, tokL, 'design-compare?id=' + encodeURIComponent(id))).status, 400, id);
  assert.equal((await get(live, tokL, 'design-compare?id=prd-00000000')).status, 404);
  assert.equal((await get(live, tokL, 'design-compare?id=' + pn.id)).status, 404);
});

test('design-compare real data: screens, provenance of the real capture, version chain, baseline states, the stored diff, mockups; no path, url or nonce leaves', async () => {
  const r = await get(live, tokL, 'design-compare?id=' + pa.id); const j = JSON.parse(r.text);
  assert.equal(j.demo, false); assert.equal(j.baselineKnown, true);
  const home = j.screens.find((s) => s.screen === 'Home'); assert.ok(home);
  const c1 = home.captures.find((c) => c.id === v1.id); const c2 = home.captures.find((c) => c.id === v2.id); const cd = home.captures.find((c) => c.id === dk.id);
  assert.equal(c1.baseline, 'approved'); assert.equal(c2.baseline, 'none'); assert.equal(cd.baseline, 'pending'); assert.equal(cd.baselineApprovalId, pendingReq.approvalId);
  assert.equal(c2.supersedes, v1.id); assert.equal(c1.supersededBy, v2.id); assert.equal(c2.iteration, 2); assert.equal(c1.sha256, v1.sha256);
  assert.deepEqual([c2.provenance.engine, c2.provenance.browser, c2.provenance.fixture, c2.provenance.viewport, c2.provenance.theme], ['playwright', 'Chromium 141.0.1', 'demo-data', { width: 64, height: 48 }, 'light']);
  assert.equal(cd.theme, 'dark');
  assert.equal(home.diffs.length, 1); const d = home.diffs[0]; assert.equal(d.baseline, v1.id); assert.equal(d.candidate, v2.id); assert.equal(d.verdict, 'fail'); assert.ok(d.ratioPct > 0 && d.thresholdPct === 0.1 && d.regions.length >= 1); assert.equal(d.id, vd.results[0].diffPreviewId);
  const mk = home.mockups.find((m) => m.id === mockPng.id); assert.equal(mk.png, true);
  const land = j.screens.find((s) => s.screen === 'Landing'); assert.equal(land.mockups[0].png, false, 'an HTML mockup cannot be laid over a screenshot'); assert.equal(land.captures.length, 0);
  assert.ok(!r.text.includes(HOME) && !r.text.includes(work) && !/nonce/i.test(r.text) && !r.text.includes('127.0.0.1:4599'), 'nothing from the file system or the capture url leaks');
});

test('preview-image: token gate, PNG bytes of a screenshot and of a PNG mockup, sha equals the record, headers', async () => {
  const q = (id) => 'preview-image?product=' + pa.id + '&preview=' + id;
  assert.equal((await get(live, null, q(v1.id))).status, 403); assert.equal((await get(live, 'wrong', q(v1.id))).status, 403);
  for (const m of [v1, v2, mockPng]) {
    const r = await get(live, tokL, q(m.id)); assert.equal(r.status, 200, m.id);
    assert.equal(r.headers['content-type'], 'image/png'); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.ok(r.buf.subarray(0, 8).equals(PNG_MAGIC));
    assert.equal(sha(r.buf), m.sha256); assert.equal(r.headers.etag, '"' + m.sha256 + '"');
  }
  assert.equal((await call(live, '/api/agents/preview-image?product=' + pa.id + '&preview=' + v1.id, { method: 'POST', headers: { 'X-AIH-Token': tokL, 'Content-Type': 'application/json' }, body: '{}' })).status >= 400, true);
});

test('preview-image refuses bad input: ids, traversal, unknown, non-PNG (HTML mockup, a screenshot whose bytes are not a PNG), too large, symlink, changed file (409)', async () => {
  for (const [pr, id] of [['x', v1.id], ['../etc', v1.id], [pa.id, '../../x'], [pa.id, 'p-1'], [pa.id, 'p-001/../p-002'], [pa.id, v1.id + '%00'], [pa.id, ''], ['', ''], [pa.id + '/..', v1.id]]) {
    const r = await get(live, tokL, 'preview-image?product=' + encodeURIComponent(pr) + '&preview=' + encodeURIComponent(id)); assert.equal(r.status, 400, pr + ' ' + id); assert.ok(!r.text.includes(HOME));
  }
  assert.equal((await img(live, tokL, 'prd-00000000', v1.id)).status, 404); assert.equal((await img(live, tokL, pa.id, 'p-998')).status, 404); assert.equal((await img(live, tokL, pn.id, v1.id)).status, 404, 'no design block');
  assert.equal((await img(live, tokL, pa.id, mockHtml.id)).status, 415, 'an HTML mockup is never served as a picture');
  // tamper with the files on disk (a fresh screenshot each time, so the other tests keep their pictures)
  const fileOf = (m) => join(P.getPreview(pa.id, m.id).dir, 'preview.png');
  const mk = (seed) => shot(pngOf(64, 48, seed), { capture: { theme: seed % 2 ? 'light' : 'dark', viewport: { width: 60 + seed, height: 48 } } });
  const a = mk(11); writeFileSync(fileOf(a), pngOf(64, 48, 12)); // another valid PNG: the sha of the bytes differs from the record
  const r409 = await img(live, tokL, pa.id, a.id); assert.equal(r409.status, 409); assert.ok(!r409.text.includes(HOME));
  const b = mk(13); writeFileSync(fileOf(b), 'this is not a png, just text'); assert.equal((await img(live, tokL, pa.id, b.id)).status, 415);
  const c = mk(15); writeFileSync(fileOf(c), Buffer.concat([PNG_MAGIC, Buffer.alloc(5 * 1024 * 1024 + 10)])); assert.ok(statSync(fileOf(c)).size > 5 * 1024 * 1024); assert.equal((await img(live, tokL, pa.id, c.id)).status, 413);
  const d = mk(17); const f = fileOf(d); rmSync(f); symlinkSync(fileOf(v1), f); assert.equal((await img(live, tokL, pa.id, d.id)).status, 404, 'a symlink is not followed');
  assert.equal((await img(live, tokL, pa.id, v1.id)).status, 200, 'the untouched picture still works');
});

test('Approvals: a pending baseline approval carries the picture id, its sha256 and what it shows; it is decided by the existing POST (strict Origin + token), via gui; chat only with a quote', async () => {
  const view = JSON.parse((await call(live, '/api/agents')).text); const req = view.approvals.requests.find((r) => r.id === pendingReq.approvalId);
  assert.ok(req, 'listed'); assert.equal(req.status, 'PENDING');
  assert.deepEqual(req.detail, { kind: 'design', productId: pa.id, previewId: dk.id, stage: 'baseline', sha: dk.sha256, screen: 'Home', theme: 'dark', width: 64 });
  assert.throws(() => M.approvalDecide(pendingReq.approvalId, 'APPROVED', 'x', 'owner', { via: 'chat' }), /words|quote/i); // chat needs the owner's literal words (2026-12-02: chat is allowed for every kind)
  const body = JSON.stringify({ id: pendingReq.approvalId, decision: 'APPROVED', note: 'looks right' }); const hd = (x) => ({ 'Content-Type': 'application/json', 'X-AIH-Token': tokL, ...x });
  const origin = 'http://127.0.0.1:' + live.port;
  assert.equal((await call(live, '/api/agents/approval/decide', { method: 'POST', headers: hd({}), body })).status, 403, 'no Origin');
  assert.equal((await call(live, '/api/agents/approval/decide', { method: 'POST', headers: hd({ Origin: origin, 'Sec-Fetch-Site': 'cross-site' }), body })).status, 403, 'cross-site');
  assert.equal((await call(live, '/api/agents/approval/decide', { method: 'POST', headers: { ...hd({ Origin: origin, 'Sec-Fetch-Site': 'same-origin' }), 'X-AIH-Token': 'wrong' }, body })).status, 403, 'wrong token');
  assert.equal(M.getApproval(pendingReq.approvalId).status, 'PENDING');
  const ok = await call(live, '/api/agents/approval/decide', { method: 'POST', headers: hd({ Origin: origin, 'Sec-Fetch-Site': 'same-origin' }), body }); assert.equal(ok.status, 200, ok.text);
  const a = M.getApproval(pendingReq.approvalId); assert.equal(a.status, 'APPROVED'); assert.equal(a.decidedVia, 'gui');
  assert.ok(V.approvedBaselines(pa.id, 'Home').has('home|dark|64|default|en'), 'the diff reads the approval directly (no extra write is needed)');
  const j = await json(live, tokL, 'design-compare?id=' + pa.id); assert.equal(j.screens.find((s) => s.screen === 'Home').captures.find((c) => c.id === dk.id).baseline, 'approved');
});

test('demo: synthetic pictures labelled as demo, the same builder and image route, a pending baseline in Approvals, read-only', async () => {
  const j = await json(demo, tokD, 'design-compare?id=prd-de000001'); assert.equal(j.demo, true);
  const o = j.screens.find((s) => s.screen === 'orders'); assert.ok(o.captures.length >= 6 && o.mockups.some((m) => m.png) && o.mockups.some((m) => !m.png) && o.diffs.length === 2);
  assert.ok(o.captures.every((c) => c.provenance.fixture === 'demo-fixture (synthetic)' && c.provenance.engine === 'demo-synthetic' && c.provenance.browser.includes('not a browser')), 'every demo capture says it is not real');
  assert.deepEqual([...new Set(o.captures.map((c) => c.baseline))].sort(), ['approved', 'none', 'pending']);
  assert.ok(j.findings.some((f) => f.screen === 'orders' && f.region) && j.findings.some((f) => f.screen === 'orders' && !f.region));
  for (const c of [o.captures[0], o.captures[3]]) { const r = await img(demo, tokD, 'prd-de000001', c.id); assert.equal(r.status, 200); assert.ok(r.buf.subarray(0, 8).equals(PNG_MAGIC)); assert.equal(sha(r.buf), c.sha256); }
  assert.equal((await img(demo, tokD, 'prd-de000001', o.diffs[0].id)).status, 200);
  assert.equal((await img(demo, tokD, 'prd-de000001', 'p-998')).status, 404); assert.equal((await img(demo, tokD, 'prd-de000002', o.captures[0].id)).status, 404);
  assert.equal((await img(demo, null, 'prd-de000001', o.captures[0].id)).status, 403); assert.equal((await get(demo, tokD, 'design-compare?id=prd-de000002')).status, 404);
  const view = JSON.parse((await call(demo, '/api/agents')).text); const req = view.approvals.requests.find((r) => r.id === 'A-demo-0006');
  assert.equal(req.detail.stage, 'baseline'); assert.equal(req.detail.sha, o.captures.find((c) => c.id === req.detail.previewId).sha256);
  const dec = await call(demo, '/api/agents/approval/decide', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIH-Token': tokD, Origin: 'http://127.0.0.1:' + demo.port, 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify({ id: 'A-demo-0006', decision: 'APPROVED' }) });
  assert.equal(dec.status, 403, 'demo mode is read-only');
});

test('view safety: text nodes only, no inline style attribute (CSP), reads two routes only and writes nothing; the slider and pin accessibility contract is in the code', () => {
  const src = readFileSync(join(REPO, 'dashboard', 'compare-view.js'), 'utf8');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|document\.write|eval\(|new Function|outerHTML/.test(src));
  assert.ok(!/method:\s*'(POST|PUT|DELETE)'/.test(src), 'read-only view'); assert.ok(!/setAttribute\('style'|\bstyle:/.test(src), 'CSSOM only');
  assert.deepEqual([...src.matchAll(/apiJson\('([a-z-]+)/g)].map((m) => m[1]), ['design-compare']); assert.deepEqual([...src.matchAll(/\/api\/agents\/([a-z-]+)/g)].map((m) => m[1]).sort(), ['preview-image']);
  assert.ok(!/blob:|createObjectURL/.test(src), 'data: URLs only (the CSP allows img-src data:, not blob:)');
  for (const need of ["role: 'slider'", "'aria-valuenow'", "'aria-valuetext'", "'aria-valuemin'", "'aria-valuemax'", 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', "'Home'", "'End'", 'focusRow', 'cm-pin', "'aria-label': TF('Finding {0}: {1}'", "tabindex: '-1'"]) assert.ok(src.includes(need), need);
  const css = readFileSync(join(REPO, 'dashboard', 'design.css'), 'utf8'); assert.ok(css.includes('.cm-hnd:focus-visible') && css.includes('.cm-pin:focus-visible'));
});

// ================================================================ fix cycle (code review of phase V): regression tests
test('FIX-sec: a preview FOLDER that is a symlink out of the store is refused (404), even when the manifest and the picture inside are valid', async () => {
  const m = shot(pngOf(64, 48, 21), { capture: { viewport: { width: 77, height: 48 } } }); const dir = P.getPreview(pa.id, m.id).dir;
  assert.equal((await img(live, tokL, pa.id, m.id)).status, 200);
  const outside = join(HOME, 'outside-store'); cpSync(dir, outside, { recursive: true }); rmSync(dir, { recursive: true }); symlinkSync(outside, dir);
  assert.equal((await img(live, tokL, pa.id, m.id)).status, 404, 'a symlinked folder never leaves the preview store');
});
test('FIX-sec: approving a BASELINE re-checks the sha256 on the server; a picture changed after the request cannot be approved (409), a rejection is still possible', async () => {
  const m = shot(pngOf(64, 48, 23), { capture: { viewport: { width: 78, height: 48 } } }); const req = V.baselineRequest(pa.id, { preview: m.id });
  writeFileSync(join(P.getPreview(pa.id, m.id).dir, 'preview.png'), pngOf(64, 48, 24)); // another valid PNG: the sha of the bytes no longer equals the approval's
  const origin = 'http://127.0.0.1:' + live.port; const hd = { 'Content-Type': 'application/json', 'X-AIH-Token': tokL, Origin: origin, 'Sec-Fetch-Site': 'same-origin' };
  const bad = await call(live, '/api/agents/approval/decide', { method: 'POST', headers: hd, body: JSON.stringify({ id: req.approvalId, decision: 'APPROVED' }) });
  assert.equal(bad.status, 409, bad.text); assert.equal(M.getApproval(req.approvalId).status, 'PENDING'); assert.ok(!bad.text.includes(HOME));
  const rej = await call(live, '/api/agents/approval/decide', { method: 'POST', headers: hd, body: JSON.stringify({ id: req.approvalId, decision: 'REJECTED' }) });
  assert.equal(rej.status, 200, rej.text); assert.equal(M.getApproval(req.approvalId).status, 'REJECTED');
});
test('FIX-perf: one gather / one preview listing per Design Studio request (passed down), the same answers as before', async () => {
  const DA = await import('../dashboard/design-api.mjs');
  const calls = { gather: 0, status: 0, gathered: 0, list: 0, baselinesWithPreviews: 0 };
  const libs = { 'design.mjs': { ...D, gather: (...a) => { calls.gather++; return D.gather(...a); }, status: (id, o = {}) => { calls.status++; if (o.gathered) calls.gathered++; return D.status(id, o); } },
    'preview.mjs': { ...P, listPreviews: (...a) => { calls.list++; return P.listPreviews(...a); } }, 'visual-capture.mjs': { ...V, approvedBaselines: (id, sc, o) => { if (o && o.previews) calls.baselinesWithPreviews++; return V.approvedBaselines(id, sc, o); } } };
  const ctx = { lib: async (n) => libs[n] || import('../ai-house/lib/' + n), mg: async () => M, tt: { t: (k) => k }, analytics: async () => null, demo: null };
  const prod = await DA.designProduct(ctx, pa.id, 30); assert.equal(calls.gather, 1, 'designProduct: one gather'); assert.equal(calls.gathered, 1); assert.equal(calls.list, 0, 'the previews come from the gather');
  assert.ok(prod.previews.total > 0); assert.ok(prod.findingList);
  Object.assign(calls, { gather: 0, status: 0, gathered: 0, list: 0 });
  const cmp = await DA.designCompare(ctx, pa.id); assert.equal(calls.gather, 1, 'designCompare: one gather'); assert.equal(calls.list, 0); assert.equal(calls.baselinesWithPreviews, 1); assert.ok(cmp.screens.length);
  Object.assign(calls, { gather: 0, status: 0, gathered: 0, list: 0 });
  const list = await DA.designList(ctx); assert.equal(calls.gather, list.products.length, 'designList: one gather per product'); assert.equal(calls.list, 0);
  // identical to the plain (un-hinted) answers
  const plain = { lib: async (n) => import('../ai-house/lib/' + n), mg: async () => M, tt: { t: (k) => k }, analytics: async () => null, demo: null };
  assert.deepEqual((await DA.designCompare(plain, pa.id)).screens.map((x) => x.captures.length), cmp.screens.map((x) => x.captures.length));
});
test('FIX-ui: the view files carry the fixes (in-flight per product, handle clamp, Approve gated on the browser sha check, real commands instead of "phase V")', () => {
  const cv = readFileSync(join(REPO, 'dashboard', 'compare-view.js'), 'utf8'); const ag = readFileSync(join(REPO, 'dashboard', 'agenti.js'), 'utf8'); const dv = readFileSync(join(REPO, 'dashboard', 'design-view.js'), 'utf8');
  assert.ok(!/C\.loading/.test(cv), 'no shared loading boolean'); assert.ok(/C\.inflight === pid/.test(cv) && /if \(C\.pid !== pid\) return;/.test(cv));
  assert.ok(/clamp\(30px, ' \+ v \+ '%, calc\(100% - 30px\)\)/.test(cv), 'handle stays inside the clipped frame at 0 and 100 %');
  assert.ok(/say2\('ok'\)/.test(cv) && /say2\('bad'\)/.test(cv)); assert.ok(/st\.blSha\[r\.id\] !== 'ok' \? \{ disabled: true/.test(ag), 'Approve is disabled until the browser sha check says ok');
  assert.ok(!/phase V/.test(dv.replace(/^\s*\/\/.*$/gm, '')) , 'no "available in phase V" text: the real commands are shown'); assert.match(dv, /design check a11y \| responsive \| interaction/);
});

// ---------------------------------------------------------------- Mission Control v2 / WP-D2: provenance tags + numbered differences
test('compare-view.js: NAVRH (purple dashed) and REAL SCREENSHOT (teal) tags; pins and the numbered list come from the SAME findings; no real frame without a capture; no orange', () => {
  const cv = readFileSync(join(REPO, 'dashboard', 'compare-view.js'), 'utf8'); const css = readFileSync(join(REPO, 'dashboard', 'design.css'), 'utf8');
  assert.match(cv, /mc-tag nv'[\s\S]{0,40}T\('DESIGN \(mockup\)'\)/); assert.equal((cv.match(/mc-tag sk'[\s\S]{0,40}T\('REAL SCREENSHOT'\)/g) || []).length, 2, 'every real-screenshot label (frames + approval box) is the teal tag');
  assert.match(cv, /pinLayer\(s\.findings/); assert.match(cv, /const list = s\.findings;/); assert.match(cv, /h\('span', \{ class: 'cm-num'[\s\S]{0,60}String\(i \+ 1\)/); assert.match(cv, /const n = i \+ 1;/, 'the pin number and the row number use the same index');
  assert.match(cv, /There is no screenshot of the real app yet, so nothing can be compared\./, 'honest empty state instead of an empty "real" card');
  assert.ok(!/mc-btn pri/.test(cv), 'the comparison has no primary button');
  assert.ok(!/cm-(divd|hnd|fr)[^{]*\{[^}]*--mc-accent/.test(css), 'slider and finding focus are neutral, not orange');
});
