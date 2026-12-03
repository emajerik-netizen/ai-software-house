// Mission Control shell (Extension 6 / E2): navigation model + redirects, tokens (contrast), CSP stays strict, icons + licence, a11y rules present in the CSS,
// and the views registry. Pure file / vm checks (no browser): the real keyboard / screen reader runs are done separately (E2-3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';

const read = (f) => readFileSync(join(REPO, f), 'utf8');
const SK = JSON.parse(read('dashboard/i18n/sk.json'));

function loadNav() {
  const win = {}; vm.runInNewContext(read('dashboard/mc/nav-model.js'), { window: win, URLSearchParams }); return win.AIH_NAV;
}
const NAV = loadNav();
const T = (s) => s;

test('nav model: 5 groups, every item has a route, host flag and an icon that exists in icons.js; Prehlad-only items are flagged', () => {
  const groups = JSON.parse(JSON.stringify(NAV.build(T))); // plain objects of this realm
  assert.deepEqual(groups.map((g) => g.id), ['praca', 'ai', 'tvorba', 'analytika', 'system']);
  const names = new Set([...read('dashboard/mc/icons.js').matchAll(/^ {4}"([a-z0-9]+)":/gm)].map((m) => m[1]));
  const routes = new Set(); let total = 0;
  for (const g of groups) for (const it of g.items) {
    total++; assert.ok(['both', 'prehlad'].includes(it.host), it.id); assert.ok(names.has(it.icon), 'icon ' + it.icon);
    const r = g.id + '/' + it.id; assert.ok(!routes.has(r), 'duplicate route ' + r); routes.add(r);
    if (it.host === 'both' && it.needs !== 'factory') assert.ok(it.sub, 'a dashboard item needs a view id: ' + r);
  }
  // 24 items of PLAN 4.4 minus "Naklady", which the Control Center merges into the single "Tokens and costs" view
  assert.equal(total, 23);
  const prehladOnly = groups.flatMap((g) => g.items.filter((i) => i.host === 'prehlad').map((i) => g.id + '/' + i.id));
  assert.deepEqual(prehladOnly.sort(), ['analytika/pomocnici', 'praca/appky', 'praca/historia', 'praca/kalendar', 'praca/kroky', 'praca/odkazy', 'praca/prehlad']);
  // simple mode (PLAN 4.4 bold): overview, team, tasks, design studio, usage, settings (+ approvals only while pending, + factory once it exists)
  const simple = groups.flatMap((g) => g.items.filter((i) => i.host === 'both' && i.simple).map((i) => g.id + '/' + i.id + (i.simple === 'pending' ? '?' : '')));
  assert.deepEqual(simple, ['ai/prehlad', 'ai/org', 'ai/ulohy', 'ai/schvalenia?', 'tvorba/tovaren', 'tvorba/dizajn', 'analytika/spotreba', 'system/nastavenia']);
});

test('every nav label has a Slovak entry (labels reach the user through T)', () => {
  const groups = NAV.build((s) => s);
  for (const g of groups) { assert.ok(g.label in SK, g.label); for (const it of g.items) { assert.ok(it.label === 'Graphify' || it.label in SK, it.label); if (it.simpleLabel) assert.ok(it.simpleLabel in SK); } }
});

test('old locations redirect to #<group>/<view>: ?sub=, #agenti, #ai, #kalendar; canonical routes and the Mac app deep link are left alone', () => {
  const R = (hash, search = '') => NAV.redirect({ hash, search });
  assert.equal(R('', '?sub=nahlad').route, 'tvorba/dizajn');
  assert.equal(R('', '?sub=tokeny&expert=1').route, 'analytika/tokeny');
  assert.equal(R('', '?sub=fable').route, 'system/advisor');
  assert.equal(R('', '?sub=schvalenia').route, 'ai/schvalenia');
  assert.equal(R('#agenti').route, 'ai/prehlad'); assert.equal(R('#ai').route, 'ai/prehlad'); assert.equal(R('#kalendar').route, 'praca/kalendar');
  for (const sub of Object.keys(NAV.OLD_SUB)) assert.ok(R('', '?sub=' + sub), sub);
  assert.equal(R('#ai/live'), null); assert.equal(R('#tvorba/dizajn/nahlady'), null);
  assert.equal(R('#app=Documents&tab=agenti'), null, 'Mac app deep link belongs to the host');
  assert.equal(R('', '?sub=nonsense'), null); assert.equal(R(''), null);
});

test('resolve(): canonical hash wins, a legacy URL maps to its route, anything unknown falls back to the default overview', () => {
  const tbl = NAV.table(T);
  assert.deepEqual({ ...NAV.resolve({ hash: '#ai/live', search: '' }, tbl) }, { route: 'ai/live', view: null, redirected: false });
  assert.equal(NAV.resolve({ hash: '#tvorba/dizajn/nahlady', search: '' }, tbl).view, 'nahlady');
  assert.equal(NAV.resolve({ hash: '', search: '?sub=live' }, tbl).route, 'ai/live');
  assert.equal(NAV.resolve({ hash: '', search: '?sub=live' }, tbl).redirected, true);
  assert.equal(NAV.resolve({ hash: '#zzz/yyy', search: '' }, tbl).route, NAV.DEFAULT_ROUTE);
  assert.equal(NAV.resolve({ hash: '', search: '' }, tbl).route, 'ai/prehlad');
  assert.equal(tbl.bySub.nahlad.route, 'tvorba/dizajn'); assert.equal(tbl.bySub.fable.route, 'system/advisor');
});

test('agenti.js registers every AI-team view into AIH_VIEWS and every dashboard nav item points at a registered view', () => {
  const noop = () => {}; const VIEWS = {};
  const win = { AIH_LANG: 'en', AIH_I18N: {}, AIH_TEST: true, AIH_VIEWS: VIEWS, addEventListener: noop };
  vm.runInNewContext(read('dashboard/agenti.js'), { window: win, document: { addEventListener: noop, querySelector: () => null, hidden: false }, location: { search: '' }, URLSearchParams, Intl, Date, console, setTimeout, clearTimeout, setInterval, CSS: { escape: (x) => x } });
  assert.equal(typeof win.AIH_AGENTI.subscribe, 'function'); assert.equal(typeof win.AIH_AGENTI.setDays, 'function');
  for (const g of NAV.build(T)) for (const it of g.items) if (it.host === 'both' && it.sub && it.needs !== 'factory') assert.equal(typeof VIEWS[it.sub]?.show, 'function', 'view ' + it.sub);
  assert.equal(VIEWS.tovaren, undefined, 'the factory entry stays hidden until its view exists');
});

test('index.html: skip link, sidebar before toolbar before content (focus order), no inline script / style / handler, no CDN', () => {
  const html = read('dashboard/index.html');
  assert.match(html, /class="mc-skip" href="#app"/);
  assert.ok(html.indexOf('id="mc-side"') < html.indexOf('<header class="top">') && html.indexOf('<header class="top">') < html.indexOf('<main id="app"'));
  assert.equal((html.match(/<script(?![^>]*\ssrc=)/g) || []).length, 0); assert.ok(!/\sstyle=/.test(html)); assert.ok(!/\son[a-z]+=/i.test(html));
  assert.ok(!/https?:\/\//.test(html), 'no external URL');
  for (const f of ['dashboard/base.css', 'dashboard/agenti.css', 'dashboard/mc/mc.css', 'dashboard/mc/tokens.css']) assert.ok(!/@import|url\(\s*['"]?https?:/.test(read(f)), f + ' loads nothing external');
  assert.ok(!/fonts\.(googleapis|gstatic)/.test(read('dashboard/mc/tokens.css')));
});

test('dashboard CSP stays strict and unchanged (script / style / connect self, no inline allowance)', () => {
  const srv = read('dashboard/server.mjs');
  assert.ok(srv.includes(`'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"`));
  assert.ok(!/unsafe-inline|unsafe-eval/.test(srv.slice(srv.indexOf('const SEC'), srv.indexOf('function readBody'))));
  for (const f of ['shell.js', 'agenti.js', 'preview-view.js', 'mc/icons.js', 'mc/nav-model.js']) { const src = read('dashboard/' + f); assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|document\.write\(/.test(src), f + ' builds DOM without innerHTML'); assert.ok(!/setAttribute\(\s*['"]style['"]/.test(src), f + ' sets no inline style attribute'); }
});

test('tokens v2 (concept C): graphite dark default + warm light, orange accent, alias layer; WCAG contrast of text / control borders on every surface', () => {
  const css = read('dashboard/mc/tokens.css');
  const decls = (src, sel) => { const m = new RegExp(sel.replace(/[[\]()]/g, '\\$&') + '\\{([^}]*)\\}').exec(src.replace(/\/\*[\s\S]*?\*\//g, '')); return m ? Object.fromEntries([...m[1].matchAll(/(--mc-[a-z0-9-]+):([^;]+);/g)].map((x) => [x[1], x[2].trim()])) : {}; };
  const dark = decls(css, ':root,[data-theme=dark]'), light = decls(css, '[data-theme=light]');
  assert.equal(dark['--mc-bg'], '#0F1012'); assert.equal(dark['--mc-accent'], '#FF8A3D'); assert.equal(dark['--mc-on-accent'], '#1A0E04'); assert.equal(light['--mc-bg'], '#F3F0EA');
  // light accent / warning / success are darkened minimally from concept.css (#B84508 / #946000 / #12804F) so they pass >= 4.5:1 on --mc-elevated (owner Q4); the deviation is documented in tokens.css
  assert.equal(light['--mc-accent'], '#B44408'); assert.equal(light['--mc-warning'], '#905D00'); assert.equal(light['--mc-success'], '#117749'); assert.match(css, /DEVIATIONS from concept\.css/);
  assert.match(css, /sha256 7c8a0d74cf702aa85f2cd70e36aff309d0d2a8564dcb46e67974b37304ea5746/);
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [name, t] of [['dark', dark], ['light', light]]) {
    for (const bg of ['--mc-bg', '--mc-surface', '--mc-elevated']) {
      for (const fg of ['--mc-text', '--mc-text-2', '--mc-text-3', '--mc-accent', '--mc-success', '--mc-warning', '--mc-error', '--mc-premium', '--mc-teal', '--mc-data']) assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${name} ${fg} on ${bg} = ${ratio(t[fg], t[bg]).toFixed(2)}`);
    }
    for (const bg of ['--mc-bg', '--mc-surface']) assert.ok(ratio(t['--mc-border-strong'], t[bg]) >= 3, `${name} border-strong on ${bg}`);
    assert.ok(ratio(t['--mc-edge-structure'], t['--mc-canvas']) >= 3, name + ' structure edge on the canvas (critique #10)');
    assert.ok(ratio(t['--mc-on-accent'], t['--mc-accent']) >= 4.5, name + ' on-accent'); assert.ok(ratio(t['--mc-on-warning'], t['--mc-warning']) >= 4.5, name + ' on-warning'); assert.ok(ratio(t['--mc-on-error'], t['--mc-error']) >= 4.5, name + ' on-error');
  }
  // status chips: text on its own tint, blended over bg / surface / elevated, must stay >= 4.5:1 (tint alpha comes from the rgba() chip token; text = matching -ink token)
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lumRgb = (c) => { const k = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; };
  for (const [name, t] of [['dark', dark], ['light', light]]) {
    for (const k of ['success', 'warning', 'error', 'accent', 'premium', 'teal', 'data']) {
      const m = /rgba\((\d+),(\d+),(\d+),([.\d]+)\)/.exec(t['--mc-' + k + '-chip']); assert.ok(m, name + ' chip token ' + k); const a = Number(m[4]);
      for (const bg of ['--mc-bg', '--mc-surface', '--mc-elevated']) {
        const base = rgb(t[bg]), tint = [m[1], m[2], m[3]].map(Number), blended = tint.map((v, i) => Math.round(v * a + base[i] * (1 - a)));
        const [x, y] = [lumRgb(rgb(t['--mc-' + k + '-ink'])), lumRgb(blended)].sort((p, q) => q - p); const r = (x + 0.05) / (y + 0.05);
        assert.ok(r >= 4.5, `${name} ${k}-ink on its chip over ${bg} = ${r.toFixed(2)}`);
      }
    }
  }
  // the no-attribute system-preference fallback carries exactly the light values
  const fb = decls(css, ':root:not([data-theme])'); assert.deepEqual(fb, light);
  for (const v of ['bg', 'ink', 'muted', 'line', 'glass', 'sink', 'green', 'amber', 'rose', 'violet', 'slate']) assert.match(css, new RegExp('--' + v + ':var\\(--mc-'));
  // owner Q3: Prehlad's data colour (--cyan / --grad) is the neutral --mc-data, not the orange accent; --faint follows --mc-text-3
  assert.match(css, /--cyan:var\(--mc-data\)/); assert.match(css, /--grad:var\(--mc-data\)/); assert.match(css, /--faint:var\(--mc-text-3\)/);
  assert.ok(!/Inter/.test(css), 'Inter is gone from the font stack (the concept uses system fonts)');
});

test('icons: licence notices (ISC + MIT) shipped with the set, hand-built via DOMParser from constants, no network', () => {
  const src = read('dashboard/mc/icons.js');
  assert.match(src, /Lucide - ISC License/); assert.match(src, /Feather - MIT License/); assert.match(src, /Permission to use, copy, modify, and\/or distribute/);
  assert.match(src, /DOMParser/); assert.ok(!/fetch\(|XMLHttpRequest|https?:\/\/(?!www\.w3\.org)/.test(src));
  const win = {}; const names = [...src.matchAll(/^ {4}"([a-z0-9]+)":/gm)].map((m) => m[1]);
  assert.ok(names.length >= 35, 'at least the ~35 icon subset: ' + names.length);
  vm.runInNewContext(src, { window: win, document: {}, DOMParser: class {} }); assert.equal(typeof win.AIH_ICON, 'function'); assert.ok(win.AIH_ICON_NAMES.includes('net'));
});

test('CSS accessibility rules are present: global focus ring, forced-colors, reduced motion, rail < 1024, drawer < 720, 44 px touch targets, sticky table header', () => {
  const css = read('dashboard/mc/mc.css'), ag = read('dashboard/agenti.css');
  assert.match(css, /:focus-visible\s*\{[^}]*outline: 2px solid var\(--mc-text\)/); assert.match(css, /scroll-padding-top/);
  assert.match(css, /@media \(forced-colors: active\)/); assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(max-width: 1023px\)/); assert.match(css, /@media \(max-width: 720px\)/); assert.match(css, /min-height: 44px/);
  assert.match(css, /\.mc-seg button\[aria-pressed="true"\][^}]*box-shadow: inset 0 -2px 0 var\(--mc-text\)/); assert.ok(!/\.mc-adv\[aria-pressed="true"\][^}]*--mc-accent/.test(css), 'M13: the advanced toggle is neutral');
  assert.match(ag, /\.ag-table th \{ position: sticky/); assert.match(ag, /forced-colors: active/); assert.match(ag, /prefers-reduced-motion: no-preference\) \{ \.ag-edge\.open/);
  for (const f of ['dashboard/mc/mc.css', 'dashboard/base.css']) assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(read(f).replace(/\/\*[\s\S]*?\*\//g, '')), f + ' uses tokens only (no hex)');
});

test('live graph a11y contract (static): tree + list alternative, aria-level, roving tabindex, full node names, polite batched feed with a pause button', () => {
  const js = read('dashboard/agenti.js');
  assert.match(js, /role: 'tree'/); assert.match(js, /'aria-level'/); assert.match(js, /'aria-posinset'/); assert.match(js, /role: 'treeitem'/);
  assert.match(js, /tabindex: tab \? '0' : '-1'/); assert.match(js, /'aria-label': gLabel\(n, byId\)/);
  assert.match(js, /ArrowDown/); assert.match(js, /ArrowLeft/); assert.match(js, /'Home'/);
  assert.match(js, /aria-hidden': 'true', focusable/); // edges are hidden from assistive technology
  assert.match(js, /role: 'log', 'aria-live': 'off'/); assert.match(js, /role: 'status', 'aria-live': 'polite'/); assert.match(js, /setTimeout\([^)]*5000\)|\}, 5000\)/);
  assert.match(js, /st\.feedPaused/);
  const css = read('dashboard/agenti.css'); assert.match(css, /\.ag-gn \{[^}]*min-height: 130px/); assert.match(css, /overflow-wrap: anywhere/);
});

test('prototype tier colours: top premium, senior data blue (orange is reserved for delegation), standard teal, light grey', () => {
  const css = read('dashboard/agenti.css');
  assert.match(css, /\.ag-tier-top \{ border-left-color: var\(--mc-premium-fill\)/); assert.match(css, /\.ag-tier-senior \{ border-left-color: var\(--mc-data\)/);
  assert.match(css, /\.ag-tier-standard \{ border-left-color: var\(--mc-teal\)/); assert.match(css, /\.ag-tier-light, \.ag-tier-none \{ border-left-color: var\(--mc-text-2\)/);
});

test('B1/B3: toolbar cannot overflow - filters popover below 1400 px, shrinkable search/crumbs, 56 px single-row header on the phone', () => {
  const css = read('dashboard/mc/mc.css'), js = read('dashboard/shell.js');
  assert.match(css, /header\.top\s*\{\s*min-width: 0; \}/); assert.match(css, /header\.top > \.mc-crumbs \{ flex: 1 1 0; min-width: 0; \}/); assert.match(css, /header\.top > \.mc-search \{ flex: 1 1 200px;/);
  assert.match(css, /@media \(max-width: 1399px\)[^}]*\.mc-filtersbtn \{ display: inline-flex; \}/); assert.match(css, /\.mc-filters \{ display: none; position: absolute;/);
  assert.match(css, /header\.top \{ height: 56px;/); assert.ok(!/header\.top \{ height: auto/.test(css));
  assert.match(js, /refs\.filters = h\('div', \{ class: 'mc-filters'[\s\S]*?proj, refs\.period\)/); assert.match(js, /'aria-controls': 'mc-filters'/);
  // period + project are children of the popover, not direct toolbar items
  assert.ok(!/topEl\.replaceChildren\([^)]*, proj,/.test(js));
});

test('B2: no model name in Slovak UI labels (Advisor = tier wording)', () => {
  assert.equal(SK.Advisor, 'Poradca'); assert.equal(SK.fable, 'poradca');
  for (const k of ['Advisor activations', 'Advisor outcome', 'Advisor activations table', 'Escalations (advisor)']) assert.ok(!/Fable/.test(SK[k]), k);
  assert.equal(SK['Live agents'], 'Live agenti');
});

test('B4-B8: scrollable graph region, drawer close button 44 px, 44 px targets, polite announcer + aria-pressed pause, argv shown as command text', () => {
  const js = read('dashboard/agenti.js'), sh = read('dashboard/shell.js'), css = read('dashboard/mc/mc.css');
  assert.match(js, /class: 'ag-g', role: 'region', tabindex: '0'/);
  assert.match(sh, /mc-drawer-close/); assert.match(css, /\.mc-side \.mc-drawer-close \{ display: inline-grid; \}/);
  assert.match(css, /\.mc-seg button, \.seg button \{ min-width: 44px; \}/); assert.match(css, /\.mc-field select \{ min-height: 44px; height: 44px; \}/);
  assert.match(js, /st\.announcer = h\('div', \{ class: 'mc-sr', role: 'status', 'aria-live': 'polite'/);
  assert.match(js, /'data-fk': 'feedpause', 'aria-pressed': String\(st\.feedPaused\)/);
  assert.ok(!/JSON\.stringify\(c\.argv/.test(js)); assert.match(js, /ag-argv/);
});

test('Wave 3: icon rail at <= 1100 px with the toggle kept, neutral toggle / segmented underline, 40 px header buttons, bell says what it counts, badges prefetched globally', () => {
  const css = read('dashboard/mc/mc.css'), js = read('dashboard/shell.js');
  assert.match(js, /matchMedia\('\(max-width: 1100px\)'\)/); assert.match(js, /lsGet\(SIDE\) !== 'full'/);
  const m1023 = css.slice(css.indexOf('@media (max-width: 1023px)'), css.indexOf('@media (max-width: 720px)')); assert.ok(!/\.mc-collapse\s*\{\s*display:\s*none/.test(m1023), 'the collapse toggle stays at 1024');
  assert.match(css, /\.mc-adv\[aria-pressed="true"\] \.mc-sw \{ background: var\(--mc-text-2\)/); assert.match(css, /\.mc-dh \.mc-ib, \.mc-detail-h \.mc-ib \{ flex: none; min-width: 40px; \}/);
  assert.match(js, /T\(' other alerts'\)/); assert.match(js, /refs\.bell\.setAttribute\('title', lbl\)/); assert.match(js, /a\.prefetch\(\)/);
});

// ---- F6: menu entries + tab strips (pure helpers of nav-model.js) ----
test('F6 nav: every tabOf points at an entry (no tabOf itself) of the same group; menu() = 12 entries with Prehlad items, 8 without; order and routes unchanged', () => {
  const groups = NAV.build(T);
  for (const g of groups) for (const it of g.items) if (it.tabOf) { const e = g.items.find((x) => x.id === it.tabOf); assert.ok(e && !e.tabOf, g.id + '/' + it.id); }
  const all = () => true, cc = (it) => it.host !== 'prehlad';
  const count = (m) => m.reduce((n, g) => n + g.entries.length, 0);
  assert.equal(count(NAV.menu(groups, all)), 12);
  assert.equal(count(NAV.menu(groups, cc)), 8);
  const m = NAV.menu(groups, all);
  assert.deepEqual([...m.map((g) => g.entries.length)], [4, 4, 2, 1, 1]);
  const an = m.find((g) => g.id === 'analytika').entries[0];
  assert.equal(an.label, 'Analytics'); assert.equal(an.icon, 'bars'); assert.equal(an.single, false);
  assert.deepEqual([...an.members.map((x) => x.route)], ['analytika/spotreba', 'analytika/tokeny', 'analytika/uspora', 'analytika/efektivita', 'analytika/kvalita', 'analytika/graphify', 'analytika/pomocnici']);
  assert.equal(NAV.table(T).byRoute['ai/ulohy'].sub, 'ulohy', 'route / sub of moved items are unchanged');
});

test('F6 nav: tabsFor() - Usage has 6 Control Center tabs (7 with helpers), Live agents = live + tasks + sessions, no strip below 2 visible tabs', () => {
  const groups = NAV.build(T);
  const t = NAV.tabsFor('analytika/tokeny', groups, (it) => it.host !== 'prehlad');
  assert.equal(t.entryRoute, 'analytika/spotreba'); assert.equal(t.tabs.length, 6);
  assert.deepEqual([...t.tabs.filter((x) => x.current).map((x) => x.route)], ['analytika/tokeny']);
  assert.equal(NAV.tabsFor('analytika/tokeny', groups, () => true).tabs.length, 7);
  assert.deepEqual([...NAV.tabsFor('ai/ulohy', groups, () => true).tabs.map((x) => x.route)], ['ai/live', 'ai/ulohy', 'ai/sessions']);
  assert.equal(NAV.tabsFor('ai/org', groups, () => true), null);
  assert.equal(NAV.tabsFor('nope/x', groups, () => true), null);
  // simple mode: only the simple items are visible -> single member, no strip
  const simple = (it) => it.host !== 'prehlad' && it.simple === true;
  assert.equal(NAV.tabsFor('ai/ulohy', groups, simple), null);
});

test('F6 nav: simple mode looks as before - Live entry becomes Tasks (href ai/ulohy), Usage stays Usage; empty groups vanish; entryOf() maps every route', () => {
  const groups = NAV.build(T), simple = (it) => it.host !== 'prehlad' && it.simple === true;
  const m = NAV.menu(groups, simple), flat = m.flatMap((g) => g.entries);
  const live = flat.find((e) => e.entryRoute === 'ai/live');
  assert.equal(live.single, true); assert.equal(live.label, 'Tasks'); assert.equal(live.href, 'ai/ulohy'); assert.equal(live.icon, 'tasks');
  assert.equal(flat.find((e) => e.entryRoute === 'analytika/spotreba').label, 'Usage');
  assert.deepEqual([...NAV.menu(groups, (it) => it.id === 'prehlad' && it.host === 'both').map((g) => g.id)], ['ai']);
  assert.equal(NAV.entryOf('ai/ulohy', groups), 'ai/live'); assert.equal(NAV.entryOf('ai/live', groups), 'ai/live');
  assert.equal(NAV.entryOf('system/advisor', groups), 'system/nastavenia'); assert.equal(NAV.entryOf('praca/historia', groups), 'praca/appky');
  assert.equal(NAV.entryOf('tvorba/dizajn/porovnanie', groups), 'tvorba/dizajn'); assert.equal(NAV.entryOf('x/y', groups), null);
  for (const g of groups) for (const it of g.items) assert.ok(NAV.entryOf(g.id + '/' + it.id, groups), it.id);
});

test('F6: shell.js and nav-model.js are syntactically valid scripts', () => {
  for (const f of ['dashboard/shell.js', 'dashboard/mc/nav-model.js']) assert.doesNotThrow(() => new vm.Script(read(f), { filename: f }), f);
});

test('resolve(): the Design Studio route may carry the app as a 4th part (#tvorba/dizajn/<view>/<productId>) and stays canonical', () => {
  const tbl = NAV.table(T);
  assert.deepEqual({ ...NAV.resolve({ hash: '#tvorba/dizajn/nahlady/prd-0123abcd', search: '' }, tbl) }, { route: 'tvorba/dizajn', view: 'nahlady', redirected: false });
  assert.equal(NAV.redirect({ hash: '#tvorba/dizajn/nahlady/prd-0123abcd', search: '' }), null);
  assert.equal(NAV.resolve({ hash: '#tvorba/dizajn/nahlady', search: '' }, tbl).redirected, false, 'the old 3-part link keeps working');
  assert.equal(NAV.resolve({ hash: '#tvorba/dizajn/nahlady/UPPER', search: '' }, tbl).route, NAV.DEFAULT_ROUTE, 'a malformed 4th part is not canonical');
});
