// Phase V (Extension 5): visual capture, browser checks, baselines and pixel diff. Everything runs against a FAKE Playwright (injected) or a missing browser,
// so the suite needs no browser. ONE opt-in integration test (env AIH_PLAYWRIGHT_PATH) proves a real capture + a11y run end to end against the demo dashboard.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, readdirSync, realpathSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { REPO, tempHome, run, IS_WIN } from './helpers.mjs';

const REAL_HOME = process.env.HOME || process.env.USERPROFILE || ''; // Playwright finds its browsers relative to HOME: remembered for the opt-in integration test
const HOME = tempHome('aih-visual-');
const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(AIH, { recursive: true });
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const P = await import('../ai-house/lib/preview.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const V = await import('../ai-house/lib/visual-capture.mjs');
const PNG = await import('../ai-house/lib/png-diff.mjs');
const D = await import('../ai-house/lib/design.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const env = { AI_HOUSE_ROOT: AIH, AIH_CHROME_PATH: 'off' };
const house = (args, e = {}) => run(HOUSE, args, { home: HOME, env: { ...env, ...e } });

let n = 0;
const newProduct = (level = 'L2') => { const root = join(HOME, 'work', 'p' + ++n); mkdirSync(root, { recursive: true }); return S.productInit({ name: 'App ' + n, root, level, ui: true, targets: ['web'] }).product; };
const NOBROWSER = { playwright: { found: false }, chrome: { found: false }, installHint: 'npm install --save-dev playwright' };

// a picture with some structure; `seed` changes it; dark/light and the width change it too (a real page differs per frame)
const picture = (w, h, seed) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) { const x = i % w; const y = (i / w) | 0; const v = (x * 3 + y * 5 + seed * 40) % 256; data.set([v, 255 - v, (seed * 70) % 256, 255], i * 4); } return { width: w, height: h, data }; };
const pngOf = (w, h, seed) => PNG.encodePng(picture(w, h, seed));

// ---------------------------------------------------------------- a fake Playwright: records what was asked, answers the page scripts by their function name
const A11Y_OK = { PAGE_STATIC: () => ({ labels: { applicable: 2, failed: [] }, imgs: { applicable: 0, failed: [] }, running: [], runningTotal: 0 }), PAGE_INIT: () => [{ desc: 'button "Go"', tabbable: true, group: null, inlineLink: false, w: 100, h: 40, lw: 0, lh: 0 }], PAGE_FOCUS: () => ({ idx: 0, desc: 'button "Go"', indicator: true }), PAGE_LAYOUT: () => ({ overflow: false, scrollWidth: 390, innerWidth: 390, nonBlank: true }), PAGE_BUTTONS: () => [] };
function fakePw(o = {}) {
  const log = { launches: 0, closed: 0, ctx: [], gotos: [], launchOpts: null, shots: [] };
  const browser = { version: () => '141.0.7390.37', close: async () => { log.closed++; }, process: () => null,
    async newContext(opts) {
      const ctx = { opts, handler: null, wsHandler: null, async route(_p, h) { ctx.handler = h; }, async routeWebSocket(_p, h) { ctx.wsHandler = h; }, async close() {},
        async newPage() { const page = { _url: '', on() {}, setDefaultTimeout() {}, clock: { setFixedTime: async () => {} }, keyboard: { press: async () => {} }, url() { return page._url; },
          async goto(url) { log.gotos.push(url); if (o.onGoto) await o.onGoto(url, ctx); page._url = url; },
          async evaluate(fn, arg) { const nm = fn && fn.name; const m = { ...A11Y_OK, ...(o.evaluate || {}) }; return Object.hasOwn(m, nm) ? m[nm](arg, ctx) : undefined; },
          async screenshot(a) { log.shots.push(a); return o.shot ? o.shot(ctx, a) : pngOf(ctx.opts.viewport.width, 40, ctx.opts.colorScheme === 'dark' ? 2 : 1); } }; return page; } };
      log.ctx.push(ctx); return ctx;
    } };
  return { log, pw: { version: '1.99.0-fake', chromium: { launch: async (lo) => { log.launches++; log.launchOpts = lo; if (o.failLaunch) throw new Error("browserType.launch: Executable doesn't exist at /x"); return browser; } } } };
}
const U = 'http://127.0.0.1:4599/app';
const cap = (p, extra = {}, fake = fakePw()) => V.captureScreen(p.id, { url: U, screen: 'Home', fixture: 'demo-data', viewports: '390,1280', themes: 'light,dark', playwright: fake.pw, tools: NOBROWSER, ...extra });

// ================================================================ URL safety (SSRF)
test('capture URL validation: only loopback http(s) and files inside the product; every other host, scheme and trick is refused', () => {
  const root = join(HOME, 'work', 'urltest'); mkdirSync(root, { recursive: true }); writeFileSync(join(root, 'a.html'), '<p>x</p>');
  for (const ok of ['http://127.0.0.1:4520/', 'http://localhost/x?y=1', 'http://[::1]:8080/', 'https://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/']) assert.equal(V.validateCaptureUrl(ok).kind, 'http', ok);
  for (const bad of ['http://10.0.0.5/', 'http://192.168.1.2:3000/', 'http://172.16.0.1/', 'http://169.254.169.254/latest/meta-data', 'https://example.com/', 'http://localhost.evil.com/', 'http://127.0.0.1.nip.io/', 'http://evil.com#' + '@127.0.0.1/',
    ['http://user:pw', '127.0.0.1/'].join('@'), ['http://127.0.0.1', 'evil.com/'].join('@'), 'ftp://127.0.0.1/', 'javascript:alert(1)', 'data:text/html,<p>', 'http://0.0.0.0/', 'http://[::ffff:10.0.0.1]/', '', 'not a url', 'http://127.0.0.1/ x', 'http://127.0.0.1/\u0000'])
    assert.throws(() => V.validateCaptureUrl(bad, { productRoot: root }), (e) => e.code === 'VISUAL_URL_REFUSED', JSON.stringify(bad));
  const f = V.validateCaptureUrl('file://' + join(root, 'a.html'), { productRoot: root }); assert.equal(f.kind, 'file'); assert.ok(!f.display.includes(HOME), 'the stored url never carries the absolute path');
  assert.throws(() => V.validateCaptureUrl('file:///etc/passwd', { productRoot: root }), (e) => e.code === 'VISUAL_URL_REFUSED');
  assert.throws(() => V.validateCaptureUrl('file://' + join(root, 'a.html')), (e) => e.code === 'VISUAL_URL_REFUSED'); // a file URL needs a product
  assert.throws(() => V.validateCaptureUrl('file://evil/share/x.html', { productRoot: root }), (e) => e.code === 'VISUAL_URL_REFUSED');
  if (!IS_WIN) { symlinkSync('/etc/hosts', join(root, 'link.html')); assert.throws(() => V.validateCaptureUrl('file://' + join(root, 'link.html'), { productRoot: root }), (e) => e.code === 'VISUAL_URL_REFUSED', 'a symlink out of the product'); }
});
test('route guard: loopback, data and blob pass; every other request is aborted', () => {
  for (const ok of ['http://127.0.0.1:1/x.css', 'http://localhost/a', 'data:image/png;base64,AAAA', 'blob:http://127.0.0.1/uuid', 'ws://127.0.0.1:5/sock']) assert.equal(V.requestAllowed(ok), true, ok);
  for (const bad of ['http://example.com/x', 'https://cdn.jsdelivr.net/x.js', 'http://10.1.1.1/', 'file:///etc/passwd', ['http://127.0.0.1', 'evil.com/'].join('@'), 'ftp://127.0.0.1/', 'chrome://settings', 'not-a-url']) assert.equal(V.requestAllowed(bad), false, bad);
  const root = realpathSync.native(join(HOME, 'work', 'urltest'));
  assert.equal(V.requestAllowed('file://' + join(root, 'a.html'), { fileBase: root }), true); assert.equal(V.requestAllowed('file:///etc/hosts', { fileBase: root }), false);
});
test('capture drives the route guard of the context; a redirect off loopback is refused and nothing is stored', async () => {
  const p = newProduct(); const calls = [];
  const fake = fakePw({ onGoto: async (_u, ctx) => {
    for (const u of ['http://127.0.0.1:4599/ok.css', 'http://evil.example/steal']) await ctx.handler({ request: () => ({ url: () => u }), continue: async () => calls.push(['continue', u]), abort: async (r) => calls.push(['abort', u, r]) });
    throw new Error('page.goto: net::ERR_BLOCKED_BY_CLIENT');
  } });
  await assert.rejects(cap(p, {}, fake), (e) => e.code === 'VISUAL_URL_REFUSED' && /off-loopback/.test(e.vars.why));
  assert.deepEqual(calls.slice(0, 2), [['continue', 'http://127.0.0.1:4599/ok.css'], ['abort', 'http://evil.example/steal', 'blockedbyclient']]);
  assert.deepEqual(P.listPreviews(p.id), []); assert.equal(fake.log.closed, 1, 'the browser is always closed');
});

// ================================================================ detection and BLOCKED
test('detectTools: a Playwright folder is accepted only when package.json names playwright; a missing browser is BLOCKED, never PASS', async () => {
  const fakeDir = join(HOME, 'pwpkg'); mkdirSync(fakeDir, { recursive: true }); writeFileSync(join(fakeDir, 'package.json'), JSON.stringify({ name: 'playwright', version: '1.77.0' }));
  const evil = join(HOME, 'notpw'); mkdirSync(evil, { recursive: true }); writeFileSync(join(evil, 'package.json'), JSON.stringify({ name: 'left-pad', version: '1.0.0' }));
  const d = V.detectTools({ env: { AIH_PLAYWRIGHT_PATH: fakeDir, AIH_CHROME_PATH: 'off' }, productRoot: HOME }); assert.equal(d.playwright.found, true); assert.equal(d.playwright.version, '1.77.0'); assert.equal(d.chrome.found, false);
  assert.equal(V.detectTools({ env: { AIH_PLAYWRIGHT_PATH: evil, AIH_CHROME_PATH: 'off' }, productRoot: HOME }).playwright.found, false);
  assert.equal(V.detectTools({ env: { AIH_PLAYWRIGHT_PATH: 'relative/dir', AIH_CHROME_PATH: 'off' }, productRoot: HOME }).playwright.found, false);
  assert.match(d.installHint, /playwright/);
  const p = newProduct();
  for (const f of [() => cap(p, { playwright: undefined }), () => V.runBrowserCheck(p.id, 'a11y', { url: U, tools: NOBROWSER })]) await assert.rejects(f(), (e) => e.blocked === true && e.code === 'VISUAL_NO_BROWSER' && /playwright/.test(e.vars.hint));
  assert.deepEqual(P.listPreviews(p.id), []); assert.ok(!S.readRecords(p.id).records.some((r) => ['a11y.run', 'visual.test', 'visual.capture'].includes(r.type)), 'nothing is recorded when no browser ran');
  await assert.rejects(cap(p, { playwright: fakePw({ failLaunch: true }).pw }), (e) => e.blocked && /browser-not-installed/.test(e.vars.reason)); // Playwright without its browser
});
test('CLI: no browser -> BLOCKED line + hint on exit 1; non-loopback URL refused; fixture mandatory; usage errors exit 2', () => {
  const p = newProduct();
  let r = house(['visual', 'capture', '--product', p.id, '--url', U, '--screen', 'Home', '--fixture', 'demo-data']);
  assert.equal(r.code, 1); assert.match(r.out, /^BLOCKED VISUAL_NO_BROWSER$/m); assert.match(r.err, /BLOCKED/); assert.match(r.err, /npm install --save-dev/); assert.ok(!/RECORD/.test(r.out));
  r = house(['design', 'check', 'a11y', '--product', p.id, '--url', U]); assert.equal(r.code, 1); assert.match(r.out, /BLOCKED VISUAL_NO_BROWSER/);
  r = house(['visual', 'capture', '--product', p.id, '--url', 'http://192.168.1.9/', '--screen', 'Home', '--fixture', 'x']); assert.equal(r.code, 1); assert.match(r.err, /only http:\/\/127\.0\.0\.1/);
  r = house(['visual', 'capture', '--product', p.id, '--url', U, '--screen', 'Home']); assert.equal(r.code, 1); assert.match(r.err, /--fixture/);
  r = house(['design', 'check', 'a11y', '--product', p.id]); assert.equal(r.code, 1); assert.match(r.err, /--url/);
  assert.equal(house(['visual', '--product', p.id]).code, 2); assert.equal(house(['visual', 'nope', '--product', p.id]).code, 2); assert.equal(house(['visual', 'capture']).code, 2);
  const sk = house(['visual', 'capture', '--product', p.id, '--url', U, '--screen', 'Home', '--fixture', 'x'], { /* lang via config */ }); assert.equal(sk.code, 1);
});

// ================================================================ capture + provenance + writer matrix
test('capture with a (fake) browser stores real screenshot artifacts with full provenance, a chain record and telemetry', async () => {
  const p = newProduct(); const fake = fakePw();
  const r = await cap(p, {}, fake);
  assert.equal(r.captures.length, 4); assert.equal(r.browser, 'chromium 141.0.7390.37'); assert.equal(r.engine ?? r.tool, 'playwright');
  const shots = P.listPreviews(p.id); assert.equal(shots.length, 4);
  const m = shots.find((x) => x.capture.theme === 'dark' && x.capture.viewport.width === 390);
  assert.equal(m.kind, 'screenshot'); assert.equal(m.artifact, 'screenshot'); assert.equal(m.status, 'draft'); assert.equal(m.approvalId, null); assert.equal(m.file, 'preview.png'); assert.deepEqual(m.frames, ['phone']); assert.deepEqual(m.themes, ['dark']);
  for (const k of ['tool', 'toolVersion', 'browser', 'url', 'viewport', 'dpr', 'theme', 'locale', 'state', 'fixture', 'rev', 'capturedAt']) assert.ok(Object.hasOwn(m.capture, k), 'capture.' + k);
  assert.equal(m.capture.toolVersion, '1.99.0-fake'); assert.equal(m.capture.url, 'http://127.0.0.1:4599/app'); assert.equal(m.capture.fixture, 'demo-data'); assert.equal(m.capture.dpr, 1); assert.equal(m.capture.fixtureDeclared, true);
  assert.deepEqual(m.capture.env, { os: process.platform, browserMajor: 141 }); assert.equal(m.capture.state, 'default'); assert.equal(m.capture.locale, 'en-US');
  const ctx = fake.log.ctx.find((c) => c.opts.colorScheme === 'dark'); assert.equal(ctx.opts.reducedMotion, 'reduce'); assert.equal(ctx.opts.deviceScaleFactor, 1); assert.equal(ctx.opts.serviceWorkers, 'block'); assert.equal(ctx.opts.timezoneId, 'UTC');
  assert.ok(P.isPng(readFileSync(join(P.getPreview(p.id, m.id).dir, 'preview.png'))));
  const recs = S.readRecords(p.id).records; const cr = recs.find((x) => x.type === 'visual.capture'); assert.ok(cr); assert.equal(cr.captures.length, 4); assert.equal(cr.fixture, 'demo-data'); assert.equal(recs.filter((x) => x.type === 'preview.added' && x.artifact === 'screenshot').length, 4);
  assert.equal(S.readRecords(p.id).integrity.status, 'ok'); assert.equal(fake.log.closed, 1);
  // the scorer now sees real screenshots
  assert.equal(D.status(p.id).dod.find((x) => x.id === 'screenshots').status, 'PASS');
  // telemetry (llm:false)
  const evs = readdirSync(join(AIH, 'events')).flatMap((f) => readFileSync(join(AIH, 'events', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  const e = evs.filter((x) => x.type === 'screenshot.captured' && x.meta.product === p.id); assert.equal(e.length, 4); assert.equal(e[0].llm, false);
});
test('re-capture: identical = reused (no new file), changed = a new iteration that supersedes the old one; the cap is separate from MAX_PREVIEWS', async () => {
  const p = newProduct(); await cap(p, { viewports: '390', themes: 'light' });
  const again = await cap(p, { viewports: '390', themes: 'light' }); assert.equal(again.captures[0].deduped, true); assert.equal(P.listPreviews(p.id).length, 1);
  await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => pngOf(390, 40, 9) }));
  const all = P.listPreviews(p.id); assert.equal(all.length, 2); const [old, cur] = all; assert.equal(old.supersededBy, cur.id); assert.equal(cur.supersedes, old.id); assert.equal(cur.iteration, 2);
  assert.ok(P.MAX_CAPTURE_ARTIFACTS > P.MAX_PREVIEWS);
});
test('blank captures are rejected and nothing is stored', async () => {
  const p = newProduct(); const blank = PNG.encodePng({ width: 390, height: 40, data: new Uint8Array(390 * 40 * 4).fill(255) });
  await assert.rejects(cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => blank })), (e) => e.code === 'VISUAL_BLANK');
  assert.deepEqual(P.listPreviews(p.id), []);
  await assert.rejects(cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => Buffer.from('not a png, just text') })), (e) => e.code === 'VISUAL_CAPTURE_FAILED');
});
test('capture input validation: fixture, screen, viewport, theme, locale, timeout, theme attribute', async () => {
  const p = newProduct();
  const bad = [[{ fixture: '' }, 'VISUAL_FIXTURE_REQUIRED'], [{ fixture: undefined }, 'VISUAL_FIXTURE_REQUIRED'], [{ screen: '../x' }, 'VISUAL_BAD_OPTION'], [{ viewports: '100' }, 'VISUAL_BAD_VIEWPORT'], [{ viewports: '390,abc' }, 'VISUAL_BAD_VIEWPORT'], [{ viewports: '300,400,500,600,700,800,900' }, 'VISUAL_BAD_VIEWPORT'],
    [{ themes: 'sepia' }, 'VISUAL_BAD_THEME'], [{ locale: 'x y' }, 'VISUAL_BAD_OPTION'], [{ timeout: '0' }, 'VISUAL_BAD_OPTION'], [{ timeout: '999' }, 'VISUAL_BAD_OPTION'], [{ themeAttr: 'onclick' }, 'VISUAL_BAD_OPTION'], [{ state: 'A B' }, 'VISUAL_BAD_OPTION'], [{ url: undefined }, 'VISUAL_URL_REQUIRED']];
  for (const [o, code] of bad) await assert.rejects(cap(p, o), (e) => e.code === code, JSON.stringify(o));
  assert.deepEqual(V.parseViewports('phone,tablet,desktop').map((v) => v.width), [390, 820, 1280]); assert.deepEqual(V.parseViewports('360').map((v) => v.frame), ['phone']);
  assert.deepEqual(P.listPreviews(p.id), []);
});
test('writer matrix: `preview add` still cannot create a screenshot or a diff; the capture path refuses calls without provenance', () => {
  const p = newProduct(); const f = join(p.root, 'x.png'); writeFileSync(f, pngOf(8, 8, 1));
  assert.throws(() => P.previewAdd({ productId: p.id, file: f, screen: 'S', title: 't', kind: 'screenshot' }), (e) => e.code === 'SCREENSHOT_NOT_ALLOWED');
  assert.throws(() => P.previewAdd({ productId: p.id, file: f, screen: 'S', title: 't', artifact: 'screenshot' }), (e) => e.code === 'ARTIFACT_NOT_ALLOWED');
  assert.throws(() => P.previewAdd({ productId: p.id, file: f, screen: 'S', title: 't', artifact: 'diff' }), (e) => e.code === 'ARTIFACT_NOT_ALLOWED');
  const r = house(['preview', 'add', f, '--product', p.id, '--screen', 'S', '--title', 't', '--kind', 'screenshot']); assert.notEqual(r.code, 0);
  const ok = { productId: p.id, buf: pngOf(8, 8, 1), artifact: 'screenshot', screen: 'S', capture: { tool: 'house.mjs visual capture', url: U, viewport: { width: 390, height: 800 }, fixture: 'f', theme: 'light' } };
  for (const bad of [{ capture: undefined }, { capture: { ...ok.capture, tool: 'house.mjs preview add' } }, { capture: { ...ok.capture, url: 'http://example.com/' } }, { capture: { ...ok.capture, url: 'http://127.0.0.1.evil.com/' } }, { capture: { ...ok.capture, fixture: '' } },
    { buf: Buffer.from('<svg/>') }, { artifact: 'mockup' }, { screen: '' }])
    assert.throws(() => P.captureArtifactAdd({ ...ok, ...bad }), (e) => e instanceof P.PreviewError, JSON.stringify(Object.keys(bad)));
  assert.deepEqual(P.listPreviews(p.id), []);
  assert.equal(P.captureArtifactAdd(ok).manifest.kind, 'screenshot');
});

// ================================================================ browser checks: the pure judges, records and the gate
const frame = (o = {}) => ({ frame: 'phone', width: 390, theme: 'light', interactive: 3, tabbable: 3, focused: 3, unreachable: [], noIndicator: [], labels: { applicable: 1, failed: [] }, imgs: { applicable: 1, failed: [] }, running: [], targets: { applicable: 3, failed: [] }, ...o });
test('judgeA11y: every id the accessibility gate needs, pass / fail / na / notrun', () => {
  const by = (c) => Object.fromEntries(c.map((x) => [x.id, x.status]));
  assert.deepEqual(by(V.judgeA11y([frame(), frame({ frame: 'desktop', width: 1280, targets: null })])), { 'focus-visible': 'pass', 'keyboard-reach': 'pass', 'input-labels': 'pass', 'img-alt': 'pass', 'touch-targets': 'pass', 'reduced-motion': 'pass' });
  const bad = V.judgeA11y([frame({ noIndicator: ['input#q'], unreachable: ['div.btn'], labels: { applicable: 2, failed: ['input#q'] }, imgs: { applicable: 1, failed: ['img'] }, running: ['spin'], targets: { applicable: 3, failed: ['a.x 10x10'] } })]);
  assert.deepEqual(by(bad), { 'focus-visible': 'fail', 'keyboard-reach': 'fail', 'input-labels': 'fail', 'img-alt': 'fail', 'touch-targets': 'fail', 'reduced-motion': 'fail' }); assert.ok(bad.every((c) => c.category === 'a11y' && c.detail));
  const none = by(V.judgeA11y([frame({ interactive: 0, tabbable: 0, focused: 0, labels: { applicable: 0, failed: [] }, imgs: { applicable: 0, failed: [] }, targets: { applicable: 0, failed: [] } })]));
  assert.deepEqual([none['focus-visible'], none['keyboard-reach'], none['input-labels'], none['img-alt'], none['touch-targets']], ['na', 'na', 'na', 'na', 'na']);
  assert.equal(by(V.judgeA11y([frame({ frame: 'desktop', width: 1280, targets: null })]))['touch-targets'], 'notrun'); // no phone frame: not measured
  assert.equal(by(V.judgeA11y([frame({ interactive: 2, focused: 0 })]))['focus-visible'], 'fail'); // Tab never reached a control
  assert.ok(V.judgeA11y([]).every((c) => c.status === 'notrun'));
});
test('judgeResponsive / judgeInteraction', () => {
  const f = (o = {}) => ({ width: 390, theme: 'light', overflow: false, scrollWidth: 390, nonBlank: true, errors: [], ...o });
  assert.deepEqual(V.judgeResponsive([f(), f({ theme: 'dark' })]).map((c) => c.status), ['pass', 'pass']);
  const r = V.judgeResponsive([f({ overflow: true, scrollWidth: 512 }), f({ theme: 'dark', errors: ['TypeError: x'] })]); assert.deepEqual(r.map((c) => c.status), ['fail', 'fail']); assert.match(r[0].detail, /512px/); assert.ok(r.every((c) => c.category === 'responsive'));
  assert.equal(V.judgeResponsive([f({ nonBlank: false })])[1].status, 'fail');
  const i = V.judgeInteraction({ tabStops: 5, errors: [], buttons: [{ clicked: true, effect: true, label: 'A' }, { clicked: true, effect: false, label: 'Dead' }, { clicked: false, skipped: 'risky-label', label: 'Delete' }] });
  assert.deepEqual(i.map((c) => c.status), ['pass', 'fail']); assert.match(i[1].detail, /"Dead"/); assert.ok(i.every((c) => c.category === 'interaction'));
  assert.deepEqual(V.judgeInteraction({ tabStops: 1, errors: ['boom'], buttons: [] }).map((c) => c.status), ['fail', 'na']);
});
test('browser checks write a11y.run / visual.test records the scorer reads; with a passing tokens check the accessibility gate reaches PASS', async () => {
  const p = newProduct('L2'); D.designInit(p.id, {});
  const put = (rel, text) => { const f = join(p.root, ...rel.split('/')); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); };
  put('design/tokens/tokens.css', ':root{--bg:#ffffff;--text:#111111}'); put('design/tokens/contrast-pairs.json', JSON.stringify([{ fg: 'text', bg: 'bg' }])); put('src/app.css', '.a{color:var(--text);background:var(--bg)}');
  D.checkTokens(p.id, {});
  const fake = fakePw();
  const a = await V.runBrowserCheck(p.id, 'a11y', { url: U, playwright: fake.pw, tools: NOBROWSER });
  assert.deepEqual([...new Set(a.checks.map((c) => c.id))], ['focus-visible', 'keyboard-reach', 'input-labels', 'img-alt', 'touch-targets', 'reduced-motion']); assert.equal(a.summary.failed, 0);
  const rec = S.readRecords(p.id).records.find((x) => x.type === 'a11y.run' && x.scope === 'browser');
  assert.ok(rec); assert.equal(rec.writer, 'cli'); assert.equal(rec.tool, 'house.mjs design check a11y'); assert.equal(rec.engine, 'playwright'); assert.deepEqual(rec.frames, [390, 1280]); assert.deepEqual(rec.themes, ['light', 'dark']); assert.deepEqual(rec.urls, ['http://127.0.0.1:4599/app']);
  assert.ok(rec.checks.every((c) => c.id && c.category === 'a11y' && ['pass', 'fail', 'na', 'notrun'].includes(c.status)));
  assert.equal(fake.log.ctx.length, 4); assert.ok(fake.log.ctx.every((c) => c.opts.reducedMotion === 'reduce')); assert.equal(fake.log.closed, 1);
  const st = D.status(p.id); const gate = st.gates.find((g) => g.gate === 'accessibility'); assert.equal(gate.status, 'PASS', JSON.stringify(gate)); assert.equal(gate.via, 'measured');
  const rs = await V.runBrowserCheck(p.id, 'responsive', { url: U, playwright: fakePw().pw, tools: NOBROWSER });
  const vr = S.readRecords(p.id).records.find((x) => x.type === 'visual.test' && x.scope === 'responsive'); assert.ok(vr); assert.equal(vr.verdict, 'PASS'); assert.deepEqual(vr.frames, [390, 820, 1280]); assert.equal(rs.summary.passed, 12); // 3 widths x 2 themes x 2 ids: one row per url x theme x frame
  assert.equal(D.status(p.id).dod.find((x) => x.id === 'sizes').status, 'PASS');
  const ia = await V.runBrowserCheck(p.id, 'interaction', { url: U, playwright: fakePw({ evaluate: { PAGE_BUTTONS: () => [{ i: 0, label: 'Save', risky: false }, { i: 1, label: 'Delete', risky: true }] } }).pw, tools: NOBROWSER });
  assert.deepEqual(ia.checks.map((c) => c.id), ['console-errors', 'buttons-have-effect']);
  assert.equal(ia.checks[1].status, 'na'); assert.match(ia.checks[1].detail, /opt-in/); // clicks are opt-in
  // a failing page is FAIL and exits 1 through the CLI contract
  const bad = await V.runBrowserCheck(p.id, 'a11y', { url: U, playwright: fakePw({ evaluate: { PAGE_FOCUS: () => ({ idx: 0, desc: 'input#q', indicator: false }) } }).pw, tools: NOBROWSER });
  assert.equal(bad.checks.find((c) => c.id === 'focus-visible').status, 'fail'); assert.equal(D.status(p.id).gates.find((g) => g.gate === 'accessibility').status, 'FAIL');
  const evs = readdirSync(join(AIH, 'events')).flatMap((f) => readFileSync(join(AIH, 'events', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  assert.ok(evs.some((e) => e.type === 'accessibility.test.completed' && e.meta.scope === 'browser' && e.llm === false)); assert.ok(evs.some((e) => e.type === 'visual.test.completed' && e.meta.scope === 'responsive'));
});
test('a browser check rejects other hosts before any browser starts; several URLs are one run', async () => {
  const p = newProduct(); const fake = fakePw();
  await assert.rejects(V.runBrowserCheck(p.id, 'a11y', { url: 'http://example.com/', playwright: fake.pw, tools: NOBROWSER }), (e) => e.code === 'VISUAL_URL_REFUSED');
  await assert.rejects(V.runBrowserCheck(p.id, 'a11y', { url: U + ',http://10.0.0.1/', playwright: fake.pw, tools: NOBROWSER }), (e) => e.code === 'VISUAL_URL_REFUSED');
  assert.equal(fake.log.launches, 0);
  const r = await V.runBrowserCheck(p.id, 'responsive', { url: 'http://127.0.0.1:1/a,http://localhost:2/b', viewports: '390', themes: 'light', playwright: fake.pw, tools: NOBROWSER }); assert.equal(r.urls.length, 2); assert.equal(fake.log.gotos.length, 2);
  await assert.rejects(V.runBrowserCheck(p.id, 'nonsense', { url: U, playwright: fake.pw }), (e) => e.code === 'VISUAL_BAD_OPTION');
});

// ================================================================ baseline + diff
const decide = (approvalId, via = 'gui') => M.approvalDecide(approvalId, 'APPROVED', 'ok', 'owner', via === 'chat' ? { via, quote: 'yes' } : { via });
test('baseline request creates a design approval bound to the screenshot sha; chat needs the owner quote', async () => {
  const p = newProduct(); const c = await cap(p, { viewports: '390', themes: 'light' }); const id = c.captures[0].previewId;
  const r = V.baselineRequest(p.id, { preview: id }); assert.equal(r.created, true);
  const a = M.getApproval(r.approvalId); assert.equal(a.kind, 'design'); assert.equal(a.status, 'PENDING'); assert.deepEqual(a.subject, { productId: p.id, previewId: id, rev: c.captures[0].sha256, stage: 'baseline' });
  assert.throws(() => M.approvalDecide(r.approvalId, 'APPROVED', 'ok', 'main-session', { via: 'chat' }), /words|quote/i);
  assert.equal(V.baselineRequest(p.id, { preview: id }).approvalId, r.approvalId); assert.equal(V.baselineRequest(p.id, { preview: id }).created, false);
  assert.throws(() => V.baselineRequest(p.id, { preview: 'p-999' }), (e) => e.code === 'NOT_FOUND');
  const f = join(p.root, 'm.png'); writeFileSync(f, pngOf(8, 8, 3)); const mock = P.previewAdd({ productId: p.id, file: f, screen: 'Home', title: 'mock' }).manifest;
  assert.throws(() => V.baselineRequest(p.id, { preview: mock.id }), (e) => e.code === 'VISUAL_NOT_A_SCREENSHOT');
  assert.ok(S.readRecords(p.id).records.some((x) => x.type === 'visual.baseline.requested' && x.approvalId === r.approvalId));
  const cli = house(['visual', 'baseline-request', '--product', p.id, '--preview', id]); assert.equal(cli.code, 0); assert.match(cli.out, /^APPROVAL A-/m); assert.match(cli.out, /already waiting/);
});
test('visual diff: no approved baseline = BLOCKED (nothing recorded); pending / rejected approvals do not count', async () => {
  const p = newProduct(); const c = await cap(p, { viewports: '390', themes: 'light' });
  let r = V.visualDiff(p.id, { screen: 'Home' }); assert.equal(r.blocked, 'no-approved-baseline'); assert.equal(r.rec, null); assert.equal(r.checks[0].status, 'notrun');
  const q = V.baselineRequest(p.id, { preview: c.captures[0].previewId }); r = V.visualDiff(p.id, { screen: 'Home' }); assert.equal(r.blocked, 'no-approved-baseline');
  M.approvalDecide(q.approvalId, 'REJECTED', 'no', 'owner', { via: 'gui' }); assert.equal(V.visualDiff(p.id, { screen: 'Home' }).blocked, 'no-approved-baseline');
  assert.throws(() => V.visualDiff(p.id, { screen: 'Home', baseline: c.captures[0].previewId }), (e) => e.code === 'VISUAL_BASELINE_NOT_APPROVED' && e.blocked);
  assert.throws(() => V.visualDiff(p.id, { screen: 'Nothing' }), (e) => e.code === 'VISUAL_NO_SCREENSHOT');
  const cli = house(['visual', 'diff', '--product', p.id, '--screen', 'Home']); assert.equal(cli.code, 1); assert.match(cli.out, /BLOCKED no-approved-baseline/); assert.match(cli.err, /baseline-request/);
  assert.ok(!S.readRecords(p.id).records.some((x) => x.type === 'visual.test'));
});
test('visual diff: PASS within the threshold, FAIL over it with a diff artifact, visual.test record, telemetry', async () => {
  const p = newProduct(); const base = await cap(p, { viewports: '390', themes: 'light' }); const bid = base.captures[0].previewId;
  decide(V.baselineRequest(p.id, { preview: bid }).approvalId);
  // 1) the newest capture IS the baseline: nothing new was compared = NOT RUN (never a PASS), nothing recorded
  let r = V.visualDiff(p.id, { screen: 'Home' }); assert.equal(r.results[0].status, 'notrun'); assert.equal(r.results[0].reason, 'no-new-capture'); assert.equal(r.blocked, 'no-new-capture'); assert.equal(r.rec, null);
  // 2) a tiny change (one pixel) is within the default 0.1 % threshold of a 390x40 picture (15600 px -> 15 px), over a 0 % threshold
  const one = picture(390, 40, 1); one.data.set([0, 0, 0, 255], 0); const tiny = await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => PNG.encodePng(one) }));
  r = V.visualDiff(p.id, { screen: 'Home' }); assert.equal(r.results[0].status, 'pass'); assert.equal(r.results[0].mismatched, 1); assert.equal(r.results[0].baseline.previewId, bid); assert.equal(r.results[0].candidate.previewId, tiny.captures[0].previewId);
  assert.equal(r.results[0].diffPreviewId.startsWith('p-'), true);
  r = V.visualDiff(p.id, { screen: 'Home', thresholdPct: 0 }); assert.equal(r.results[0].status, 'fail'); assert.equal(r.summary.failed, 1);
  // 3) ignore region hides the pixel
  r = V.visualDiff(p.id, { screen: 'Home', thresholdPct: 0, ignore: '0,0,2,2' }); assert.equal(r.results[0].status, 'pass'); assert.equal(r.results[0].mismatched, 0);
  // 4) a different picture fails, the diff artifact is a PNG preview of artifact diff (not counted as a real screenshot)
  await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => pngOf(390, 40, 7) }));
  r = V.visualDiff(p.id, { screen: 'Home', baseline: bid }); assert.equal(r.results[0].status, 'fail'); assert.ok(r.results[0].ratioPct > 50);
  const d = P.getPreview(p.id, r.results[0].diffPreviewId).manifest; assert.equal(d.artifact, 'diff'); assert.equal(d.kind, 'mockup-image'); assert.equal(d.diffOf.baseline, bid); assert.equal(d.capture.tool, 'house.mjs visual diff'); assert.ok(P.isPng(readFileSync(join(P.getPreview(p.id, d.id).dir, 'preview.png'))));
  assert.equal(P.listPreviews(p.id).filter((x) => x.kind === 'screenshot').every((x) => x.artifact === 'screenshot'), true);
  const rec = S.readRecords(p.id).records.filter((x) => x.type === 'visual.test' && x.scope === 'diff').pop();
  assert.equal(rec.verdict, 'FAIL'); assert.equal(rec.writer, 'cli'); assert.equal(rec.tool, 'house.mjs visual diff'); assert.equal(rec.checks[0].category, 'visual'); assert.equal(rec.checks[0].id, 'visual-diff:Home:light:390'); assert.equal(rec.checks[0].status, 'fail');
  assert.equal(rec.results[0].baseline.sha256, base.captures[0].sha256); assert.equal(rec.thresholdPct, 0.1);
  assert.equal(D.status(p.id).checks.find((c) => c.id === 'visual-diff:Home:light:390').status, 'fail'); // the scorer reads it
  const cli = house(['visual', 'diff', '--product', p.id, '--screen', 'Home']); assert.equal(cli.code, 1); assert.match(cli.out, /^FAIL Home:light:390: /m); assert.match(cli.out, /^RECORD /m);
  const evs = readdirSync(join(AIH, 'events')).flatMap((f) => readFileSync(join(AIH, 'events', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  assert.ok(evs.some((e) => e.type === 'visual.test.completed' && e.meta.product === p.id && e.meta.verdict === 'fail' && 'mismatchRatio' in e.meta && 'threshold' in e.meta && e.llm === false));
});
test('visual diff: size mismatch fails; another browser major / OS is BLOCKED (baseline-mismatch-env); a changed or unreadable baseline stops counting', async () => {
  const p = newProduct(); const base = await cap(p, { viewports: '390', themes: 'light' }); const bid = base.captures[0].previewId;
  decide(V.baselineRequest(p.id, { preview: bid }).approvalId);
  await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => pngOf(390, 80, 1) }));
  let r = V.visualDiff(p.id, { screen: 'Home' }); assert.equal(r.results[0].status, 'fail'); assert.equal(r.results[0].reason, 'size-mismatch'); assert.equal(r.checks[0].detail.includes('390x40'), true);
  // environment: edit the baseline manifest's browser major (as if captured by another Chrome) -> never compared
  const { dir } = P.getPreview(p.id, bid); const mf = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); mf.capture.env.browserMajor = 99; writeFileSync(join(dir, 'manifest.json'), JSON.stringify(mf));
  r = V.visualDiff(p.id, { screen: 'Home' }); assert.equal(r.blocked, 'baseline-mismatch-env'); assert.equal(r.results[0].status, 'notrun'); assert.equal(r.rec, null);
  const cli = house(['visual', 'diff', '--product', p.id, '--screen', 'Home']); assert.equal(cli.code, 1); assert.match(cli.out, /BLOCKED baseline-mismatch-env/);
  // tamper with the baseline picture: its sha no longer matches the approval -> not a baseline any more
  mf.capture.env.browserMajor = 141; writeFileSync(join(dir, 'manifest.json'), JSON.stringify(mf)); assert.equal(V.visualDiff(p.id, { screen: 'Home' }).results[0].status, 'fail');
  writeFileSync(join(dir, 'preview.png'), pngOf(390, 40, 5)); assert.equal(V.visualDiff(p.id, { screen: 'Home' }).blocked, 'no-approved-baseline');
});
test('visual diff: a baseline approved for another product or by chat is ignored; unsupported PNG formats are N/A, never PASS', async () => {
  const p = newProduct(); const q = newProduct(); const base = await cap(p, { viewports: '390', themes: 'light' });
  const ap = M.approvalRequest({ kind: 'design', title: 't', reason: 'r', requestedBy: 'x', subject: { productId: p.id, previewId: base.captures[0].previewId, rev: base.captures[0].sha256, stage: 'direction' } }); M.approvalDecide(ap.id, 'APPROVED', 'ok', 'owner', { via: 'chat', quote: 'yes' });
  assert.equal(V.visualDiff(p.id, { screen: 'Home' }).blocked, 'no-approved-baseline'); // wrong stage
  assert.deepEqual([...V.approvedBaselines(q.id, 'Home').keys()], []);
  // 16-bit PNG files (not decodable here): the diff is N/A, never PASS
  const png16 = (v) => { const ch = (t, b) => { const o = Buffer.alloc(12 + b.length); o.writeUInt32BE(b.length, 0); o.write(t, 4, 'latin1'); b.copy(o, 8); o.writeUInt32BE(PNG.crc32(o, 4, 8 + b.length), 8 + b.length); return o; }; const ih = Buffer.alloc(13); ih.writeUInt32BE(1, 0); ih.writeUInt32BE(1, 4); ih[8] = 16; ih[9] = 2; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ch('IHDR', ih), ch('IDAT', deflateSync(Buffer.from([0, 0, v, 0, 2, 0, 3]))), ch('IEND', Buffer.alloc(0))]); };
  const r2 = newProduct(); const b16 = await cap(r2, { viewports: '390', themes: 'light' }, fakePw({ shot: () => png16(1) })); decide(V.baselineRequest(r2.id, { preview: b16.captures[0].previewId }).approvalId);
  await cap(r2, { viewports: '390', themes: 'light' }, fakePw({ shot: () => png16(9) }));
  const na = V.visualDiff(r2.id, { screen: 'Home' }); assert.equal(na.results[0].status, 'na'); assert.equal(na.results[0].reason, 'unsupported-format'); assert.equal(na.blocked, 'unsupported-format'); assert.equal(na.rec, null); // nothing measured: BLOCKED, the CLI exits 1
  const naCli = house(['visual', 'diff', '--product', r2.id, '--screen', 'Home']); assert.equal(naCli.code, 1); assert.match(naCli.out, /BLOCKED unsupported-format/);
  assert.throws(() => V.visualDiff(p.id, { screen: 'Home', tolerance: 999 }), (e) => e.code === 'VISUAL_BAD_OPTION'); assert.throws(() => V.visualDiff(p.id, { screen: 'Home', ignore: 'x' }), (e) => e.code === 'VISUAL_BAD_OPTION');
});

// ================================================================ CLI surface
test('CLI: `design visual ...` is the same as `visual ...`; static checks and status still work; the old phase-V refusal is gone', () => {
  const p = newProduct();
  const a = house(['design', 'visual', 'diff', '--product', p.id, '--screen', 'Home']); const b = house(['visual', 'diff', '--product', p.id, '--screen', 'Home']); assert.equal(a.code, b.code); assert.equal(a.err, b.err); assert.match(a.err, /no screenshot/);
  const u = house(['design', 'check', '--product', p.id]); assert.equal(u.code, 2); assert.match(u.err, /a11y\|responsive\|interaction|check needs/);
  const st = house(['design', 'status', '--product', p.id, '--json']); assert.equal(st.code, 0);
  const w = house(['visual', 'capture', '--product', p.id, '--url', U, '--screen', 'Home', '--fixture', 'x', '--bogus', '1']); assert.equal(w.code, 2);
});

// ================================================================ fix cycle (code review of phase V): regression tests
const BLANK = { PAGE_INIT: () => [], PAGE_FOCUS: () => ({ idx: -2 }), PAGE_STATIC: () => ({ labels: { applicable: 0, failed: [] }, imgs: { applicable: 0, failed: [] }, running: [], runningTotal: 0 }) };
const LABEL_FAIL = { PAGE_STATIC: () => ({ labels: { applicable: 2, failed: ['input#q'] }, imgs: { applicable: 0, failed: [] }, running: [], runningTotal: 0 }) };
test('FIX-1 scoped scoring: na / notrun / a pass on another URL / a static run never wash away a measured FAIL; a re-run of the SAME URL may fix it', async () => {
  const p = newProduct('L2'); D.designInit(p.id, {}); const U2 = 'http://127.0.0.1:4598/other';
  const st = () => D.status(p.id); const gate = () => st().gates.find((g) => g.gate === 'accessibility'); const lab = () => st().checks.find((c) => c.category === 'a11y' && c.id === 'input-labels');
  await V.runBrowserCheck(p.id, 'a11y', { url: U, playwright: fakePw({ evaluate: LABEL_FAIL }).pw, tools: NOBROWSER });
  assert.equal(gate().status, 'FAIL'); assert.equal(lab().status, 'fail');
  D.checkA11yStatic(p.id, {}); // no previews: img-alt / input-labels / contrast are NOT RUN
  assert.equal(lab().status, 'fail', 'a static notrun does not replace a measured browser fail'); assert.equal(gate().status, 'FAIL');
  await V.runBrowserCheck(p.id, 'a11y', { url: U2, playwright: fakePw({ evaluate: BLANK }).pw, tools: NOBROWSER }); // a blank page on ANOTHER url: na rows
  assert.equal(lab().status, 'fail', 'na of another URL'); assert.equal(gate().status, 'FAIL');
  await V.runBrowserCheck(p.id, 'a11y', { url: U2, playwright: fakePw().pw, tools: NOBROWSER }); // a clean pass on another URL
  assert.equal(lab().status, 'fail', 'a pass of another URL'); assert.equal(gate().status, 'FAIL');
  const rec = S.readRecords(p.id).records.filter((x) => x.type === 'a11y.run' && x.scope === 'browser').pop(); assert.ok(rec.checks.every((c) => /^[a-f0-9]{16}\|(light|dark)\|\d+$/.test(c.scope)), 'every browser row names sha(full href) | theme | width');
  await V.runBrowserCheck(p.id, 'a11y', { url: U, playwright: fakePw().pw, tools: NOBROWSER }); // the SAME url, fixed
  assert.equal(lab().status, 'pass'); assert.notEqual(gate().status, 'FAIL');
  // a later FAIL on one URL of a multi-URL run is judged per URL: the other URL's pass does not hide it
  const p2 = newProduct('L2'); D.designInit(p2.id, {});
  const bad = fakePw({ evaluate: { PAGE_STATIC: () => ({ labels: { applicable: 1, failed: ['input#z'] }, imgs: { applicable: 0, failed: [] }, running: [], runningTotal: 0 }) }, onGoto: () => {} });
  await V.runBrowserCheck(p2.id, 'a11y', { url: `${U},${U2}`, playwright: bad.pw, tools: NOBROWSER, themes: 'light', frames: 'phone' });
  const r = S.readRecords(p2.id).records.find((x) => x.type === 'a11y.run'); assert.equal(r.checks.filter((c) => c.id === 'input-labels').length, 2); // 2 urls x 1 theme x 1 frame
  // responsive: the same rule (a fail on a URL is not replaced by a pass on another)
  const ovf = { PAGE_LAYOUT: () => ({ overflow: true, scrollWidth: 700, innerWidth: 390, nonBlank: true }) };
  await V.runBrowserCheck(p2.id, 'responsive', { url: U, playwright: fakePw({ evaluate: ovf }).pw, tools: NOBROWSER, themes: 'light', frames: 'phone' });
  await V.runBrowserCheck(p2.id, 'responsive', { url: U2, playwright: fakePw().pw, tools: NOBROWSER, themes: 'light', frames: 'phone' });
  assert.equal(D.status(p2.id).checks.find((c) => c.id === 'no-horizontal-overflow').status, 'fail'); assert.equal(D.status(p2.id).dod.find((x) => x.id === 'sizes').status, 'FAIL');
});
test('FIX-1b a measured FAIL is replaced only by a re-measurement of the SAME full url + theme + frame (hash, query, themes, frames)', async () => {
  const gate = (p) => D.status(p.id).gates.find((g) => g.gate === 'accessibility').status; const lab = (p) => D.status(p.id).checks.find((c) => c.category === 'a11y' && c.id === 'input-labels').status;
  const run = (p, url, extra, ev) => V.runBrowserCheck(p.id, 'a11y', { url, playwright: fakePw({ evaluate: ev || {} }).pw, tools: NOBROWSER, themes: 'light', frames: 'phone', ...extra });
  const variants = [['W2 hash', `${U}#/form`, `${U}#/about`, {}], ['query', `${U}?a=1`, `${U}?b=2`, {}], ['W3 themes', U, U, { themes: 'dark' }, { themes: 'light' }], ['frames', U, U, { frames: 'phone' }, { frames: 'desktop' }]];
  for (const [name, u1, u2, x1 = {}, x2 = {}] of variants) {
    const p = newProduct('L2'); D.designInit(p.id, {});
    await run(p, u1, name === 'W3 themes' ? x1 : name === 'frames' ? x1 : {}, LABEL_FAIL); assert.equal(lab(p), 'fail', name); assert.equal(gate(p), 'FAIL', name);
    for (const ev of [BLANK, {}]) { await run(p, u2, name === 'W3 themes' ? x2 : name === 'frames' ? x2 : {}, ev); assert.equal(lab(p), 'fail', name + ' still fail'); assert.equal(gate(p), 'FAIL', name + ' gate'); }
    await run(p, u1, name === 'W3 themes' || name === 'frames' ? x1 : {}, {}); assert.equal(lab(p), 'pass', name + ': the same url+theme+frame, fixed'); assert.notEqual(gate(p), 'FAIL', name);
  }
});
test('FIX-1 scorer unit: worst status across scopes, latest within a scope, an unmeasured diff row lives in its own scope', async () => {
  const SC = await import('../ai-house/lib/design-score.mjs');
  const rec = (seq, type, o) => ({ valid: true, seq, recId: 'R' + seq, type, ...o });
  const chk = (status, scope) => [{ id: 'img-alt', category: 'a11y', status, ...(scope ? { scope } : {}) }];
  const at = (records) => SC.analyzeDesign({ product: { id: 'x' }, records, previews: [], approvals: [] }).checks['a11y:img-alt'].status;
  assert.equal(at([rec(1, 'a11y.run', { scope: 'browser', checks: chk('fail', 'http://a') }), rec(2, 'a11y.run', { scope: 'browser', checks: chk('na', 'http://b') })]), 'fail');
  assert.equal(at([rec(1, 'a11y.run', { scope: 'browser', checks: chk('fail', 'http://a') }), rec(2, 'a11y.run', { scope: 'browser', checks: chk('pass', 'http://a') })]), 'pass'); // same scope: latest wins
  assert.equal(at([rec(1, 'a11y.run', { scope: 'browser', checks: chk('fail', 'http://a') }), rec(2, 'a11y.run', { scope: 'static', checks: chk('notrun') })]), 'fail');
  assert.equal(at([rec(1, 'a11y.run', { scope: 'static', checks: chk('notrun') }), rec(2, 'a11y.run', { scope: 'browser', checks: chk('na', 'http://a') })]), 'na');
  // a record WITHOUT row scopes (an older record): its own record-level scope (type + scope + urls) applies
  assert.equal(at([rec(1, 'a11y.run', { scope: 'browser', urls: ['http://a'], checks: chk('fail') }), rec(2, 'a11y.run', { scope: 'browser', urls: ['http://b'], checks: chk('pass') })]), 'fail');
});
test('FIX-2 visual-diff ids carry the locale: one locale pass cannot hide another locale fail', async () => {
  const p = newProduct(); const en = await cap(p, { viewports: '390', themes: 'light' }); const sk = await cap(p, { viewports: '390', themes: 'light', locale: 'sk-SK' }, fakePw({ shot: () => pngOf(390, 40, 4) }));
  decide(V.baselineRequest(p.id, { preview: en.captures[0].previewId }).approvalId); decide(V.baselineRequest(p.id, { preview: sk.captures[0].previewId }).approvalId);
  const one = picture(390, 40, 1); one.data.set([0, 0, 0, 255], 0);
  await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => PNG.encodePng(one) })); // en: one pixel, within the threshold
  await cap(p, { viewports: '390', themes: 'light', locale: 'sk-SK' }, fakePw({ shot: () => pngOf(390, 40, 8) })); // sk: completely different
  const r = V.visualDiff(p.id, { screen: 'Home' }); const ids = r.checks.map((c) => c.id).sort();
  assert.deepEqual(ids, ['visual-diff:Home:light:390', 'visual-diff:Home:light:390:sk-SK']); assert.equal(r.checks.find((c) => c.id.endsWith('sk-SK')).status, 'fail'); assert.equal(r.checks.find((c) => !c.id.endsWith('sk-SK')).status, 'pass');
  assert.equal(D.status(p.id).checks.find((c) => c.id === 'visual-diff:Home:light:390:sk-SK').status, 'fail'); assert.equal(D.status(p.id).checks.find((c) => c.id === 'visual-diff:Home:light:390').status, 'pass');
});
test('FIX-3 screenshot: fullPage with a clip from the top; the recorded size is the DECODED PNG size (never the requested viewport or clip)', async () => {
  const p = newProduct(); const fake = fakePw({ shot: () => pngOf(390, 40, 1) }); // the requested viewport is 844 px high, the browser returned a 40 px picture
  const r = await cap(p, { viewports: '390', themes: 'light' }, fake); const a = fake.log.shots[0];
  assert.equal(a.fullPage, true); assert.equal(a.clip.x, 0); assert.equal(a.clip.y, 0); assert.equal(a.clip.width, 390);
  const m = P.getPreview(p.id, r.captures[0].previewId).manifest; const img = PNG.decodePng(readFileSync(join(P.getPreview(p.id, m.id).dir, 'preview.png')));
  assert.equal(m.capture.viewport.height, img.height); assert.equal(m.capture.viewport.width, img.width); assert.deepEqual(m.capture.image, { width: img.width, height: img.height });
  assert.deepEqual(m.capture.requestedViewport.width, 390); assert.notEqual(m.capture.requestedViewport.height, img.height, 'the requested viewport is kept apart as provenance');
});
test('FIX-4 dedupe only against the head of the key; A -> B -> A makes a new head; the newest capture is chosen by capture time, not by the highest id', async () => {
  const p = newProduct(); const shotA = () => pngOf(390, 40, 1); const shotB = () => pngOf(390, 40, 9);
  const a = await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: shotA })); const b = await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: shotB }));
  const a2 = await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: shotA }));
  assert.equal(a2.captures[0].deduped, false, 'A again is not the superseded A'); assert.notEqual(a2.captures[0].previewId, a.captures[0].previewId); assert.notEqual(a2.captures[0].previewId, b.captures[0].previewId);
  const all = P.listPreviews(p.id); const head = all.filter((x) => !x.supersededBy); assert.equal(head.length, 1); assert.equal(head[0].id, a2.captures[0].previewId); assert.equal(head[0].supersedes, b.captures[0].previewId);
  const again = await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: shotA })); assert.equal(again.captures[0].deduped, true); assert.equal(again.captures[0].previewId, a2.captures[0].previewId, 'the head itself is still reused');
  // locale is part of the key: the same picture with another locale is its own head
  const sk = await cap(p, { viewports: '390', themes: 'light', locale: 'sk-SK' }, fakePw({ shot: shotA })); assert.equal(sk.captures[0].deduped, false);
  // newest by capturedAt: make an older id carry the newest capturedAt
  decide(V.baselineRequest(p.id, { preview: a.captures[0].previewId }).approvalId);
  const mf = (id) => { const { dir } = P.getPreview(p.id, id); return [join(dir, 'manifest.json'), JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))]; };
  const [f2, m2] = mf(a2.captures[0].previewId); m2.capture.capturedAt = '2000-01-01T00:00:00.000Z'; writeFileSync(f2, JSON.stringify(m2));
  const [f1, m1] = mf(b.captures[0].previewId); m1.capture.capturedAt = '2999-01-01T00:00:00.000Z'; writeFileSync(f1, JSON.stringify(m1));
  const r = V.visualDiff(p.id, { screen: 'Home', locale: undefined, theme: 'light', viewport: '390' }); const en = r.results.find((x) => x.key === 'Home:light:390'); assert.equal(en.candidate.previewId, b.captures[0].previewId, 'chosen by capture time');
});
test('FIX-7/8 newest capture == baseline = NOT RUN (BLOCKED, exit 1); an ignore region over the whole picture = N/A, never PASS', async () => {
  const p = newProduct(); const base = await cap(p, { viewports: '390', themes: 'light' }); decide(V.baselineRequest(p.id, { preview: base.captures[0].previewId }).approvalId);
  const same = house(['visual', 'diff', '--product', p.id, '--screen', 'Home']); assert.equal(same.code, 1); assert.match(same.out, /BLOCKED no-new-capture/); assert.match(same.err, /baseline itself/);
  await cap(p, { viewports: '390', themes: 'light' }, fakePw({ shot: () => pngOf(390, 40, 6) }));
  const r = V.visualDiff(p.id, { screen: 'Home', ignore: '0,0,390,40' }); assert.equal(r.results[0].status, 'na'); assert.equal(r.results[0].reason, 'all-ignored'); assert.equal(r.rec, null); assert.equal(r.blocked, 'all-ignored');
  const a = PNG.decodePng(pngOf(8, 8, 1)); const b = PNG.decodePng(pngOf(8, 8, 2)); const d = PNG.diffImages(a, b, { ignore: [{ x: 0, y: 0, w: 8, h: 8 }] }); assert.equal(d.verdict, 'na'); assert.equal(d.compared, 0);
  assert.equal(PNG.comparePng(pngOf(8, 8, 1), pngOf(8, 8, 2), { ignore: [{ x: 0, y: 0, w: 99, h: 99 }] }).verdict, 'na');
  const cli = house(['visual', 'diff', '--product', p.id, '--screen', 'Home', '--ignore', '0,0,390,40']); assert.equal(cli.code, 1); assert.match(cli.out, /BLOCKED all-ignored/);
});
test('FIX-9 `design check visual` needs --screen (usage error, exit 2); with it the same diff as `visual diff`', () => {
  const p = newProduct(); const a = house(['design', 'check', 'visual', '--product', p.id]); assert.equal(a.code, 2); assert.match(a.err, /--screen/);
  const b = house(['design', 'check', 'visual', '--product', p.id, '--screen', 'Home']); assert.equal(b.code, 1); assert.match(b.err, /no screenshot/); assert.doesNotMatch(b.err, /--screen <name>/);
});

// ================================================================ OPT-IN integration: a real Playwright against the demo dashboard
const PWPATH = process.env.AIH_PLAYWRIGHT_PATH;
test('INTEGRATION (opt-in AIH_PLAYWRIGHT_PATH): real capture, a11y, responsive, baseline and diff against the demo dashboard', { skip: PWPATH ? false : 'set AIH_PLAYWRIGHT_PATH to a folder with Playwright to run', timeout: 240000 }, async () => {
  const port = 4596; const dash = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', String(port), '--no-open'], { stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 3000));
    if (!process.env.PLAYWRIGHT_BROWSERS_PATH) { const cand = [join(REAL_HOME, 'Library', 'Caches', 'ms-playwright'), join(REAL_HOME, '.cache', 'ms-playwright'), join(REAL_HOME, 'AppData', 'Local', 'ms-playwright')].find((d) => existsSync(d)); if (cand) process.env.PLAYWRIGHT_BROWSERS_PATH = cand; }
    const p = newProduct('L2'); const url = `http://127.0.0.1:${port}/?sub=prehlad`;
    const tools = V.detectTools({ env: { ...process.env, AIH_CHROME_PATH: 'off' }, productRoot: p.root }); assert.equal(tools.playwright.found, true);
    const c = await V.captureScreen(p.id, { url, screen: 'Overview', fixture: 'demo-data', viewports: '390,1280', themes: 'light,dark', tools });
    assert.equal(c.captures.length, 4); assert.match(c.browser, /^chromium \d+\./);
    const shots = P.listPreviews(p.id); for (const m of shots) { const img = PNG.decodePng(readFileSync(join(P.getPreview(p.id, m.id).dir, 'preview.png'))); assert.equal(img.width, m.capture.viewport.width); assert.equal(img.height, m.capture.viewport.height, 'the recorded height is the decoded PNG height'); assert.equal(img.width, m.capture.image.width); assert.equal(PNG.isBlank(img), false); }
    const a = await V.runBrowserCheck(p.id, 'a11y', { url, tools }); assert.equal(a.checks.length, 24, 'one row per url x theme x frame x id (2 x 2 x 6)'); assert.ok(a.checks.every((x) => ['pass', 'fail', 'na'].includes(x.status) || (x.id === 'touch-targets' && x.status === 'notrun')), JSON.stringify(a.checks)); // touch targets are measured on the phone frames only
    const rs = await V.runBrowserCheck(p.id, 'responsive', { url, tools }); assert.equal(rs.frames.length, 6);
    const base = c.captures.find((x) => x.theme === 'light' && x.width === 390); decide(V.baselineRequest(p.id, { preview: base.previewId }).approvalId);
    const same = await V.captureScreen(p.id, { url, screen: 'Overview', fixture: 'demo-data', viewports: '390', themes: 'light', tools });
    let d = V.visualDiff(p.id, { screen: 'Overview', theme: 'light', viewport: '390', thresholdPct: 100 });
    if (same.captures[0].deduped) { assert.equal(d.results[0].status, 'notrun'); assert.equal(d.results[0].reason, 'no-new-capture'); } else assert.equal(d.results[0].status, 'pass'); // an identical re-capture is reused: nothing new to compare
    await V.captureScreen(p.id, { url: `http://127.0.0.1:${port}/?sub=ulohy`, screen: 'Overview', fixture: 'demo-data', viewports: '390', themes: 'light', tools });
    d = V.visualDiff(p.id, { screen: 'Overview', theme: 'light', viewport: '390', thresholdPct: 0 }); assert.equal(d.results[0].status, 'fail'); assert.ok(d.results[0].diffPreviewId || d.results[0].reason === 'size-mismatch', 'a diff picture, or a size mismatch (the pages have their real, different heights now)');
    assert.equal(S.readRecords(p.id).integrity.status, 'ok');
  } finally { dash.kill(); }
});

// ================================================================ security review fixes (SEC-H1, M1-M3, L1-L5)
test('SEC-H1: a file:// capture is refused in plain-Chrome mode (no request guard); the Chrome CLI call carries a dead proxy', async () => {
  const p = newProduct(); writeFileSync(join(p.root, 'page.html'), '<p>hi</p>');
  const chromeOnly = { playwright: { found: false }, chrome: { found: true, path: '/nonexistent/chrome', version: '1.0' }, installHint: 'x' };
  await assert.rejects(V.captureScreen(p.id, { url: 'file://' + join(p.root, 'page.html'), screen: 'Home', fixture: 'f', viewports: '390', themes: 'light', tools: chromeOnly }), (e) => e.code === 'VISUAL_FILE_NEEDS_PLAYWRIGHT' && e.blocked === true);
  assert.deepEqual(P.listPreviews(p.id), []);
  assert.match(readFileSync(join(REPO, 'ai-house', 'lib', 'visual-capture.mjs'), 'utf8'), /'--proxy-server=http:\/\/127\.0\.0\.1:9'/);
});
test('SEC-M1/M4: Playwright starts sandboxed behind a dead proxy; WebSockets to other hosts are closed', async () => {
  const p = newProduct(); const fake = fakePw(); await cap(p, { viewports: '390', themes: 'light' }, fake);
  assert.equal(fake.log.launchOpts.chromiumSandbox, true); assert.equal(fake.log.launchOpts.proxy.server, 'http://127.0.0.1:9');
  const ctx = fake.log.ctx[0]; assert.equal(typeof ctx.wsHandler, 'function'); const acts = [];
  ctx.wsHandler({ url: () => 'ws://evil.example/s', close: () => acts.push('close'), connectToServer: () => acts.push('connect') });
  ctx.wsHandler({ url: () => 'ws://127.0.0.1:5/s', close: () => acts.push('close2'), connectToServer: () => acts.push('connect2') });
  assert.deepEqual(acts, ['close', 'connect2']);
});
test('SEC-M3: clicks are opt-in; even then submit, form, unlabelled and risky buttons are never clicked', async () => {
  const p = newProduct(); const clicked = [];
  const btns = [{ i: 0, label: 'Open menu', risky: false }, { i: 1, label: 'Save', risky: true }, { i: 2, label: 'button', risky: true }];
  const mk = () => fakePw({ evaluate: { PAGE_BUTTONS: () => btns, PAGE_CLICK_READ: () => 3 } });
  const off = await V.runBrowserCheck(p.id, 'interaction', { url: U, playwright: mk().pw, tools: NOBROWSER }); assert.equal(off.checks[1].status, 'na');
  const on = await V.runBrowserCheck(p.id, 'interaction', { url: U, clicks: true, playwright: mk().pw, tools: NOBROWSER }); assert.equal(on.interactions[0].buttons.filter((b) => b.clicked).length, 1); assert.equal(on.checks[1].status, 'pass'); assert.deepEqual(on.interactions[0].buttons.filter((b) => b.skipped).map((b) => b.label), ['Save', 'button']); void clicked;
  // the page-side filter itself
  const src = readFileSync(join(REPO, 'ai-house', 'lib', 'visual-capture.mjs'), 'utf8'); for (const w of ['save', 'cancel', 'archive', 'leave', 'kick', 'ban', 'trash', 'delete', 'approve', 'reject', 'pay', 'send', 'publish', 'deploy', 'ulo', 'zru', 'odobr', 'archiv', 'smaz', 'vyhod']) assert.ok(new RegExp('SKIP = /[^\\n]*' + w).test(src), w);
  assert.match(src, /closest\('form'\)/); assert.match(src, /!named\(el\)/);
  assert.equal(house(['design', 'check', 'interaction', '--product', p.id, '--url', U, '--clicks']).code, 1); // flag accepted (then BLOCKED: no browser)
  assert.equal(house(['design', 'check', 'interaction', '--product', p.id, '--url', U, '--no-clicks']).code, 2); // the old flag is gone
});
test('SEC-L: records mask personal data in labels and token-like URL segments; capture size is capped; live Control Center ports are refused', async () => {
  const mail = ['jane.doe', 'example.org'].join('@');
  const c = V.judgeA11y([frame({ noIndicator: [`button "${mail}"`] })]).find((x) => x.id === 'focus-visible'); assert.ok(!c.detail.includes(mail), c.detail);
  const u = V.validateCaptureUrl('http://127.0.0.1:4599/share/' + 'a'.repeat(32) + '/view'); assert.equal(u.display, 'http://127.0.0.1:4599/share/…/view'); assert.equal(V.maskPath('/x/0123456789abcdef0123/y'), '/x/…/y');
  const p = newProduct(); const fake = fakePw({ evaluate: { PAGE_LAYOUT: () => ({}) } });
  const tall = fakePw(); tall.pw.chromium.launch = async () => { const b = await fake.pw.chromium.launch(); const nc = b.newContext; b.newContext = async (o) => { const c2 = await nc(o); const np = c2.newPage; c2.newPage = async () => { const pg = await np(); const ev = pg.evaluate; pg.evaluate = async (f, a) => (f && f.name ? ev(f, a) : 99999); return pg; }; return c2; }; return b; };
  await cap(p, { viewports: '390', themes: 'light' }, tall); assert.equal(fake.log.shots[0].clip.height, 4000);
  assert.throws(() => PNG.encodePng({ width: 5000, height: 4000, data: new Uint8Array(4) }), (e) => e.code === 'PNG_TOO_LARGE'); assert.ok(PNG.MAX_PIXELS <= 16 * 1024 * 1024);
  await assert.rejects(cap(p, { url: 'http://127.0.0.1:4520/' }), (e) => e.code === 'VISUAL_LIVE_PORT');
  await assert.rejects(cap(p, { url: 'http://localhost:4510/x' }), (e) => e.code === 'VISUAL_LIVE_PORT');
  await assert.rejects(V.runBrowserCheck(p.id, 'a11y', { url: 'http://127.0.0.1:4520/', playwright: fakePw().pw, tools: NOBROWSER }), (e) => e.code === 'VISUAL_LIVE_PORT');
  const ok = await cap(p, { url: 'http://127.0.0.1:4520/', allowPort: true, viewports: '390', themes: 'light' }); assert.equal(ok.captures.length, 1);
});

test('INTEGRATION (opt-in): a redirect and a WebSocket to another local interface never reach it', { skip: PWPATH ? false : 'set AIH_PLAYWRIGHT_PATH to a folder with Playwright to run', timeout: 120000 }, async (t) => {
  const ext = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!ext) return t.skip('no non-loopback interface on this machine: the guard is covered by the unit tests and the dead proxy');
  const hits = []; const target = http.createServer((rq, rs) => { hits.push(rq.url); rs.end('x'); }); target.on('upgrade', (rq, sock) => { hits.push('ws'); sock.destroy(); });
  await new Promise((r) => target.listen(0, ext.address, r)); const tp = target.address().port;
  const page = http.createServer((rq, rs) => { if (rq.url === '/redir') { rs.writeHead(302, { Location: `http://${ext.address}:${tp}/landed` }); return rs.end(); }
    rs.setHeader('content-type', 'text/html'); rs.end(`<!doctype html><body><h1>hello</h1><img src="http://${ext.address}:${tp}/img.png"><script>new WebSocket('ws://${ext.address}:${tp}/s');fetch('http://${ext.address}:${tp}/f').catch(()=>{})</script>`); });
  await new Promise((r) => page.listen(0, '127.0.0.1', r)); const pp = page.address().port;
  try {
    if (!process.env.PLAYWRIGHT_BROWSERS_PATH) { const cand = [join(REAL_HOME, 'Library', 'Caches', 'ms-playwright'), join(REAL_HOME, '.cache', 'ms-playwright')].find((d) => existsSync(d)); if (cand) process.env.PLAYWRIGHT_BROWSERS_PATH = cand; }
    const p = newProduct(); const tools = V.detectTools({ env: { ...process.env, AIH_CHROME_PATH: 'off' }, productRoot: p.root });
    await V.captureScreen(p.id, { url: `http://127.0.0.1:${pp}/`, screen: 'Ext', fixture: 'f', viewports: '390', themes: 'light', tools }); // loopback still works through the dead proxy
    await assert.rejects(V.captureScreen(p.id, { url: `http://127.0.0.1:${pp}/redir`, screen: 'Ext', fixture: 'f', viewports: '390', themes: 'light', tools }), (e) => ['VISUAL_URL_REFUSED', 'VISUAL_LOAD_FAILED'].includes(e.code)); // a redirect is not re-routed by Playwright: the dead proxy stops it (load fails)
    assert.deepEqual(hits, [], 'the other interface was never contacted: ' + hits.join(','));
  } finally { page.close(); target.close(); }
});

// ---------------------------------------------------------------- opt-in: the focus-indicator judge against a REAL browser (own loopback server on a random port, Playwright chromium.launch only)
const FOCUS_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>focus</title><style>
body{font:16px sans-serif;margin:24px;background:#fff;color:#111} button,a,input{margin:14px;padding:6px 10px;outline:none;background:#fff;color:#111;border:1px solid #bbb}
#okout:focus-visible{outline:3px solid #0050d0;outline-offset:2px}
#oksh:focus-visible{box-shadow:0 0 0 3px #0050d0}
#okbg:focus-visible{background:#000;color:#fff}
#okuA{}#okuA:focus-visible{text-decoration:underline}
.wrap{display:inline-block;padding:8px}.wrap:focus-within{outline:3px solid #0050d0}
#badnone{}
#badthin:focus-visible{outline:1px solid #0050d0}
#badsh{box-shadow:0 0 0 3px #888}
#badtiny:focus-visible{background:#fefefe}
.clip{display:inline-block;overflow:hidden;margin:14px}.clip button{margin:0}.clip button:focus-visible{outline:3px solid #0050d0;outline-offset:0}
</style><body>
<button id="okout">okout</button><button id="oksh">oksh</button><button id="okbg">okbg</button>
<span class="wrap"><button id="okwithin">okwithin</button></span>
<button id="badnone">badnone</button><button id="badthin">badthin</button><button id="badsh">badsh</button><button id="badtiny">badtiny</button>
<span class="clip"><button id="badclip">badclip</button></span></body></html>`;
test('INTEGRATION (opt-in): the focus judge compares before / after, sees :focus-within rings, needs a visible change and ignores rings clipped by overflow:hidden', { skip: PWPATH ? false : 'set AIH_PLAYWRIGHT_PATH to a folder with Playwright to run', timeout: 120000 }, async () => {
  const page = http.createServer((rq, rs) => { rs.setHeader('content-type', 'text/html'); rs.end(FOCUS_PAGE); });
  await new Promise((r) => page.listen(0, '127.0.0.1', r)); const pp = page.address().port;
  try {
    if (!process.env.PLAYWRIGHT_BROWSERS_PATH) { const cand = [join(REAL_HOME, 'Library', 'Caches', 'ms-playwright'), join(REAL_HOME, '.cache', 'ms-playwright')].find((d) => existsSync(d)); if (cand) process.env.PLAYWRIGHT_BROWSERS_PATH = cand; }
    const p = newProduct(); const tools = V.detectTools({ env: { ...process.env, AIH_CHROME_PATH: 'off' }, productRoot: p.root });
    const r = await V.runBrowserCheck(p.id, 'a11y', { url: `http://127.0.0.1:${pp}/`, frames: 'desktop', themes: 'light', tools });
    const bad = r.frames[0].noIndicator.join(' | '); const f = r.checks.find((c) => c.id === 'focus-visible');
    for (const id of ['badnone', 'badthin', 'badsh', 'badtiny', 'badclip']) assert.ok(bad.includes('#' + id), id + ' has NO visible focus: ' + bad);
    for (const id of ['okout', 'oksh', 'okbg', 'okwithin']) assert.ok(!bad.includes('#' + id), id + ' has a visible focus: ' + bad);
    assert.equal(f.status, 'fail'); assert.match(bad, /badclip.*ring clipped/);
  } finally { page.close(); }
});

test('INTEGRATION (opt-in): a page taller than the viewport is really captured down to its height (fullPage + clip), the recorded height equals the PNG height; a very tall page is capped', { skip: PWPATH ? false : 'set AIH_PLAYWRIGHT_PATH to a folder with Playwright to run', timeout: 120000 }, async () => {
  const page = http.createServer((rq, rs) => { rs.setHeader('content-type', 'text/html'); const h = rq.url.startsWith('/huge') ? 9000 : 2500; rs.end(`<!doctype html><meta charset="utf-8"><style>body{margin:0}header{position:sticky;top:0;height:60px;background:#036;color:#fff}.t{height:${h}px;background:linear-gradient(#fff,#c33)}</style><header>sticky</header><div class="t">tall</div>`); });
  await new Promise((r) => page.listen(0, '127.0.0.1', r)); const pp = page.address().port;
  try {
    if (!process.env.PLAYWRIGHT_BROWSERS_PATH) { const cand = [join(REAL_HOME, 'Library', 'Caches', 'ms-playwright'), join(REAL_HOME, '.cache', 'ms-playwright')].find((d) => existsSync(d)); if (cand) process.env.PLAYWRIGHT_BROWSERS_PATH = cand; }
    const p = newProduct(); const tools = V.detectTools({ env: { ...process.env, AIH_CHROME_PATH: 'off' }, productRoot: p.root });
    const c = await V.captureScreen(p.id, { url: `http://127.0.0.1:${pp}/tall`, screen: 'Tall', fixture: 'f', viewports: '390', themes: 'light', tools });
    const m = P.getPreview(p.id, c.captures[0].previewId); const img = PNG.decodePng(readFileSync(join(m.dir, 'preview.png')));
    assert.ok(img.height >= 2500 && img.height <= 2700, 'the whole page (about 2560 px) is in the picture, not just the 844 px viewport: ' + img.height); assert.equal(m.manifest.capture.viewport.height, img.height); assert.equal(m.manifest.capture.requestedViewport.height, img.height, 'the requested clip equals what the browser returned (kept as provenance)');
    const h = await V.captureScreen(p.id, { url: `http://127.0.0.1:${pp}/huge`, screen: 'Huge', fixture: 'f', viewports: '390', themes: 'light', tools });
    const mh = P.getPreview(p.id, h.captures[0].previewId); const ih = PNG.decodePng(readFileSync(join(mh.dir, 'preview.png'))); assert.equal(ih.height, V.MAX_CAPTURE_HEIGHT); assert.equal(mh.manifest.capture.viewport.height, ih.height);
  } finally { page.close(); }
});
