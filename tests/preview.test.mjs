// App previews (Extension 4, slice P1b): allow-list sanitiser corpus, limits, PNG magic, screenshot refusal, review mapping, one-time tickets,
// server-side theme, PII warnings, Windows path handling (pure) and the `house.mjs preview` CLI. Temporary HOME only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, IS_WIN, tempHome, baseEnv, run } from './helpers.mjs';

const HOME = tempHome('aih-prev-');
const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(AIH, { recursive: true });
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const P = await import('../ai-house/lib/preview.mjs');
const { t } = await import('../ai-house/lib/i18n.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));

let n = 0;
const init = () => { const d = join(HOME, 'work', 'p' + ++n); mkdirSync(d, { recursive: true }); return S.productInit({ name: 'App ' + n, root: d }).product; };
const B = (s) => Buffer.from(s, 'utf8');
const GOOD = `<!doctype html>
<html lang="en"><head><title>Login</title><style>
:root{--bg:#fff} [data-theme=dark] body{background:#111;color:#eee}
body{font-family:sans-serif;background:var(--bg) url(data:image/png;base64,iVBORw0KGgo=) no-repeat}
</style></head>
<body style="margin:0;padding:8px"><h1 class="t" data-x="1" aria-label="Login">Login</h1>
<label for="u">User</label><input id="u" type="text" placeholder="jane@example.com"><button type="button" class="primary">Sign in</button>
<table><tr><td colspan="2">Row</td></tr></table>
<img alt="logo" src="data:image/svg+xml;base64,PHN2Zy8+" width="24" height="24">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="20" height="20"><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient></defs>
<rect x="0" y="0" width="10" height="10" fill="url(#g)"/><use href="#g"/><text x="1" y="5" font-size="3">Hi</text></svg>
</body></html>`;
const codes = (html, fmt = 'html') => P.sanitizePreview(B(html), fmt).errors.map((e) => e.code);
const png = () => { const b = Buffer.alloc(40); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(1, 16); b.writeUInt32BE(1, 20); return b; };
const add = (productId, html = GOOD, o = {}) => P.previewAdd({ productId, buf: B(html), filename: 'mock.html', screen: 'login', title: 'Login screen', ...o });

// ---------------------------------------------------------------- sanitiser: accepted
test('sanitiser: a realistic mockup (inline <style>, style=, inline SVG, data: images, #id) passes', () => {
  const r = P.sanitizePreview(B(GOOD), 'html'); assert.deepEqual(r.errors, []); assert.equal(r.ok, true);
  assert.equal(P.sanitizePreview(B('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><circle cx="0" cy="0" r="1" fill="#f00"/></svg>'), 'svg').ok, true);
  assert.equal(P.sanitizePreview(B('<?xml version="1.0" encoding="UTF-8"?><svg width="1" height="1"><g/></svg>'), 'svg').ok, true);
  assert.equal(P.sanitizePreview(B('<p>a < b and 1<2</p>'), 'html').ok, true, '"<" followed by a non-letter is text');
});

// ---------------------------------------------------------------- sanitiser: rejected (every construct of plan 6)
test('sanitiser: rejects links, meta, base, link, form, iframe, object, embed, script, foreignObject, animate, set and friends', () => {
  const cases = {
    '<a href="https://x.test">x</a>': 'tag-a', '<a>x</a>': 'tag-a', '<meta charset="utf-8">': 'tag', '<base href="/">': 'tag', '<link rel="stylesheet" href="x.css">': 'tag', '<form action="/x"></form>': 'tag',
    '<iframe src="data:text/html,x"></iframe>': 'tag', '<object data="x"></object>': 'tag', '<embed src="x">': 'tag', '<script>1</script>': 'tag', '<svg><foreignObject><p>x</p></foreignObject></svg>': 'tag',
    '<svg><animate attributeName="x"/></svg>': 'tag', '<svg><set attributeName="x" to="1"/></svg>': 'tag', '<svg><animateMotion/></svg>': 'tag', '<svg><animateTransform/></svg>': 'tag',
    '<math><mi>x</mi></math>': 'tag', '<noscript>x</noscript>': 'tag', '<textarea>x</textarea>': 'tag',
  };
  for (const [html, code] of Object.entries(cases)) assert.ok(codes(html).includes(code), html + ' -> ' + codes(html));
});
test('sanitiser: rejects event handlers, srcset, bad URLs - also entity-encoded, case-mixed and whitespace tricks', () => {
  const cases = [
    ['<p onclick="x()">', 'event'], ['<img src="data:image/png;base64,AA" onerror=x>', 'event'], ['<svg ONLOAD="x"></svg>', 'event'], ['<p/onmouseover=x>', 'event'], ['<img srcset="a.png 1x">', 'srcset'],
    ['<img src="https://x.test/a.png">', 'url'], ['<img src="javascript:alert(1)">', 'url'], ['<img src="jav&#x61;script:alert(1)">', 'url'], ['<img src="&#106;avascript:1">', 'url'], ['<img src="javascript&colon;alert(1)">', 'url'],
    ['<img src="java&Tab;script:1">', 'url'], ['<img src=" javascript:1">', 'url'], ['<img src="data:text/html;base64,AA">', 'url'], ['<img src="data:image/gif;base64,AA">', 'url'], ['<img src="//x.test/a.png">', 'url'], ['<img src="a.png">', 'url'],
    ['<img src="&bogus;x">', 'url-entity'], ['<svg><use href="http://x.test/s.svg#a"/></svg>', 'url'], ['<svg><use href="https://x.test/s.svg#a"></use></svg>', 'url'], ['<svg><use xlink:href="http://x.test/#a"/></svg>', 'url'],
    ['<svg><use xlink:href="data:image/svg+xml;base64,AA"/></svg>', 'url'], ['<svg><image href="http://x.test/a.png"/></svg>', 'url'], ['<div href="#a">', 'attr'], ['<div src="data:image/png;base64,AA">', 'attr'],
    ['<img src="x" xlink:href="#a">', 'attr'], ['<div "onclick=x>', 'attr-name'], ['<div formaction="/x">', 'attr'], ['<input type="image" src="data:image/png;base64,AA">', 'attr-value'], ['<svg xmlns="http://evil.test/ns"></svg>', 'attr'],
  ];
  for (const [html, code] of cases) assert.ok(codes(html).includes(code), html + ' -> ' + codes(html));
});
test('sanitiser: rejects CSS @import, url() other than data:image, any backslash escape (also `\\68 ttps`), remote functions - in <style>, style= and SVG attributes', () => {
  const css = [
    '@import "x.css";', '@IMPORT url(data:image/png;base64,AA);', '@/**/import "x";', 'a{background:url(https://x.test/a.png)}', "a{background:url('//x.test/a.png')}", 'a{background:URL(http://x.test)}', 'a{background:url( javascript:alert(1) )}',
    'a{background:u\\72l(http://x.test)}', 'a{background:\\68 ttps://x.test}', 'a{content:"\\68 ttp"}', 'a{background:image-set("x.png" 1x)}', 'a{background:-webkit-image-set(url(x.png) 1x)}', 'a{width:expression(alert(1))}',
    'a{-moz-binding:url(x)}', 'a{background:url(data:text/html,x)}', 'a{background:url(data:image/gif;base64,AA)}', 'a{background:url(/*x*/http://x.test)}', 'a{b:url(}', '/* open',
  ];
  for (const c of css) { assert.ok(codes(`<style>${c}</style>`).length > 0, '<style> ' + c); }
  for (const c of ['background:url(https://x.test/a.png)', 'background:\\68 ttps://x', 'background:url(&#104;ttp://x.test)', 'background:u&#x72;l(http://x.test/a)', 'width:expression(1)']) assert.ok(codes(`<p style="${c}">`).length > 0, 'style= ' + c);
  assert.ok(codes('<svg><rect fill="url(http://x.test/g)"/></svg>').includes('css-url'));
  assert.ok(codes('<svg><rect fill="url(#g)"/></svg>').length === 0, 'url(#id) in an SVG attribute is fine');
  assert.ok(codes('<style>a{color:red}</style>').length === 0);
  assert.ok(codes('<style>a>b{color:red}/* <b> */</style>').includes('style-lt'), '"<" inside <style> would hide markup from a foreign-content parser');
  assert.ok(codes('<svg><style>/*<script>x</script>*/</style></svg>').includes('style-lt'));
});
test('sanitiser: tokenizer edge cases (comments, CDATA, DOCTYPE, unterminated, NUL, UTF-16, end tags)', () => {
  for (const [html, code] of [['<!--> <script>', 'comment-bad'], ['<!---> x', 'comment-bad'], ['<!-- x --!> <p onclick=1> -->', 'comment-bad'], ['<!-- never closed', 'unterminated'], ['<![CDATA[x]]>', 'markup-decl'], ['<!DOCTYPE svg PUBLIC "x" "y">', 'markup-decl'],
    ['<?php x ?>', 'pi'], ['<p title="x', 'unterminated'], ['<p', 'unterminated'], ['</ p>', 'end-tag'], ['</p x=1>', 'end-tag-attrs'], ['just text', 'not-html']]) assert.ok(codes(html).includes(code), html + ' -> ' + codes(html));
  assert.equal(P.sanitizePreview(Buffer.from('<p>\u0000</p>'), 'html').errors[0].code, 'nul');
  assert.equal(P.sanitizePreview(Buffer.from([0xff, 0xfe, 0x3c, 0x00]), 'html').errors[0].code, 'utf16');
  assert.equal(P.sanitizePreview(B('<div>x</div>'), 'svg').errors[0].code, 'svg-root');
  assert.equal(P.sanitizePreview(B(''), 'html').errors[0].code, 'empty');
  assert.equal(P.sanitizePreview(B('<p>x</p>'), 'exe').errors[0].code, 'ext');
});
test('sanitiser: errors carry the line and a reason so the designer can fix the mockup', () => {
  const r = P.sanitizePreview(B('<div>\n<p>ok</p>\n<a href="x">bad</a>\n<img src="http://x.test/a.png">\n</div>'), 'html');
  assert.deepEqual(r.errors.map((e) => [e.line, e.code]), [[3, 'tag-a'], [4, 'url']]);
  assert.ok(r.errors.every((e) => typeof e.reason === 'string' && e.reason.length > 5));
  const many = P.sanitizePreview(B('<a>'.repeat(500)), 'html'); assert.ok(many.errors.length <= 50, 'the error list is capped');
});

// ---------------------------------------------------------------- limits, PNG, PII, kinds
test('limits: 1 MB per file, 200 previews per product', () => {
  assert.equal(P.sanitizePreview(Buffer.alloc(P.MAX_FILE_BYTES + 1, 0x61), 'html').errors[0].code, 'too-large');
  assert.equal(P.sanitizePreview(B('<p>' + 'a'.repeat(P.MAX_FILE_BYTES - 20) + '</p>'), 'html').ok, true);
  const p = init(); const root = join(S.productDir(p.id), 'previews'); mkdirSync(root, { recursive: true });
  for (let i = 1; i <= P.MAX_PREVIEWS; i++) mkdirSync(join(root, String(i).padStart(3, '0') + '-x'));
  assert.throws(() => add(p.id), (e) => e.code === 'LIMIT_PREVIEWS');
});
test('PNG: magic bytes + IHDR are checked; a PNG cannot pass as HTML and vice versa', () => {
  assert.equal(P.sanitizePreview(png(), 'png').ok, true);
  const bad = png(); bad[1] = 0x51; assert.equal(P.sanitizePreview(bad, 'png').errors[0].code, 'png-bad');
  assert.equal(P.sanitizePreview(B('<html></html>'), 'png').errors[0].code, 'png-bad');
  assert.equal(P.sanitizePreview(png(), 'html').ok, false);
  const p = init(); const r = P.previewAdd({ productId: p.id, buf: png(), filename: 'shot.PNG', screen: 'home', title: 'Home' });
  assert.equal(r.manifest.kind, 'mockup-image'); assert.equal(r.manifest.file, 'preview.png');
});
test('PII-like strings warn (line + type, value never echoed) but do not reject; example.com is synthetic', () => {
  const html = '<p>Contact jane.doe@' + 'gmail.com</p>\n<p>IBAN SK31 1200 0000 1987 4263 7541</p>\n<p>Tel +421 905 123 456</p>\n<p>ok@example.com</p>\n<style>a{width:12345678901px}</style>';
  const r = P.sanitizePreview(B(html), 'html'); assert.equal(r.ok, true);
  assert.deepEqual(r.warnings.map((w) => [w.line, w.code]), [[1, 'email'], [2, 'iban'], [3, 'phone']]);
  assert.ok(!JSON.stringify(r.warnings).includes('gmail'));
});
test('kind=screenshot cannot be created by preview add; unknown kinds and bad inputs are refused', () => {
  const p = init();
  assert.throws(() => add(p.id, GOOD, { kind: 'screenshot' }), (e) => e.code === 'SCREENSHOT_NOT_ALLOWED');
  assert.throws(() => add(p.id, GOOD, { kind: 'nope' }), (e) => e.code === 'INVALID_KIND');
  assert.throws(() => add(p.id, GOOD, { title: '  ' }), (e) => e.code === 'INVALID_TITLE');
  assert.throws(() => add(p.id, GOOD, { screen: '../x' }), (e) => e.code === 'INVALID_SCREEN');
  assert.throws(() => add(p.id, GOOD, { themes: 'dark,neon' }), (e) => e.code === 'INVALID_THEMES');
  assert.throws(() => add(p.id, '<a href=x>'), (e) => e.code === 'SANITIZER' && e.errors[0].code === 'tag-a');
  assert.throws(() => P.previewAdd({ productId: p.id, buf: B(GOOD), filename: 'x.exe', screen: 's', title: 't' }), (e) => e.code === 'SANITIZER' && e.errors[0].code === 'ext');
  assert.deepEqual(P.listPreviews(p.id), [], 'nothing was stored for refused files');
});

// ---------------------------------------------------------------- store, supersedes, review
test('previewAdd: manifest fields, folder layout, chain record with attestation nonce, duplicate refusal', () => {
  const p = init(); const r = add(p.id, GOOD, { note: 'first', themes: 'light,dark', claimedBy: 'ui-designer' }); const m = r.manifest;
  assert.match(m.id, /^p-001$/); assert.equal(m.iteration, 1); assert.equal(m.status, 'draft'); assert.equal(m.kind, 'mockup-html'); assert.deepEqual(m.themes, ['light', 'dark']);
  assert.deepEqual(m.frames, ['phone', 'tablet', 'desktop']); assert.equal(m.author, null); assert.equal(m.claimedBy, 'ui-designer'); assert.equal(m.approvalId, null); assert.equal(m.supersedes, null);
  assert.equal(m.bytes, Buffer.byteLength(GOOD)); assert.match(m.sha256, /^[a-f0-9]{64}$/); assert.equal(m.provenance.source, 'mock.html');
  const dir = join(S.productDir(p.id), 'previews', '001-login-screen');
  assert.deepEqual(readdirSync(dir).sort(), ['manifest.json', 'preview.html']); assert.equal(readFileSync(join(dir, 'preview.html'), 'utf8'), GOOD);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')), m);
  const rec = S.readRecords(p.id, { type: 'preview.added' }).records; assert.equal(rec.length, 1); assert.equal(rec[0].previewId, 'p-001'); assert.equal(rec[0].recId, r.recId); assert.equal(rec[0].nonceHash, S.nonceHash(r.nonce));
  assert.equal(S.verifyChain(p.id).status, 'ok');
  assert.throws(() => add(p.id), (e) => e.code === 'DUPLICATE' && e.vars.id === 'p-001');
  assert.equal(add(p.id, GOOD.replace('Login', 'Sign in'), { title: 'Second', screen: 'signup' }).manifest.id, 'p-002');
  assert.deepEqual(P.listPreviews(p.id).map((x) => x.id), ['p-001', 'p-002']); assert.deepEqual(P.listPreviews(p.id, { status: 'approved' }), []);
});
test('--supersedes: iteration + 1, always a NEW design approval bound to the new preview, the old one links forward', () => {
  const p = init(); const a = add(p.id, GOOD, { review: true }).manifest; assert.equal(a.status, 'in-review'); assert.ok(a.approvalId);
  const ap = M.getApproval(a.approvalId); assert.equal(ap.kind, 'design'); assert.deepEqual(ap.subject, { productId: p.id, previewId: a.id, rev: a.sha256 }); assert.equal(ap.status, 'PENDING');
  const b = add(p.id, GOOD.replace('Login', 'Log in'), { supersedes: a.id }).manifest; // no --review: a new iteration still opens an approval
  assert.equal(b.iteration, 2); assert.equal(b.supersedes, a.id); assert.equal(b.status, 'in-review'); assert.ok(b.approvalId && b.approvalId !== a.approvalId);
  assert.deepEqual(M.getApproval(b.approvalId).subject, { productId: p.id, previewId: b.id, rev: b.sha256 }); // L3: bound to the file hash
  assert.equal(P.getPreview(p.id, a.id).manifest.supersededBy, b.id);
  assert.throws(() => add(p.id, GOOD.replace('Login', 'X'), { supersedes: 'p-099' }), (e) => e.code === 'NOT_FOUND');
  assert.throws(() => add(p.id, GOOD.replace('Login', 'Y'), { supersedes: a.id, screen: 'other' }), (e) => e.code === 'SCREEN_MISMATCH');
});
test('previewReview: approve / changes (comment required) / reject map to the design approval and the manifest; decidedVia is mandatory', () => {
  const p = init(); const events = [];
  const mk = (title, extra = {}) => add(p.id, GOOD.replace('Login', title), { title, review: true, ...extra }).manifest;
  const a = mk('A'); assert.throws(() => P.previewReview(p.id, a.id, 'approve', ''), (e) => e.code === 'VIA_REQUIRED');
  assert.throws(() => P.previewReview(p.id, a.id, 'maybe', '', { decidedVia: 'gui' }), (e) => e.code === 'INVALID_VERDICT');
  assert.throws(() => P.previewReview(p.id, a.id, 'changes', '  ', { decidedVia: 'gui' }), (e) => e.code === 'COMMENT_REQUIRED');
  assert.equal(M.getApproval(a.approvalId).status, 'PENDING', 'a refused review changes nothing');
  const r1 = P.previewReview(p.id, a.id, 'approve', 'looks good', { decidedVia: 'gui', emit: (e) => events.push(e) });
  assert.equal(r1.manifest.status, 'approved'); const ap = M.getApproval(a.approvalId); assert.equal(ap.status, 'APPROVED'); assert.equal(ap.decidedVia, 'gui');
  assert.deepEqual(events, [{ type: 'preview.reviewed', meta: { id: a.id, verdict: 'approve' } }]);
  assert.throws(() => P.previewReview(p.id, a.id, 'approve', '', { decidedVia: 'gui' }), (e) => e.code === 'ALREADY_DECIDED');
  const b = mk('B'); const r2 = P.previewReview(p.id, b.id, 'changes', 'make the button bigger', { decidedVia: 'gui' });
  assert.equal(r2.manifest.status, 'changes-requested'); assert.equal(M.getApproval(b.approvalId).status, 'REJECTED'); assert.match(M.getApproval(b.approvalId).decisionNote, /make the button bigger/); assert.equal(r2.manifest.review.verdict, 'changes');
  const c = mk('C'); const r3 = P.previewReview(p.id, c.id, 'reject', '', { decidedVia: 'gui' }); assert.equal(r3.manifest.status, 'rejected'); assert.equal(M.getApproval(c.approvalId).status, 'REJECTED');
  const d = add(p.id, GOOD.replace('Login', 'D'), { title: 'D' }).manifest; assert.equal(d.status, 'draft'); // a draft gets its approval opened by the review
  const r4 = P.previewReview(p.id, d.id, 'approve', '', { decidedVia: 'gui' }); assert.ok(r4.manifest.approvalId); assert.equal(M.getApproval(r4.manifest.approvalId).status, 'APPROVED');
  const e = mk('E'); assert.throws(() => P.previewReview(p.id, e.id, 'approve', '', { decidedVia: 'chat' }), (x) => x.code === 'COMMENT_REQUIRED', 'a chat decision needs the owner\'s words');
  assert.equal(P.previewReview(p.id, e.id, 'approve', 'the owner said yes', { decidedVia: 'chat' }).approval.decidedVia, 'chat');
  const types = S.readRecords(p.id, { type: 'preview.reviewed' }).records.map((x) => x.verdict); assert.deepEqual(types, ['approve', 'changes', 'reject', 'approve', 'approve']);
  assert.equal(S.verifyChain(p.id).status, 'ok');
});

// ---------------------------------------------------------------- security fix cycle (M1, M2, L1, L2, L3)
test('M1: <title> is raw text, every HTML comment is refused (parser differential corpus)', () => {
  const bad = ['<title><!--</title><img src=x onerror=alert(1)><meta http-equiv=refresh content=0>--></title>', '<div><title><!--</title><iframe src=http://evil>--></title></div>',
    '<select><title><!--</title><iframe src=http://evil>--></title></select>', '<table><title><!--</title><iframe src=http://evil>--></title></table>', '<svg><desc><title><!--</title><iframe src=http://evil>--></title></desc></svg>',
    '<title><div title="</title><a href=//evil>x</a>"></title>', "<title><span class='</title><iframe src=//evil>'></title>", '<p>x</p><!-- c -->', '<p>x</p><!---->', '<title>a<b>c</title>', '<title>never closed'];
  for (const html of bad) assert.equal(P.sanitizePreview(B(html), 'html').ok, false, html);
  assert.ok(codes('<title><!--</title><img src=x>--></title>').includes('title-lt'));
  assert.ok(codes('<p><!-- c --></p>').includes('comment'));
  assert.equal(P.sanitizePreview(B('<html><head><title>Login &lt;1&gt; a/b</title></head><body>x</body></html>'), 'html').ok, true, 'a plain title is fine');
  assert.equal(P.sanitizePreview(B('<svg xmlns="http://www.w3.org/2000/svg"><title>Icon</title><desc>d</desc></svg>'), 'svg').ok, true);
});
test('L1: more than 200 url( occurrences is refused fast (no quadratic scan)', () => {
  const t0 = Date.now(); const html = '<style>' + 'url('.repeat(40000) + '</style><p>x</p>';
  assert.ok(codes(html).includes('css-many')); assert.ok(Date.now() - t0 < 2000, 'took ' + (Date.now() - t0) + ' ms');
  assert.equal(P.sanitizePreview(B('<style>a{background:url(#a)} b{background:url(#b)}</style><p>x</p>'), 'html').ok, true);
});
test('M2/L3: previewReview refuses an approval that is not the design approval of this very preview and file', () => {
  const p = init(); const q = init();
  const a = add(p.id, GOOD, { review: true, title: 'A' }).manifest;
  const other = add(p.id, GOOD.replace('Login', 'Other'), { review: true, title: 'O' }).manifest;
  const setAp = (m, id) => { const f = join(S.productDir(p.id), 'previews', readdirSync(join(S.productDir(p.id), 'previews')).find((x) => x.startsWith(m.id.slice(2) + '-')), 'manifest.json'); const j = JSON.parse(readFileSync(f, 'utf8')); j.approvalId = id; writeFileSync(f, JSON.stringify(j)); };
  const wrong = [M.approvalRequest({ kind: 'plan', title: 't', reason: 'r', subject: { productId: p.id } }).id, // other kind
    M.approvalRequest({ kind: 'design', title: 't', reason: 'r', subject: { productId: q.id, previewId: a.id, rev: a.sha256 } }).id, // other product
    other.approvalId, // other preview
    M.approvalRequest({ kind: 'design', title: 't', reason: 'r', subject: { productId: p.id, previewId: a.id, rev: '0'.repeat(64) } }).id, // other file hash
    M.approvalRequest({ kind: 'design', title: 't', reason: 'r', subject: { productId: p.id, previewId: a.id } }).id, // no hash
    'ap-does-not-exist'];
  for (const id of wrong) { setAp(a, id); assert.throws(() => P.previewReview(p.id, a.id, 'approve', '', { decidedVia: 'gui' }), (e) => e.code === 'APPROVAL_MISMATCH' && e.status === 409, id); }
  assert.equal(M.getApproval(other.approvalId).status, 'PENDING', 'a foreign approval is never decided');
  setAp(a, M.approvalRequest({ kind: 'design', title: 't', reason: 'r', subject: { productId: p.id, previewId: a.id, rev: a.sha256 } }).id);
  assert.equal(P.previewReview(p.id, a.id, 'approve', '', { decidedVia: 'gui' }).manifest.status, 'approved');
});
test('L2: a FIFO in place of the preview file is refused without blocking', { skip: IS_WIN }, async () => {
  const { execFileSync } = await import('node:child_process'); const { unlinkSync } = await import('node:fs');
  const { p, m, dir } = fresh(); const tk = P.issueTicket(p.id, m.id, 'light');
  unlinkSync(join(dir, 'preview.html')); execFileSync('mkfifo', [join(dir, 'preview.html')]);
  assert.throws(() => P.redeemTicket(tk.ticket), (e) => e.code === 'NOT_FILE' && e.status === 409);
});

// ---------------------------------------------------------------- server-side theme
test('theme: applied server-side on <html> (existing data-theme replaced, comments ignored, no script), wrapper for image kinds', () => {
  const mf = { kind: 'mockup-html', file: 'preview.html' };
  const dark = P.renderPreview(mf, B(GOOD), { theme: 'dark' }); const text = dark.buf.toString('utf8');
  assert.match(text, /<html lang="en" data-theme="dark"><style>:root\{color-scheme:dark\}<\/style>/); assert.equal(dark.contentType, 'text/html; charset=utf-8'); assert.ok(!/<script/i.test(text));
  assert.match(P.renderPreview(mf, B(GOOD), { theme: 'light' }).buf.toString('utf8'), /data-theme="light"/);
  const re = P.renderPreview(mf, B('<!doctype html><html data-theme="light" class=x DATA-THEME=bad><body>x</body></html>'), { theme: 'dark' }).buf.toString('utf8');
  assert.equal((re.match(/data-theme/gi) || []).length, 1); assert.match(re, /<html class=x data-theme="dark">/);
  const c = P.renderPreview(mf, B('<!-- <html lang="x"> --><!doctype html><html><body>x</body></html>'), { theme: 'dark' }).buf.toString('utf8'); assert.match(c, /<!-- <html lang="x"> -->/); assert.match(c, /<html data-theme="dark">/);
  const bare = P.renderPreview(mf, B('<div>x</div>'), { theme: 'dark' }).buf.toString('utf8'); assert.match(bare, /^<!doctype html><html data-theme="dark"><style>/); assert.match(bare, /<div>x<\/div>$/);
  assert.match(P.renderPreview(mf, B(GOOD), { theme: 'evil" onload="x' }).buf.toString('utf8'), /data-theme="light"/, 'an unknown theme falls back to light');
  const img = P.renderPreview({ kind: 'mockup-image', file: 'preview.png' }, png(), { theme: 'dark' }).buf.toString('utf8');
  assert.match(img, /<img alt="" src="data:image\/png;base64,/); assert.match(img, /data-theme="dark"/);
  assert.match(P.renderPreview({ kind: 'mockup-image', file: 'preview.svg' }, B('<svg/>'), {}).buf.toString('utf8'), /data:image\/svg\+xml;base64,/);
  assert.equal(P.renderPreview(mf, B(GOOD), { theme: 'dark' }).buf.toString('utf8'), text, 'pure and deterministic');
  const h = P.previewHeaders(); assert.match(h['Content-Security-Policy'], /^sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:/); assert.equal(h['X-Frame-Options'], 'SAMEORIGIN'); assert.equal(h['Cache-Control'], 'no-store');
});

// ---------------------------------------------------------------- tickets
const fresh = (themes = 'light,dark') => { const p = init(); const m = add(p.id, GOOD, { themes }).manifest; return { p, m, dir: join(S.productDir(p.id), 'previews', '001-login-screen') }; };
test('tickets: 32 random bytes, single use (even after a failure), bound to a theme, TTL 60 s, themed output after the sha check', () => {
  const { p, m } = fresh(); const tk = P.issueTicket(p.id, m.id, 'dark');
  assert.match(tk.ticket, /^[a-f0-9]{64}$/); assert.equal(tk.ttlMs, 60000); assert.notEqual(tk.ticket, P.issueTicket(p.id, m.id, 'dark').ticket);
  const r = P.redeemTicket(tk.ticket); assert.match(r.buf.toString('utf8'), /data-theme="dark"/); assert.equal(r.contentType, 'text/html; charset=utf-8'); assert.deepEqual(r.manifest, { id: m.id, kind: 'mockup-html', status: 'draft' }); assert.equal(r.theme, 'dark');
  assert.throws(() => P.redeemTicket(tk.ticket), (e) => e.code === 'TICKET_INVALID' && e.status === 404, 'single use');
  const light = P.redeemTicket(P.issueTicket(p.id, m.id, 'light').ticket); assert.match(light.buf.toString('utf8'), /data-theme="light"/); // theme change = a new ticket
  const now = Date.now(); const t2 = P.issueTicket(p.id, m.id, 'light', { now });
  assert.throws(() => P.redeemTicket(t2.ticket, { now: now + 60001 }), (e) => e.code === 'TICKET_EXPIRED' && e.status === 410);
  assert.throws(() => P.redeemTicket(t2.ticket, { now }), (e) => e.code === 'TICKET_INVALID', 'an expired ticket is consumed too');
  for (const bad of ['', 'abc', null, undefined, 'g'.repeat(64), '../../etc/passwd', 'a'.repeat(63)]) assert.throws(() => P.redeemTicket(bad), (e) => e.code === 'TICKET_INVALID');
  assert.throws(() => P.issueTicket(p.id, m.id, 'sepia'), (e) => e.code === 'INVALID_THEME');
  const only = fresh('light'); assert.throws(() => P.issueTicket(only.p.id, only.m.id, 'dark'), (e) => e.code === 'THEME_UNAVAILABLE');
  assert.throws(() => P.issueTicket(p.id, 'p-099', 'light'), (e) => e.code === 'NOT_FOUND' && e.status === 404);
  assert.throws(() => P.issueTicket(p.id, 'p-001/../../x', 'light'), (e) => e.code === 'INVALID_ID');
});
test('tickets: a changed file (sha mismatch) is a 409, also when the manifest was changed after the ticket was issued', () => {
  const a = fresh(); const tk = P.issueTicket(a.p.id, a.m.id, 'light');
  writeFileSync(join(a.dir, 'preview.html'), GOOD + '<!-- tampered -->');
  assert.throws(() => P.redeemTicket(tk.ticket), (e) => e.code === 'SHA_MISMATCH' && e.status === 409);
  const b = fresh(); const t2 = P.issueTicket(b.p.id, b.m.id, 'light'); const mp = join(b.dir, 'manifest.json');
  writeFileSync(mp, JSON.stringify({ ...b.m, sha256: 'f'.repeat(64) }));
  assert.throws(() => P.redeemTicket(t2.ticket), (e) => e.code === 'SHA_MISMATCH' && e.status === 409);
  const c = fresh(); const t3 = P.issueTicket(c.p.id, c.m.id, 'light'); writeFileSync(join(c.dir, 'preview.html'), Buffer.alloc(P.MAX_FILE_BYTES + 5, 0x61));
  assert.throws(() => P.redeemTicket(t3.ticket), (e) => e.status === 409 && ['TOO_LARGE', 'SHA_MISMATCH'].includes(e.code));
});
test('tickets: a symlinked preview file / folder and a traversal in manifest.file are refused', { skip: IS_WIN ? 'symlinks need privileges on Windows' : false }, () => {
  const a = fresh(); const secret = join(HOME, 'secret.html'); writeFileSync(secret, GOOD);
  const tk = P.issueTicket(a.p.id, a.m.id, 'light'); rmSync(join(a.dir, 'preview.html')); symlinkSync(secret, join(a.dir, 'preview.html'));
  assert.throws(() => P.redeemTicket(tk.ticket), (e) => e.code === 'SYMLINK' && e.status === 409);
  const b = fresh(); const t2 = P.issueTicket(b.p.id, b.m.id, 'light'); const real = join(HOME, 'elsewhere'); mkdirSync(real); writeFileSync(join(real, 'preview.html'), GOOD);
  rmSync(b.dir, { recursive: true }); symlinkSync(real, b.dir);
  assert.throws(() => P.redeemTicket(t2.ticket), (e) => ['SYMLINK', 'NOT_FOUND'].includes(e.code));
});
test('tickets: traversal in the manifest (file name, id) never reads outside the preview folder', () => {
  const a = fresh(); const mp = join(a.dir, 'manifest.json');
  for (const file of ['../../../product.json', '..\\..\\x.html', '/etc/passwd', 'preview.html/../../x', 'C:\\Windows\\win.ini', 'preview.exe']) {
    writeFileSync(mp, JSON.stringify({ ...a.m, file })); assert.throws(() => P.getPreview(a.p.id, a.m.id), (e) => e.code === 'NOT_FOUND', 'invalid manifest is not served: ' + file);
  }
  writeFileSync(mp, JSON.stringify({ ...a.m, id: 'p-002' })); assert.throws(() => P.getPreview(a.p.id, 'p-001'), (e) => e.code === 'NOT_FOUND');
});

// ---------------------------------------------------------------- pure helpers (Windows paths work on every OS)
test('pure: file kind by extension with Windows paths, no model names', () => {
  assert.deepEqual(P.fileKindOf('C:\\Users\\Me\\work\\Mock.HTML', 'win32'), { format: 'html', kind: 'mockup-html', ext: 'html' });
  assert.equal(P.fileKindOf('D:\\x\\y\\a.PNG', 'win32').format, 'png'); assert.equal(P.fileKindOf('/tmp/a.svg', 'linux').kind, 'mockup-image'); assert.equal(P.fileKindOf('C:\\a\\b.exe', 'win32'), null);
  assert.equal(P.fileKindOf('C:\\a.b\\noext', 'win32'), null); assert.equal(P.fileKindOf('a.html.exe', 'linux'), null);
  assert.equal(P.isAllowedUrl('#g'), true); assert.equal(P.isAllowedUrl('data:image/webp;base64,AA=='), true); assert.equal(P.isAllowedUrl('data:image/png;base64,AA', { data: false }), false); assert.equal(P.isAllowedUrl('file:///C:/x.png'), false);
  assert.equal(P.decodeEntities('&#x6A;&#97;&amp;&lt;&Tab;&bogus;'), 'ja&<\t&bogus;');
});

// ---------------------------------------------------------------- CLI
test('CLI: preview add / list / show, RECORD line, telemetry, exit codes 0 / 1 (refused, lines listed) / 2 (usage), Slovak texts', () => {
  const p = init(); const dir = join(HOME, 'cli'); mkdirSync(dir, { recursive: true });
  const f = join(dir, 'login.html'); writeFileSync(f, GOOD); const bad = join(dir, 'bad.html'); writeFileSync(bad, '<p>x</p>\n<a href="x">y</a>\n<img src="http://x.test/a.png">');
  const cli = (args, lang) => { if (lang) writeFileSync(join(AIH, 'config.json'), JSON.stringify({ language: lang })); else rmSync(join(AIH, 'config.json'), { force: true }); return run(HOUSE, ['preview', ...args], { home: HOME, env: { AI_HOUSE_ROOT: AIH } }); };
  const ok = cli(['add', f, '--product', p.id, '--screen', 'login', '--title', 'Login screen', '--theme', 'light,dark', '--review']);
  assert.equal(ok.code, 0, ok.err + ok.out); const lines = ok.out.trim().split('\n'); assert.equal(lines[0], 'PREVIEW p-001'); assert.match(lines.at(-1), /^RECORD R-\d{8}-[a-f0-9]{8} [a-f0-9]{32}$/);
  assert.match(ok.out, /design approval A/);
  const rec = S.readRecords(p.id, { type: 'preview.added' }).records[0]; assert.equal(lines.at(-1).split(' ')[1], rec.recId); assert.equal(rec.nonceHash, S.nonceHash(lines.at(-1).split(' ')[2]));
  const evDir = join(AIH, 'events'); const evs = existsSync(evDir) ? readdirSync(evDir).flatMap((x) => readFileSync(join(evDir, x), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))) : [];
  const ev = evs.find((e) => e.type === 'preview.added'); assert.ok(ev, 'preview.added was emitted'); assert.deepEqual(ev.meta, { product: p.id, id: 'p-001', kind: 'mockup-html', screen: 'login', iteration: 1, bytes: Buffer.byteLength(GOOD) });
  const refused = cli(['add', bad, '--product', p.id, '--screen', 'login', '--title', 'Bad']);
  assert.equal(refused.code, 1); assert.match(refused.err, /line 2: links \(<a>\)/); assert.match(refused.err, /line 3: URL not allowed/); assert.ok(!/RECORD/.test(refused.out));
  assert.equal(cli(['add', f, '--product', p.id, '--screen', 'login']).code, 2, 'missing --title'); assert.equal(cli(['add', '--product', p.id, '--screen', 's', '--title', 't']).code, 2);
  assert.equal(cli(['add', f, '--screen', 'login', '--title', 't']).code, 2); assert.equal(cli(['add', f, '--product', p.id, '--screen', 's', '--title', 't', '--bogus', 'x']).code, 2); assert.equal(cli(['frobnicate']).code, 2); assert.equal(cli([]).code, 2);
  assert.equal(cli(['add', join(dir, 'missing.html'), '--product', p.id, '--screen', 's', '--title', 't']).code, 1);
  assert.equal(cli(['add', f, '--product', 'prd-00000000', '--screen', 's', '--title', 't']).code, 1);
  assert.equal(cli(['add', f, '--product', p.id, '--screen', 'login', '--title', 'Again']).code, 1, 'identical content for the same screen');
  const list = cli(['list', '--product', p.id, '--json']); assert.equal(list.code, 0); assert.deepEqual(JSON.parse(list.out).map((x) => x.id), ['p-001']);
  assert.equal(JSON.parse(cli(['list', '--product', p.id, '--status', 'in-review', '--json']).out).length, 1); assert.equal(JSON.parse(cli(['list', '--product', p.id, '--status', 'approved', '--json']).out).length, 0); assert.equal(cli(['list', '--product', p.id, '--status', 'zzz']).code, 2);
  assert.match(cli(['list', '--product', p.id]).out, /p-001 {2}in-review {2}login/);
  const show = cli(['show', 'p-001', '--product', p.id]); assert.equal(show.code, 0); assert.match(show.out, /sha256: [a-f0-9]{64}/); assert.equal(JSON.parse(cli(['show', 'p-001', '--product', p.id, '--json']).out).id, 'p-001');
  assert.equal(cli(['show', 'p-009', '--product', p.id]).code, 1); assert.equal(cli(['show', '--product', p.id]).code, 2);
  const sk = cli(['add', bad, '--product', p.id, '--screen', 'login', '--title', 'Bad'], 'sk'); assert.equal(sk.code, 1); assert.match(sk.err, /riadok 2: odkazy/);
  rmSync(join(AIH, 'config.json'), { force: true });
});
test('CLI: a symlinked source file is refused (it could point at any file of the owner)', { skip: IS_WIN ? 'symlinks need privileges on Windows' : false }, () => {
  const p = init(); const real = join(HOME, 'real.html'); writeFileSync(real, GOOD); const link = join(HOME, 'link.html'); symlinkSync(real, link);
  const r = run(HOUSE, ['preview', 'add', link, '--product', p.id, '--screen', 's', '--title', 't'], { home: HOME, env: { AI_HOUSE_ROOT: AIH } }); assert.equal(r.code, 1); assert.match(r.err, /regular file/);
});

// ---------------------------------------------------------------- i18n namespace contract
test('i18n: preview.en.json and preview.sk.json have the same keys and {placeholders}; every sanitiser code has a message', () => {
  const rd = (l) => JSON.parse(readFileSync(join(REPO, 'ai-house', 'lib', 'messages', `preview.${l}.json`), 'utf8')); const en = rd('en'); const sk = rd('sk');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(sk).sort());
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const k of Object.keys(en)) { assert.equal(ph(en[k]), ph(sk[k]), k); assert.ok(k.startsWith('preview.'), k); }
  const all = ['nul', 'utf16', 'markup-decl', 'pi', 'comment-bad', 'comment', 'title-lt', 'css-many', 'unterminated', 'end-tag', 'end-tag-attrs', 'tag', 'tag-a', 'attr', 'attr-name', 'event', 'srcset', 'url', 'url-entity', 'attr-value', 'css-escape', 'css-import', 'css-url', 'css-func', 'css-js', 'css-comment', 'style-lt', 'not-html', 'svg-root', 'png-bad', 'too-large', 'empty', 'ext'];
  for (const c of all) assert.ok(en['preview.reject.' + c], c);
  assert.equal(t('preview.list.none', {}, 'sk'), 'Zatiaľ žiadne náhľady.');
  const pt = readFileSync(join(REPO, 'ai-house', 'lib', 'preview.mjs'), 'utf8'); assert.ok(!/\b(opus|sonnet|haiku|fable)\b/i.test(pt), 'no model names in the module');
});

// ---------------------------------------------------------------- design sets (Design Studio sections): set / setLabel / session on the manifest
const V = (k) => GOOD.replace('Row</td>', 'Row ' + k + '</td>');
test('design sets: --set / session default / label, per-(set, screen) duplicate check, supersedes inherits, old manifests stay valid', () => {
  const p = init();
  // no set, no session -> no set field at all (old format)
  const a = add(p.id, GOOD, { screen: 'home' }).manifest; assert.equal('set' in a, false); assert.equal('session' in a, false);
  assert.equal(P.defaultSetOf(undefined), null); assert.equal(P.defaultSetOf('A1b2-C3d4-ffff'), 's-a1b2c3d4'); assert.equal(P.defaultSetOf('--'), null);
  // session only -> default set "s-" + 8 alphanumerics, lowercased
  const b = add(p.id, V('1'), { screen: 'home', session: 'ABCD-1234-zzzz' }).manifest; assert.equal(b.set, 's-abcd1234'); assert.equal(b.session, 'ABCD-1234-zzzz'); assert.equal('setLabel' in b, false);
  // explicit set + label (label is cleaned and capped)
  const c = add(p.id, V('2'), { screen: 'home', set: 'round-2', setLabel: ' Round\n2 ' + 'x'.repeat(100), session: 'ABCD-1234' }).manifest;
  assert.equal(c.set, 'round-2'); assert.ok(c.setLabel.length <= 60 && !c.setLabel.includes('\n')); assert.equal(c.session, 'ABCD-1234');
  // the same file on the same screen is a duplicate only inside ONE set
  assert.throws(() => add(p.id, V('2'), { screen: 'home', set: 'round-2' }), (e) => e.code === 'DUPLICATE');
  const d = add(p.id, V('2'), { screen: 'home', set: 'round-3' }).manifest; assert.equal(d.set, 'round-3');
  // validation
  for (const bad of ['Round 2', '-x', 'a'.repeat(41), 'ä']) assert.throws(() => add(p.id, V('v'), { screen: 'home', set: bad }), (e) => e.code === 'INVALID_SET', bad);
  // supersedes without --set inherits set + label of the superseded preview; an explicit --set wins
  const e = add(p.id, V('3'), { screen: 'home', supersedes: c.id }).manifest; assert.equal(e.set, 'round-2'); assert.equal(e.setLabel, c.setLabel); assert.equal(e.iteration, 2);
  const f = add(p.id, V('4'), { screen: 'home', supersedes: c.id, set: 'round-9' }).manifest; assert.equal(f.set, 'round-9');
  // supersedes beats the session default
  const g = add(p.id, V('5'), { screen: 'home', supersedes: c.id, session: 'OTHER-SESSION' }).manifest; assert.equal(g.set, 'round-2');
  // the chain record carries `set` only when present; the old record format is unchanged
  const rb = add(p.id, V('6'), { screen: 'about', session: 'ABCD-1234' }); assert.equal(rb.record.set, 's-abcd1234');
  const ra = add(p.id, V('7'), { screen: 'about2' }); assert.equal('set' in ra.record, false);
  // the old manifest (no set) is still listed and treated as "no set"
  assert.equal(P.listPreviews(p.id).find((x) => x.id === a.id).set ?? null, null);
});

test('design sets: CLI flags --set / --set-label, session id from the environment, INVALID_SET text in en + sk, usage mentions the flags', () => {
  const p = init(); const f = join(HOME, 'cli-set.html'); writeFileSync(f, GOOD);
  const env = { AI_HOUSE_ROOT: AIH, CLAUDE_CODE_SESSION_ID: 'Sess-9876-xyz' };
  rmSync(join(AIH, 'config.json'), { force: true });
  let r = run(HOUSE, ['preview', 'add', f, '--product', p.id, '--screen', 's1', '--title', 't'], { home: HOME, env }); assert.equal(r.code, 0, r.err);
  assert.equal(P.listPreviews(p.id)[0].set, 's-sess9876');
  writeFileSync(f, V('x'));
  r = run(HOUSE, ['preview', 'add', f, '--product', p.id, '--screen', 's1', '--title', 't', '--set', 'kolo-2', '--set-label', 'Kolo 2'], { home: HOME, env }); assert.equal(r.code, 0, r.err);
  const m = P.listPreviews(p.id).find((x) => x.set === 'kolo-2'); assert.equal(m.setLabel, 'Kolo 2'); assert.equal(m.session, 'Sess-9876-xyz');
  writeFileSync(f, V('y'));
  r = run(HOUSE, ['preview', 'add', f, '--product', p.id, '--screen', 's1', '--title', 't', '--set', 'Bad Set'], { home: HOME, env }); assert.equal(r.code, 1); assert.match(r.err, /design set id/);
  for (const l of ['en', 'sk']) { assert.notEqual(t('preview.err.INVALID_SET', {}, l), 'preview.err.INVALID_SET'); assert.match(t('preview.usage', {}, l), /--set <slug>/); assert.match(t('preview.usage', {}, l), /--set-label/); }
  assert.match(t('preview.err.INVALID_SET', {}, 'sk'), /sady/);
});

// ---------------------------------------------------------------- design set decision (previewReviewSet)
const setHtml = (i) => GOOD.replace('Login</title>', 'Screen ' + i + '</title>').replace('<h1 class="t" data-x="1" aria-label="Login">Login</h1>', '<h1>Screen ' + i + '</h1>');
const mkSet = (count = 3, set = 'round-1', extra = {}) => {
  const p = init(); const ms = [];
  for (let i = 0; i < count; i++) ms.push(add(p.id, setHtml(i + 1), { screen: 'scr' + (i + 1), title: 'S' + (i + 1), review: true, set, ...extra }).manifest);
  return { p, ms, ids: ms.map((m) => m.id) };
};
const auditLines = () => { try { return readFileSync(join(AIH, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const chainOf = (pid) => S.readRecords(pid, { type: 'preview.reviewed' }).records;
const apStatus = (id) => M.getApproval(id).status;
const manifestOf = (pid, id) => P.getPreview(pid, id).manifest;

test('set approve: decides N approvals + N manifests + N chain records with one batchId; drafts and baselines are untouched', () => {
  const { p, ms, ids } = mkSet(3);
  const draft = add(p.id, setHtml(9), { screen: 'draftscr', title: 'D', set: 'round-1' }).manifest; // draft, no approval
  const other = add(p.id, setHtml(8), { screen: 'othr', title: 'O', review: true, set: 'round-2' }).manifest; // another set
  const base = M.approvalRequest({ kind: 'design', title: 'baseline', reason: 'r', subject: { productId: p.id, previewId: 'p-777', rev: 'a'.repeat(64), stage: 'baseline' } });
  const out = P.previewReviewSet(p.id, 'round-1', 'approve', '', ids, { decidedVia: 'gui' });
  assert.equal(out.decided, 3); assert.equal(out.results.length, 3);
  for (const m of ms) { assert.equal(apStatus(m.approvalId), 'APPROVED'); assert.equal(manifestOf(p.id, m.id).status, 'approved'); assert.equal(manifestOf(p.id, m.id).review.via, 'gui'); }
  const recs = chainOf(p.id).filter((r) => r.batchId === out.batchId); assert.equal(recs.length, 3);
  assert.equal(manifestOf(p.id, draft.id).status, 'draft'); assert.equal(manifestOf(p.id, other.id).status, 'in-review'); assert.equal(apStatus(other.approvalId), 'PENDING'); assert.equal(apStatus(base.id), 'PENDING');
  assert.equal(auditLines().filter((a) => a.action === 'approval.decide' && a.batchId === out.batchId).length, 3);
});

test('set approve: a file changed on disk -> 409 SET_CHANGED, nothing written', () => {
  const { p, ms, ids } = mkSet(2);
  const { dir } = P.getPreview(p.id, ms[1].id); writeFileSync(join(dir, 'preview.html'), B(setHtml(99)));
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', ids, { decidedVia: 'gui' }), (e) => e.code === 'SET_CHANGED' && e.status === 409);
  for (const m of ms) { assert.equal(apStatus(m.approvalId), 'PENDING'); assert.equal(manifestOf(p.id, m.id).status, 'in-review'); }
});

test('set approve: expect differs from the eligible pictures (added / missing) -> 409, nothing written', () => {
  const { p, ms, ids } = mkSet(3);
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', ids.slice(0, 2), { decidedVia: 'gui' }), (e) => e.code === 'SET_CHANGED' && /p-\d+/.test(e.vars.added));
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', [...ids, 'p-999'], { decidedVia: 'gui' }), (e) => e.code === 'SET_CHANGED' && e.vars.missing === 'p-999');
  for (const m of ms) assert.equal(apStatus(m.approvalId), 'PENDING');
});

test('set approve: one approval already decided elsewhere -> all-or-nothing for the batch (the stale list is refused), the decided one is synced', () => {
  const { p, ms, ids } = mkSet(3);
  M.approvalDecide(ms[0].approvalId, 'APPROVED', 'ok from chat', 'main-session', { via: 'chat', quote: 'ok from chat' });
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', ids, { decidedVia: 'gui' }), (e) => e.code === 'SET_CHANGED' && e.vars.missing === ms[0].id);
  assert.equal(apStatus(ms[1].approvalId), 'PENDING'); assert.equal(apStatus(ms[2].approvalId), 'PENDING');
  assert.equal(manifestOf(p.id, ms[0].id).status, 'approved', 'step 1 synced the chat decision into the manifest');
  const out = P.previewReviewSet(p.id, 'round-1', 'approve', '', ids.slice(1), { decidedVia: 'gui' }); assert.equal(out.decided, 2);
});

test('set review: sync repairs a chat-decided approval (changes and reject mapped from the note)', () => {
  const { p, ms, ids } = mkSet(3);
  M.approvalDecide(ms[0].approvalId, 'REJECTED', 'Changes requested: bigger button', 'main-session', { via: 'chat', quote: 'x' });
  M.approvalDecide(ms[1].approvalId, 'REJECTED', 'no', 'main-session', { via: 'chat', quote: 'no' });
  const out = P.previewReviewSet(p.id, 'round-1', 'approve', '', [ids[2]], { decidedVia: 'gui' });
  assert.deepEqual(out.synced.sort(), [ids[0], ids[1]]);
  assert.equal(manifestOf(p.id, ids[0]).status, 'changes-requested'); assert.equal(manifestOf(p.id, ids[0]).review.comment, 'bigger button'); assert.equal(manifestOf(p.id, ids[1]).status, 'rejected'); assert.equal(manifestOf(p.id, ids[2]).status, 'approved');
});

test('set review: changes without a comment is refused; with a comment it rejects all; bad input is refused', () => {
  const { p, ms, ids } = mkSet(2);
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'changes', '  ', ids, { decidedVia: 'gui' }), (e) => e.code === 'COMMENT_REQUIRED');
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'maybe', '', ids, { decidedVia: 'gui' }), (e) => e.code === 'INVALID_VERDICT');
  assert.throws(() => P.previewReviewSet(p.id, 'Bad Set', 'approve', '', ids, { decidedVia: 'gui' }), (e) => e.code === 'INVALID_SET');
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', [], { decidedVia: 'gui' }), (e) => e.code === 'INVALID_EXPECT');
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', [ids[0], ids[0]], { decidedVia: 'gui' }), (e) => e.code === 'INVALID_EXPECT');
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', ids, {}), (e) => e.code === 'VIA_REQUIRED');
  const out = P.previewReviewSet(p.id, 'round-1', 'changes', 'make it blue', ids, { decidedVia: 'gui' });
  assert.equal(out.decided, 2);
  for (const m of ms) { assert.equal(apStatus(m.approvalId), 'REJECTED'); assert.equal(manifestOf(p.id, m.id).status, 'changes-requested'); assert.match(M.getApproval(m.approvalId).decisionNote, /^Changes requested: make it blue/); }
});

test('set approve: one picture rejected first, then the set approve decides only the rest', () => {
  const { p, ms, ids } = mkSet(3);
  P.previewReview(p.id, ids[0], 'reject', 'no', { decidedVia: 'gui' });
  const out = P.previewReviewSet(p.id, 'round-1', 'approve', '', ids.slice(1), { decidedVia: 'gui' });
  assert.equal(out.decided, 2);
  assert.equal(manifestOf(p.id, ids[0]).status, 'rejected'); assert.equal(manifestOf(p.id, ids[1]).status, 'approved'); assert.equal(manifestOf(p.id, ids[2]).status, 'approved');
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', ids.slice(1), { decidedVia: 'gui' }), (e) => e.code === 'SET_CHANGED', 'a repeat finds nothing waiting');
});

test('set review: the set "_none" (older designs without a set) is addressed by "_none"', () => {
  const p = init(); const m = add(p.id, setHtml(1), { screen: 'a', title: 'A', review: true }).manifest; assert.ok(!m.set);
  const out = P.previewReviewSet(p.id, '_none', 'approve', '', [m.id], { decidedVia: 'gui' }); assert.equal(out.decided, 1);
});

// ---------------------------------------------------------------- review hardening: re-read under the lock, decidability, raw chat quote
test('set approve: a manifest changed between the decision and the write (new supersededBy) is not overwritten -> manifestPending; the others are written; the next call repairs it', () => {
  const { p, ms, ids } = mkSet(2);
  const { dir } = P.getPreview(p.id, ids[1]);
  const touch = () => { const cur = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); cur.supersededBy = 'p-900'; cur.status = 'draft'; writeFileSync(join(dir, 'manifest.json'), JSON.stringify(cur)); };
  const out = P.previewReviewSet(p.id, 'round-1', 'approve', '', ids, { decidedVia: 'gui', _beforeWrite: touch });
  assert.equal(out.decided, 2); assert.deepEqual(out.manifestPending, [ids[1]]);
  assert.equal(manifestOf(p.id, ids[0]).status, 'approved');
  const cur = manifestOf(p.id, ids[1]); assert.equal(cur.supersededBy, 'p-900', 'the concurrent change is kept'); assert.equal(cur.status, 'draft', 'not overwritten');
  assert.equal(chainOf(p.id).filter((r) => r.batchId === out.batchId).length, 1, 'a chain record only for the written picture');
});

test('set approve: the sync repair writes only an unchanged manifest (a changed one is left alone)', () => {
  const { p, ms, ids } = mkSet(2);
  M.approvalDecide(ms[0].approvalId, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok' });
  M.approvalDecide(ms[1].approvalId, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok' });
  const { dir } = P.getPreview(p.id, ids[1]); const cur = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); cur.approvalId = 'A-moved-00000000'; writeFileSync(join(dir, 'manifest.json'), JSON.stringify(cur));
  assert.throws(() => P.previewReviewSet(p.id, 'round-1', 'approve', '', ids, { decidedVia: 'gui' }), (e) => e.code === 'SET_CHANGED');
  assert.equal(manifestOf(p.id, ids[0]).status, 'approved', 'the unchanged one was synced'); assert.equal(manifestOf(p.id, ids[1]).status, 'in-review', 'the changed one was not touched');
});

test('set review: previewDecidability reasons; chat quote of a batch is the raw note without the "Changes requested" prefix', () => {
  const { p, ms, ids } = mkSet(4);
  assert.equal(P.previewDecidability(p.id, manifestOf(p.id, ids[0])), null);
  M.approvalDecide(ms[1].approvalId, 'APPROVED', 'x', 'main-session', { via: 'chat', quote: 'x' });
  assert.equal(P.previewDecidability(p.id, manifestOf(p.id, ids[1])), 'approval');
  const { dir } = P.getPreview(p.id, ids[2]); writeFileSync(join(dir, 'preview.html'), B(setHtml(77)));
  assert.equal(P.previewDecidability(p.id, manifestOf(p.id, ids[2])), 'bytes');
  const out = P.previewReviewSet(p.id, 'round-1', 'changes', 'bigger logo', [ids[0], ids[3]], { decidedVia: 'chat' });
  assert.equal(out.decided, 2);
  const a = M.getApproval(ms[0].approvalId); assert.equal(a.decisionQuote, 'bigger logo'); assert.match(a.decisionNote, /^Changes requested: bigger logo/);
});

test('set review: non-decidable pictures are left out of expect and the set approve works on the rest', () => {
  const { p, ms, ids } = mkSet(3);
  const { dir } = P.getPreview(p.id, ids[2]); writeFileSync(join(dir, 'preview.html'), B(setHtml(55)));
  const dec = ids.filter((id) => P.previewDecidability(p.id, manifestOf(p.id, id)) === null); assert.deepEqual(dec, [ids[0], ids[1]]);
  const out = P.previewReviewSet(p.id, 'round-1', 'approve', '', dec, { decidedVia: 'gui' }); assert.equal(out.decided, 2);
  assert.equal(manifestOf(p.id, ids[2]).status, 'in-review'); assert.equal(apStatus(ms[2].approvalId), 'PENDING');
});
