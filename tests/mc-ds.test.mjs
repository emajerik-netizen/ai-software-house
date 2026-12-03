// Mission Control design system v2 (WP-A, concept C "Topology"): every token exists in both themes, every component selector of the plan exists in mc.css,
// forced-colors + reduced-motion cover them, no hex outside tokens.css, every var(--mc-*) used anywhere resolves, new icons exist. Pure file checks (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './helpers.mjs';

const read = (f) => readFileSync(join(REPO, f), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = strip(read('dashboard/mc/tokens.css')), mc = strip(read('dashboard/mc/mc.css')), base = strip(read('dashboard/base.css'));
const block = (sel) => { const m = new RegExp(sel.replace(/[[\]()]/g, '\\$&') + '\\{([^}]*)\\}').exec(tokens); return m ? Object.fromEntries([...m[1].matchAll(/(--mc-[a-z0-9-]+):([^;]+);/g)].map((x) => [x[1], x[2].trim()])) : {}; };
const dark = block(':root,[data-theme=dark]'), light = block('[data-theme=light]');

test('both themes define exactly the same token names, including every v2 token of plan section 2', () => {
  assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
  const need = ['bg', 'surface', 'elevated', 'border', 'border-2', 'border-strong', 'text', 'text-2', 'text-3', 'accent', 'on-accent', 'success', 'warning', 'error', 'premium', 'teal', 'data',
    'accent-chip', 'success-chip', 'warning-chip', 'error-chip', 'premium-chip', 'teal-chip', 'canvas', 'canvas-dot', 'canvas-glow', 'node-fill', 'node-icon', 'node-icon-dim', 'edge-structure', 'edge-recorded',
    'edge-new', 'pill-bg', 'pill-border', 'pill-text', 'overlay', 'on-warning', 'on-error', 'shadow'];
  for (const n of need) assert.ok('--mc-' + n in dark, 'dark --mc-' + n);
  const root = block(':root');
  for (const [k, v] of Object.entries({ '--mc-side-w': '220px', '--mc-top-h': '52px', '--mc-r4': '12px', '--mc-fs-kpi': '36px' })) assert.equal(root[k], v, k);
  assert.match(tokens, /@media \(max-width:1100px\)\{:root\{--mc-fs-kpi:30px\}\}/);
  assert.equal(dark['--mc-edge-recorded'], 'var(--mc-accent)');
});

test('backwards compatible: all previous --mc-* names remain, the Prehlad alias layer is intact', () => {
  for (const n of ['bg', 'surface', 'elevated', 'border', 'border-strong', 'text', 'text-2', 'accent', 'on-accent', 'success', 'warning', 'error', 'premium', 'premium-fill', 'teal', 'accent-chip', 'success-chip', 'warning-chip', 'error-chip', 'premium-chip', 'teal-chip', 'shadow-pop']) assert.ok('--mc-' + n in dark && '--mc-' + n in light, n);
  for (const n of ['s1', 's2', 's3', 's4', 's5', 's6', 'r1', 'r2', 'r3', 'fs-secondary', 'fs-body', 'fs-text', 'fs-section', 'fs-page', 'font', 'mono', 'dur-1', 'dur-2', 'ease', 'bp-s', 'bp-m', 'bp-l']) assert.match(tokens, new RegExp('--mc-' + n + ':'), n);
  for (const v of ['bg', 'ink', 'muted', 'faint', 'line', 'line-2', 'glass', 'glass-2', 'sink', 'cyan', 'green', 'amber', 'rose', 'violet', 'slate', 'grad', 'display', 'sans']) assert.match(tokens, new RegExp('--' + v + ':var\\(--mc-'), v);
});

test('every var(--mc-*) used by any dashboard stylesheet is defined (no silent fallbacks)', () => {
  const defined = new Set([...tokens.matchAll(/(--mc-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  // set at runtime by the shell / by the consumer, with a fallback at the use site
  const runtime = new Set(['--mc-demo-h', '--mc-drawer-w']);
  const files = ['dashboard/mc/mc.css', 'dashboard/base.css', ...readdirSync(join(REPO, 'dashboard')).filter((f) => f.endsWith('.css') && f !== 'base.css').map((f) => 'dashboard/' + f)];
  for (const f of files) for (const m of strip(read(f)).matchAll(/var\((--mc-[a-z0-9-]+)/g)) {
    if (runtime.has(m[1])) continue;
    // properties declared in the same file (e.g. --mc-side-w on body) count as defined
    assert.ok(defined.has(m[1]) || new RegExp(m[1] + '\\s*:').test(strip(read(f))), f + ' uses undefined ' + m[1]);
  }
});

test('component selectors of plan section 2 exist in mc.css (prefix mc-)', () => {
  const sels = ['.mc-kpis', '.mc-kpis.c5', '.mc-kpi', '.mc-kpi.hot', '.mc-kpi.bad', '.mc-kpi-t', '.mc-kr', '.mc-kpi-row', '.mc-kc', '.mc-sec', '.mc-tag', '.mc-tag.o', '.mc-tag.a', '.mc-tag.r', '.mc-tag.g', '.mc-tag.nv', '.mc-tag.sk',
    '.mc-chip', '.mc-chip > i', '.mc-pagehead', '.mc-card', '.mc-alarms', '.mc-al', '.mc-al.big', '.mc-al.ln', '.mc-feed', '.mc-working', '.mc-wk', '.mc-hc', '.mc-hc.w', '.mc-hc.r', '.mc-hleg', '.mc-hf', '.mc-fc',
    '.mc-gates', '.mc-gate', '.mc-gate.d', '.mc-gate.r', '.mc-gate.w', '.mc-gate.f', '.mc-gate.n', '.mc-drawer', '.mc-tabs', '.mc-kv', '.mc-mcmp', '.mc-tl', '.mc-legend', '.mc-dq', '.mc-dq .mc-bar.na'];
  for (const s of sels) assert.ok(mc.includes(s), 'missing selector ' + s);
  assert.ok(!/\.mc-(gcanvas|node|edge|epill|zoomctl|minimap|fbar)\b/.test(mc), 'graph classes belong to mc/graph.css (WP-B)');
});

test('1024 px rules (max-width 1100), forced-colors and reduced-motion cover the new components', () => {
  const m1100 = /@media \(max-width: 1100px\) \{([\s\S]*?)\n\}/.exec(mc); assert.ok(m1100, '1100 media block');
  assert.match(m1100[1], /\.mc-kr \{ display: none; \}/); assert.match(m1100[1], /\.mc-drawer \{ position: absolute;/);
  const tail = mc.slice(mc.lastIndexOf('@media (forced-colors: active)'));
  for (const s of ['.mc-tag', '.mc-card', '.mc-gate .cc', '.mc-hc', '.mc-drawer', '.mc-bar > i', '.mc-tabs button']) assert.ok(tail.includes(s), 'forced-colors covers ' + s);
  assert.match(mc, /@media \(prefers-reduced-motion: reduce\) \{ \* \{ animation: none !important; transition: none !important;/);
  assert.match(mc, /@media \(prefers-reduced-motion: reduce\) \{ \.mc-kpi, \.mc-hc, \.mc-gate \.cc, \.mc-drawer/);
  // the new components animate nothing at all
  const v2 = mc.slice(mc.indexOf('Design system v2 components'));
  assert.ok(!/@keyframes|\banimation\s*:\s*(?!none)/.test(v2.replace(/@media \(prefers-reduced-motion: reduce\)[^\n]*/g, '')), 'no animation in the v2 components');
});

test('colours only through tokens: no hex or rgb() in mc.css / base.css (tokens.css is the single source)', () => {
  for (const [n, css] of [['mc.css', mc], ['base.css', base]]) { assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), n + ' has a hex colour'); assert.ok(!/\brgba?\(/.test(css), n + ' has an rgb() colour'); }
});

test('icons: the graph / gate icons of WP-A exist and the licence header is intact', () => {
  const src = read('dashboard/mc/icons.js'), names = new Set([...src.matchAll(/^ {4}"([a-z0-9]+)":/gm)].map((m) => m[1]));
  for (const n of ['hex', 'full', 'fit', 'minimap', 'gate', 'minus', 'plus']) assert.ok(names.has(n), n);
  assert.match(src, /Lucide - ISC License/); assert.match(src, /Feather - MIT License/);
});
