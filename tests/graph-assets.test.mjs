// Mission Control v2 graph assets (WP-B): the vendored ELK file is unmodified (sha256 pin = VENDOR.md), its licence travels with it, the STATIC routes exist and are served
// with the right types, the CSP string did not change (no unsafe-eval / unsafe-inline), the script / style tags are in index.html in the right order, and the graph code
// itself stays CSP-clean (no eval, no inline style attributes, no innerHTML).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { REPO } from './helpers.mjs';

const read = (f) => readFileSync(join(REPO, f), 'utf8');
const ELK_DIR = 'dashboard/mc/vendor/elk';
const sha = (f) => createHash('sha256').update(readFileSync(join(REPO, f))).digest('hex');

test('vendored ELK: elk.bundled.js and LICENSE.md match the sha256 pinned in VENDOR.md (no edits allowed), version + size + licence documented', () => {
  const v = read(ELK_DIR + '/VENDOR.md');
  const pin = (name) => { const m = new RegExp('\\|\\s*sha256 `' + name + '`\\s*\\|\\s*`([0-9a-f]{64})`').exec(v); assert.ok(m, 'VENDOR.md has a sha256 row for ' + name); return m[1]; };
  assert.equal(sha(ELK_DIR + '/elk.bundled.js'), pin('elk.bundled.js'), 'elk.bundled.js was modified or replaced - update VENDOR.md deliberately, never edit the file');
  assert.equal(sha(ELK_DIR + '/LICENSE.md'), pin('LICENSE.md'));
  assert.match(v, /\| Version \| 0\.\d+\.\d+ \|/); assert.match(v, /EPL-2\.0/); assert.match(v, /npm pack elkjs@/);
  const size = /\| Size \| (\d+) bytes \|/.exec(v); assert.ok(size && Number(size[1]) === statSync(join(REPO, ELK_DIR, 'elk.bundled.js')).size, 'size in VENDOR.md matches the file');
  assert.match(read(ELK_DIR + '/LICENSE.md'), /Eclipse Public License - v 2\.0/);
});

test('vendored ELK needs no eval / Function / Worker constructor call at runtime (CSP script-src \'self\' without unsafe-eval)', () => {
  const src = read(ELK_DIR + '/elk.bundled.js');
  assert.ok(!/\beval\s*\(/.test(src), 'no eval(');
  assert.ok(!/new\s+Function\s*\(/.test(src), 'no new Function(');
});

test('graph.js runs ELK in the main thread: it never passes workerUrl / workerFactory to new ELK()', () => {
  const g = read('dashboard/mc/graph.js').replace(/\/\/.*$/gm, '');
  assert.ok(/new window\.ELK\(\)/.test(g)); assert.ok(!/workerUrl|workerFactory/.test(g));
});

test('server STATIC list serves the graph files with the right content types', () => {
  const srv = read('dashboard/server.mjs');
  for (const [route, type] of [['/mc/graph.css', 'text/css'], ['/mc/graph-model.js', 'text/javascript'], ['/mc/graph.js', 'text/javascript'], ['/mc/vendor/elk/elk.bundled.js', 'text/javascript']]) {
    const m = new RegExp("'" + route.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + "': \\['([^']+)', '" + type + "; charset=utf-8'\\]").exec(srv);
    assert.ok(m, 'STATIC route ' + route); assert.ok(existsSync(join(REPO, 'dashboard', m[1])), 'file exists: ' + m[1]);
  }
});

test('CSP string is unchanged: script-src \'self\' only (no unsafe-eval, no unsafe-inline, no worker-src, no blob:)', () => {
  const srv = read('dashboard/server.mjs');
  const csp = /'Content-Security-Policy': "([^"]+)"/.exec(srv); assert.ok(csp, 'CSP header present');
  assert.equal(csp[1], "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
});

test('index.html loads graph.css after mc.css and ELK -> graph-model -> graph before agenti.js; scripts are same-origin files only', () => {
  const h = read('dashboard/index.html'), at = (s) => { const i = h.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('/mc/graph.css') > at('/mc/mc.css'));
  assert.ok(at('/mc/vendor/elk/elk.bundled.js') < at('/mc/graph-model.js') && at('/mc/graph-model.js') < at('/mc/graph.js') && at('/mc/graph.js') < at('/agenti.js'));
  assert.ok(!/<script(?![^>]*\ssrc=)/.test(h), 'no inline <script>'); assert.ok(!/\sstyle="/.test(h) && !/<style/.test(h), 'no inline style');
});

test('graph code is CSP-clean: no eval / Function, no innerHTML / insertAdjacentHTML, no inline style attribute, no network calls, no Worker', () => {
  for (const f of ['dashboard/mc/graph.js', 'dashboard/mc/graph-model.js']) {
    const src = read(f).replace(/\/\/.*$/gm, '');
    assert.ok(!/\beval\s*\(|new\s+Function\s*\(|\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(src), f + ': eval / HTML injection');
    assert.ok(!/setAttribute\(\s*'style'|\.style\.cssText|\bstyle:\s*['"`]/.test(src), f + ': inline style attribute');
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|new\s+Worker|importScripts|WebSocket/.test(src), f + ': no network / worker');
  }
  const css = read('dashboard/mc/graph.css'); assert.ok(!/@import|url\(\s*['"]?https?:/.test(css), 'graph.css: no external resources');
});

test('graph.css has reduced-motion + forced-colors rules, tokens with fallbacks, and the fullscreen CSS fallback class', () => {
  const css = read('dashboard/mc/graph.css');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)/); assert.match(css, /@media \(forced-colors:active\)/); assert.match(css, /\.mc-gfull\{[^}]*position:fixed/);
  for (const t of ['--mc-canvas', '--mc-node-fill', '--mc-edge-structure', '--mc-pill-bg', '--mc-overlay', '--mc-on-warning', '--mc-premium']) assert.ok(css.includes('var(' + t + ','), t + ' is used with a fallback');
  for (const c of ['mc-gcanvas', 'mc-node', 'mc-edge', 'mc-epill', 'mc-zoomctl', 'mc-minimap', 'mc-fbar']) assert.ok(css.includes('.' + c), 'class .' + c);
});

test('Slovak graph strings exist (every T() key of graph.js / graph-model.js)', () => {
  const SK = JSON.parse(read('dashboard/i18n/sk.json')), src = read('dashboard/mc/graph.js') + '\n' + read('dashboard/mc/graph-model.js'); const missing = [];
  for (const m of src.matchAll(/\bT\(\s*('(?:[^'\\]|\\.)*')/g)) { const k = m[1].slice(1, -1).replace(/\\'/g, "'"); if (!(k in SK)) missing.push(k); }
  assert.deepEqual(missing, []);
});

test('public API is documented at the top of graph.js and exported on window.AIH_GRAPH', () => {
  const src = read('dashboard/mc/graph.js'), head = src.split('\n').slice(0, 30).join('\n');
  for (const n of ['create(', 'setData', 'select', 'focusNode', 'highlight', 'fit', 'zoomBy', 'setView', 'getView', 'toggleFullscreen', 'flashEdge', 'destroy', 'selfTest']) assert.ok(head.includes(n), n + ' documented');
  assert.match(src, /window\.AIH_GRAPH = \{ create, selfTest/);
});
