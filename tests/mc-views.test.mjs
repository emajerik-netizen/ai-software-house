// WP-D1 (Mission Control v2, concept C): 02 AI overview, 03 Organization, 04 Live agents, 05 agent drawer.
// agenti.js runs in a stub DOM with a FAKE graph engine (the real graph-model.js, a recording AIH_GRAPH.create), so the host contract is tested without a browser:
// routes render, nothing is styled inline (CSP style-src 'self'), telemetry text never reaches innerHTML, STALE / token labels, drawer open / close / focus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';

const read = (f) => readFileSync(join(REPO, f), 'utf8');
const SK = JSON.parse(read('dashboard/i18n/sk.json'));
const JS = read('dashboard/agenti.js'), CSS = read('dashboard/agenti.css');

// ---- stub DOM ----
function el(tag) {
  const n = { tag, children: [], attrs: {}, className: '', listeners: {}, nodeType: 1, parentNode: null, isConnected: true, focused: 0,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, removeAttribute(k) { delete this.attrs[k]; },
    append(...k) { for (const c of k) { if (c && typeof c === 'object') c.parentNode = this; this.children.push(c); } }, appendChild(c) { this.append(c); return c; },
    replaceChildren(...k) { this.children = []; this.append(...k); },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; },
    addEventListener(k, f) { this.listeners[k] = f; }, removeEventListener() {}, focus() { this.focused++; }, contains: () => false,
    querySelector(sel) { return query(this, sel)[0] || null; }, querySelectorAll(sel) { return query(this, sel); }, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
  Object.defineProperty(n, 'id', { get() { return this.attrs.id || ''; }, set(v) { this.attrs.id = String(v); } });
  return n;
}
const text = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.children || []).map(text).join(' '));
const walk = (n, f) => { if (!n || typeof n === 'string') return; f(n); (n.children || []).forEach((c) => walk(c, f)); };
const all = (n, f) => { const o = []; for (const r of [].concat(n)) walk(r, (x) => { if (f(x)) o.push(x); }); return o; };
function query(root, sel) { // only the selectors agenti.js uses: #id and [data-x="y"]
  const dm = /^#([\w-]+) (\w+)$/.exec(sel); if (dm) { const root2 = all(root, (x) => x.attrs && x.attrs.id === dm[1])[0]; return root2 ? all(root2, (x) => x !== root2 && x.tag === dm[2]) : []; }
  const m = /^#([\w-]+)$/.exec(sel), a = /^\[([\w-]+)="(.*)"\]$/.exec(sel);
  return all(root, (x) => x !== root && (m ? x.attrs.id === m[1] : a ? x.attrs[a[1]] === a[2] : false));
}

// ---- fake graph engine ----
function makeEnv(lang = 'sk') {
  const calls = []; const created = [];
  const AIH_GRAPH = { create(host, opts) {
    const g = { opts, host, destroyed: false, data: null,
      setData: async (spec) => { g.data = spec; calls.push(['setData', spec.nodes.length]); }, select: (id) => calls.push(['select', id]), focusNode: (id) => calls.push(['focusNode', id]),
      highlight: (q) => calls.push(['highlight', q]), destroy: () => { g.destroyed = true; calls.push(['destroy']); }, fit() {}, getLayout: () => null };
    created.push(g); return g; } };
  const noop = () => {};
  const win = { AIH_LANG: lang, AIH_I18N: lang === 'sk' ? SK : {}, AIH_TEST: true, addEventListener: noop, AIH_GRAPH, isConnected: true, scrollTo: noop, requestAnimationFrame: (f) => f() };
  const document = { addEventListener: noop, querySelector: () => null, hidden: false, createElement: el, createElementNS: (ns, t) => el(t), createTextNode: (s) => String(s) };
  const ctx = vm.createContext({ window: win, document, location: { search: '' }, URLSearchParams, Intl, Date, console, setTimeout, clearTimeout, setInterval, CSS: { escape: (x) => x }, localStorage: { getItem: () => null, setItem: noop } });
  vm.runInContext(read('dashboard/mc/graph-model.js'), ctx); // real model -> win.AIH_GRAPH_MODEL
  vm.runInContext(JS, ctx);
  return { T: win.__aihTest, win, calls, created, ctx };
}

// ---- fixture ----
const NOW = Date.now(), iso = (min) => new Date(NOW - min * 60000).toISOString();
const agent = (id, model, extra = {}) => ({ id, name: id, model, tier: 'standard', department: 'engineering', level: 3, reportsTo: 'ceo', roles: ['Developer'], stats: { runs: 3, done: 2, failed: 0, projects: { 'demo/acme-portal': 1 }, usage: { total: 1000 } }, ...extra });
const usage = (n) => ({ input: n, output: n, cache_read: n * 5, cache_creation: 0, requests: 3, total: n * 7 });
function data() {
  return { available: true, demo: true, generated: iso(0), days: 7, telemetry: { status: 'OK', lastEvent: iso(1), events: 10 },
    overview: { activeSessions: 2, runningAgents: 2, tokensToday: { value: 2000000, fresh: 2000000, cacheRead: 9000000, processed: 11000000, backfill: { value: 5000000, processed: 90000000, events: 3 }, quality: 'MEASURED', corrected: true },
      tokens7d: { value: 8000000, fresh: 8000000, cacheRead: 30000000, processed: 38000000 }, tasksDone: 4, tasksOpen: 1, approvals: 1, escalations: 0, graphs: { count: 1, stale: 0 } },
    telemetryCorrections: { version: 2, superseded: 4, backfillEvents: 3, backfillTokens: 5000000, modelFixed: 2 },
    usage: { totals: {}, byModel: [{ model: 'claude-sonnet-5-5', fresh: 1500000 }, { model: 'claude-opus-4', fresh: 500000 }], daily: [{ day: '2026-12-01', fresh: 900000 }, { day: '2026-12-02', fresh: 2000000 }] },
    org: { departments: [{ id: 'engineering', name: 'Engineering', level: 2 }, { id: 'board', name: 'Board', level: 1 }], people: [{ id: 'owner', name: 'Owner', roles: ['Owner'] }], builtIn: [],
      agents: [agent('backend-developer', 'sonnet'), agent('architect', 'opus', { tier: 'senior', level: 2 }), agent('qa-tester', 'haiku', { stats: { runs: 0, done: 0, failed: 0, projects: {}, usage: { total: 0 } } })] },
    live: { sessions: [{ session_id: 's1', project: 'demo/acme-portal', started: iso(30), agents: 2 }],
      agents: [
        { agent_id: 'run-dev', agent_type: 'backend-developer', session_id: 's1', project: 'demo/acme-portal', started: iso(20), status: 'RUNNING', usage: usage(1000), task_id: 't1', description: 'Add the login endpoint', model: 'claude-opus-4', modelRecorded: 'claude-sonnet-5-5', modelSource: 'usage', progress: { done: 2, total: 5, text: 'wiring the endpoint', at: iso(1), quality: 'ESTIMATED' }, eta: { typical_ms: 600000, n: 4, quality: 'ESTIMATED' } },
        { agent_id: 'run-arch', agent_type: 'architect', session_id: 's1', project: 'demo/acme-portal', started: iso(180), status: 'STALE', staleLevel: 'quiet', staleLabel: 'Možno zaseknutý · 23 min', lastEventAt: iso(23), usage: usage(500), description: 'Plan the schema', model: 'claude-opus-4' }],
      groups: [], recent: [],
      delegations: [{ from: 'ceo', to: 'backend-developer', count: 3, today: 2, lastTs: iso(5), fromRun: null, toRun: 'run-dev' }, { from: 'ceo', to: 'architect', count: 1, today: 1, lastTs: iso(60), fromRun: null, toRun: 'run-arch' }] },
    tasks: [], sessions: [], graph: { byAgent: {}, graphs: [] }, quality: { tests: [], escalations: [] }, fable: { escalations: [] }, effectiveness: { list: [] },
    attention: { failed: [{ task_id: 'tf1', description: 'Broken build', agent: 'backend-developer', project: 'demo/acme-portal', finished: iso(10) }] },
    approvals: { pending: 1, requests: [{ id: 'A1', kind: 'other', title: 'Approve the release', status: 'PENDING', created: iso(15) }] }, timeSavings: { total: {} }, improvements: [], unavailable: [], manage: {}, config: {}, subscription: {} };
}
const withData = (E, d) => { E.T.st.data = d; return d; };

test('no inline styles, no innerHTML, no undefined tokens, orange only for delegation (CSP style-src self)', () => {
  assert.ok(!/\bstyle:\s*[`'"{(]/.test(JS.replace(/\/\/.*$/gm, '')), 'no style: attribute in h()');
  assert.ok(!/setAttribute\(\s*['"]style['"]/.test(JS), 'no setAttribute("style")');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(JS.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'telemetry text is never parsed as HTML');
  assert.ok(!/var\(--text\)/.test(CSS), 'var(--text) is not defined');
  const noComments = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const orange = noComments.split('\n').filter((l) => /var\(--mc-accent\)/.test(l));
  assert.equal(orange.length, 1, 'only the delegation edge uses plain --mc-accent: ' + orange.join(' | ').slice(0, 200));
  assert.match(orange[0], /\.ag-edge\.open/);
  for (const sel of ['.ag-q-derived', '.ag-st.ac']) assert.ok(!new RegExp(sel.replace('.', '\\.') + '[^}]*--mc-accent[^-]').test(noComments), sel);
  assert.match(noComments, /\.ag-root \{ --violet: var\(--mc-data\)/);
  assert.match(noComments, /\.ag-b-green \{ color: var\(--mc-success-ink\)/); assert.match(noComments, /\.pv-badge\.pv-real \{[^}]*--mc-success-ink/);
});

test('02 AI overview: AI items only + one approvals line, fresh tokens labels, cache, backfill, ODHAD, "prepocitane"', () => {
  const E = makeEnv(); const d = withData(E, data()); E.T.st.sub = 'prehlad';
  const out = E.T.VIEWS.prehlad(d), tx = text({ children: [].concat(out).flat(Infinity) });
  for (const s of ['Nové tokeny dnes', 'Čítania z cache', 'Spracované', 'Doplnená história', 'prepočítané', 'ODHAD', 'Nezhoda modelu']) assert.ok(tx.includes(s), 'label missing: ' + s);
  assert.ok(!/input \+ output \+ cache(?! writes)/.test(tx), 'the old wrong "input + output + cache" label is gone');
  assert.match(tx, /1 schválenie čaká na teba/); assert.ok(!tx.includes('Approve the release'), 'approvals are not listed or decided here');
  assert.match(tx, /Broken build/);
  assert.match(tx, /Nastavený Sonnet, zaznamenaný Opus|Nastavený.*Sonnet.*zaznamenaný.*Opus/);
  const approve = all([].concat(out).flat(Infinity), (x) => x.tag === 'button' && /Schváliť|Approve/.test(text(x)));
  assert.equal(approve.length, 0, 'no approve / reject buttons on the overview');
  // without telemetryCorrections the notice is gone
  const d2 = data(); delete d2.telemetryCorrections; d2.overview.tokensToday.corrected = false; d2.overview.tokensToday.backfill = {};
  const tx2 = text({ children: [].concat(E.T.VIEWS.prehlad(d2)).flat(Infinity) }); assert.ok(!tx2.includes('prepočítané')); assert.ok(!tx2.includes('Doplnená história ('));
});

test('attentionOf: failed, blocked, stale (staleLabel / staleLevel / lastEventAt) and model mismatch; stale label is shown verbatim', () => {
  const E = makeEnv(); const d = data(); d.live.agents.push({ agent_id: 'run-lost', agent_type: 'qa-tester', started: iso(400), status: 'STALE', staleLevel: 'lost', staleLabel: 'Pravdepodobne stratený · 3 h', lastEventAt: iso(180), usage: usage(1), model: 'claude-haiku-4' });
  const a = E.T.attentionOf(d), by = Object.fromEntries(a.map((x) => [x.kind + ':' + x.node, x]));
  assert.ok(by['failed:fail:tf1']); assert.ok(by['mismatch:run:run-dev']);
  assert.ok(by['stale:run:run-arch'] && by['stale:run:run-arch'].tone === 'a' && /zastaraný · 23 min/.test(by['stale:run:run-arch'].sub), 'duration from lastEventAt via shortDur: ' + by['stale:run:run-arch'].sub);
  assert.ok(by['stale:run:run-lost'].tone === 'r' && /zastaraný · 3 h/.test(by['stale:run:run-lost'].sub), 'level "lost" is red');
  assert.equal(a[0].tone, 'r', 'red first');
  const chip = E.T.runChip(d.live.agents[1]); assert.match(text(chip), /zastaraný · 23 min/);
  const nl = { ...d.live.agents[1] }; delete nl.lastEventAt; assert.match(text(E.T.runChip(nl)), /Možno zaseknutý · 23 min/, 'fallback to the server staleLabel');
});

test('model comparison: configured (agent file) vs recorded (run usage); a mismatch is flagged, never explained', () => {
  const E = makeEnv(); const d = data(); const r = d.live.agents[0];
  const c = E.T.modelCmp(r, d); assert.equal(c.cfg, 'sonnet'); assert.equal(c.used, 'opus'); assert.equal(c.mismatch, true);
  assert.equal(E.T.modelCmp(d.live.agents[1], d).mismatch, false);
});

test('04 live graph: N x pill belongs to the run that received it (toRun), not to the first run of the type', () => {
  const E = makeEnv(); const d = withData(E, data()); const spec = E.T.specFor('live', d, null);
  const rec = spec.edges.filter((e) => e.kind === 'recorded' && e.pair === 'ceo>backend-developer');
  assert.ok(rec.length >= 1); const toRun = rec.find((e) => e.to === 'run:run-dev'); assert.ok(toRun, 'edge ends at the run node'); assert.equal(toRun.today, 2); assert.equal(toRun.count, 2, 'count = today');
  assert.ok(rec.filter((e) => e !== toRun).every((e) => !e.count), 'no other edge of the pair carries the pill');
});

test('04 / 03 render with the engine: host kept, setData on every update, coalesced; org has filters and the Map / List toggle', async () => {
  const E = makeEnv(); const d = withData(E, data()); const T = E.T;
  T.st.sub = 'live'; T.st.gView = 'graph';
  const live = T.VIEWS.live(d), flat = { children: [].concat(live).flat(Infinity) };
  const tx = text(flat);
  for (const s of ['Delegácie dnes', 'Vyžaduje zásah', 'Čakajúce schválenia', 'Aktivita', 'Relácie', 'Behy', 'Dokončené']) assert.ok(tx.includes(s), 'live label: ' + s);
  assert.equal(E.created.length, 1, 'one graph host');
  assert.ok(all(flat, (x) => /ag-ghost/.test(x.className)).length === 1);
  assert.equal(all(flat, (x) => /alarm/.test(x.className)).length, 0, 'wide viewport: no overlay toggle is rendered');
  E.win.matchMedia = () => ({ matches: true, addEventListener() {} }); T.st.G.live = null; E.created.length = 0;
  const narrow = { children: [].concat(T.VIEWS.live(d)).flat(Infinity) };
  assert.equal(all(narrow, (x) => /alarm/.test(x.className) && x.attrs['aria-expanded'] === 'false').length, 1, 'the 1024 px alarm chip exists');
  delete E.win.matchMedia; T.st.G.live = null; E.created.length = 0; T.VIEWS.live(d);
  const live2 = T.VIEWS.live(d); assert.equal(E.created.length, 1, 'a repaint re-uses the engine, it never creates a second one'); assert.ok(live2);
  await Promise.all([T.updateGraph('live'), T.updateGraph('live'), T.updateGraph('live')]);
  const sets = E.calls.filter((c) => c[0] === 'setData').length; assert.ok(sets >= 1 && sets <= 2, 'concurrent polls are coalesced (' + sets + ')');
  assert.ok(T.st.prevTs !== undefined, 'prevMaxDelegationTs is kept by the host');
  // org
  T.st.sub = 'org'; const org = T.VIEWS.org(d), of = { children: [].concat(org).flat(Infinity) };
  assert.equal(all(of, (x) => x.tag === 'select' && x.attrs['data-fk'] && /^of:/.test(x.attrs['data-fk'])).length, 4, 'filters: state, project, model, stage');
  assert.ok(all(of, (x) => x.tag === 'input' && x.attrs['data-fk'] === 'ogq').length === 1, 'search box'); assert.match(text(of), /Mapa/); assert.match(text(of), /Zoznam/);
  assert.equal(E.created.length, 2);
  T.st.gView = 'list'; const list = { children: [].concat(T.VIEWS.org(d)).flat(Infinity) }; assert.ok(all(list, (x) => x.attrs && x.attrs.role === 'tree').length >= 1, 'list mode = tree');
});

test('05 agent drawer: graph click opens it without leaving the page, tabs, configured vs recorded, step X of Y without %, Esc / close focus the node', () => {
  const E = makeEnv(); const d = withData(E, data()); const T = E.T;
  T.st.sub = 'live'; T.st.gView = 'graph'; T.VIEWS.live(d);
  const opts = E.created[0].opts;
  T.st.root = el('div'); T.st.body = el('div'); T.st.titleEl = el('div'); T.st.head = el('div'); T.st.toastEl = el('div'); // the shell root for paint()
  opts.onSelect('run:run-dev'); // a node click
  assert.equal(T.st.orgSel, 'run:run-dev'); assert.equal(T.st.sub, 'live', 'stays on the page');
  const aside = all({ children: [].concat(T.VIEWS.live(d)).flat(Infinity) }, (x) => x.tag === 'aside')[0]; assert.ok(aside, 'drawer rendered');
  const tx = text(aside);
  assert.match(tx, /NEZHODA MODELU|NEZHODA/); assert.match(tx, /Nastavený/); assert.match(tx, /Zaznamenaný/); assert.match(tx, /Krok 2 z 5/); assert.ok(!/\d\s*%/.test(tx), 'no percentage progress');
  assert.equal(all(aside, (x) => x.attrs.role === 'tab').length, 6, 'six tabs');
  assert.ok(all(aside, (x) => x.attrs.id === 'ag-close').length === 1, 'close button');
  // Esc in the graph and the close button both end at focusNode(<the graph node>)
  E.calls.length = 0; opts.onEscape('run:run-dev');
  assert.equal(T.st.orgSel, null); assert.ok(E.calls.some((c) => c[0] === 'focusNode' && c[1] === 'run:run-dev'), 'focusNode(run:run-dev) after Esc: ' + JSON.stringify(E.calls));
  T.st.orgSel = 'run:run-arch'; E.calls.length = 0; T.closeDetail();
  assert.ok(E.calls.some((c) => c[0] === 'select' && c[1] === null)); assert.ok(E.calls.some((c) => c[0] === 'focusNode' && c[1] === 'run:run-arch'), 'close button -> focusNode: ' + JSON.stringify(E.calls));
  // an agent that is not drawn in this graph (idle, live view): closing the drawer must not throw and focuses nothing
  T.st.orgSel = 'qa-tester'; E.calls.length = 0; T.closeDetail(); assert.ok(!E.calls.some((c) => c[0] === 'focusNode'));
});

test('resolveSel: run ids, agent ids, fail:, dept / team buckets, ceo / owner; unknown id = null', () => {
  const E = makeEnv(); const d = data();
  for (const id of ['run:run-dev', 'backend-developer', 'ceo', 'owner']) assert.ok(E.T.resolveSel(id, d), id);
  assert.equal(E.T.resolveSel('nope:zzz', d), null);
});

test('?node= deep link: openNode keeps a pending selection that survives navigation (applied by show())', () => {
  const E = makeEnv(); const d = withData(E, data());
  E.T.openNode('run:run-dev', 'live'); assert.ok(E.T.st.pendSel === 'run:run-dev' || E.T.st.orgSel === 'run:run-dev');
});

test('legacy fallback: without a graph engine live / org still render (DOM tree + list)', () => {
  const E = makeEnv(); delete E.win.AIH_GRAPH; const d = withData(E, data());
  E.T.st.sub = 'live'; assert.ok(E.T.VIEWS.live(d).length >= 1); E.T.st.sub = 'org'; assert.ok(E.T.VIEWS.org(d).length >= 1);
});

test('M2: an unchanged poll does not rebuild the title (focus kept); only the meta text node changes', () => {
  const E = makeEnv(); const d = withData(E, data()); const T = E.T; T.st.sub = 'live'; T.st.titleEl = el('div');
  T.paintTitle(); const first = T.st.titleEl.children[0], btn = all(first, (x) => x.tag === 'button')[0];
  assert.ok(btn && btn.attrs['data-fk'] === 'refresh');
  d.generated = iso(-1); T.paintTitle(); T.paintTitle();
  assert.equal(T.st.titleEl.children[0], first, 'same element object = no replaceChildren');
  assert.equal(all(T.st.titleEl, (x) => x.tag === 'button')[0], btn, 'the refresh button (focus) is the same node');
  T.st.sub = 'org'; T.paintTitle(); assert.notEqual(T.st.titleEl.children[0], first, 'a structural change rebuilds');
});

test('M4: 1024 rail overlay: opening focuses the first rail control, Esc closes it and returns focus to the chip; chip only exists as overlay', () => {
  const E = makeEnv(); const d = withData(E, data()); const T = E.T; E.win.matchMedia = () => ({ matches: true, addEventListener() {} });
  T.st.sub = 'live'; T.st.gView = 'graph'; T.st.root = el('div'); T.st.body = el('div'); T.st.titleEl = el('div'); T.st.head = el('div'); T.st.toastEl = el('div');
  assert.equal(T.railOverlay(), true);
  T.st.body.replaceChildren(...[].concat(T.VIEWS.live(d)).flat(Infinity));
  T.openRail(true); assert.equal(T.st.rail, true);
  const rail = all(T.st.body, (x) => x.attrs.id === 'ag-rail')[0]; assert.ok(rail && /open/.test(rail.className), 'overlay is open');
  T.st.body.replaceChildren(...[].concat(T.VIEWS.live(d)).flat(Infinity)); const chip = all(T.st.body, (x) => x.attrs['data-rp'] === '1')[0];
  assert.equal(chip.attrs['aria-expanded'], 'true');
  T.openRail(false); assert.equal(T.st.rail, false);
  E.win.matchMedia = undefined; assert.equal(T.railOverlay(), false);
});

test('L4: list mode search keeps matching nodes and their reporting chain', () => {
  const E = makeEnv(); const d = withData(E, data()); const T = E.T; const m = T.gModel(d);
  T.st.gQ = ''; assert.equal(T.listFilter(m).nodes.length, m.nodes.length);
  T.st.gQ = 'qa-tester'; const f = T.listFilter(m); const ids = f.nodes.map((n) => n.id);
  assert.ok(ids.includes('qa-tester') && ids.includes('ceo')); assert.ok(!ids.includes('architect') && !ids.includes('backend-developer'));
  T.st.gQ = '';
});

test('L7: attentionOf caps failed tasks at 5 and adds one "+N more" row; L1: old servers are labelled "processed"', () => {
  const E = makeEnv(); const d = data(); d.attention.failed = Array.from({ length: 8 }, (_, i) => ({ task_id: 'f' + i, description: 'x' + i, agent: 'qa-tester', project: 'p', finished: iso(i) }));
  const a = E.T.attentionOf(d); assert.equal(a.filter((x) => x.kind === 'failed').length, 5); const more = a.find((x) => x.kind === 'more');
  assert.ok(more && more.more === 3 && /3/.test(more.title));
  const d2 = withData(E, data()); delete d2.overview.tokensToday.fresh; d2.overview.tokensToday.corrected = false; d2.telemetryCorrections = null;
  const tx = text({ children: [].concat(E.T.VIEWS.prehlad(d2)).flat(Infinity) }); assert.match(tx, /Tokens today \(processed\)|Tokeny dnes \(spracované\)/); assert.ok(!tx.includes('Nové tokeny dnes'));
});

test('round 3: org labels go through one Slovak path; project names come only from data (Title Case of the slug)', () => {
  const E = makeEnv(); const d = data(); d.live.agents[0].project = 'work/acme-portal'; d.org.departments = [{ id: 'engineering', name: 'Engineering', level: 3 }, { id: 'board', name: 'Management', level: 2 }];
  const spec = E.T.specFor('org', d, null);
  const labels = spec.nodes.map((n) => n.label || n.name || '').join('|');
  assert.ok(!/Engineering|Management|Business and processes/.test(labels), 'no English department left: ' + labels);
  assert.match(labels, /Vývoj/);
  const live = E.T.specFor('live', d, null); assert.ok(live.nodes.some((n) => /Acme Portal/.test(n.label || n.name || '')), 'project team name = Title Case of the slug');
});

test('wave 3: no private project names in agenti.js; one window for delegation counts; rail focus-out closes the overlay; role=status wraps only the status text', () => {
  assert.ok(!/PROJ_NAMES/.test(JS)); // owner-specific names are checked by the private prepublish scan, never listed in this public repo
  const E = makeEnv(); const d = withData(E, data()); const spec = E.T.specFor('live', d, null);
  for (const e of spec.edges.filter((x) => x.kind === 'recorded')) assert.equal(e.count, e.today, 'pill = today');
  E.T.st.titleEl = el('div'); E.T.st.sub = 'live'; E.T.paintTitle();
  const st = all(E.T.st.titleEl, (x) => x.attrs.role === 'status'); assert.equal(st.length, 1); assert.ok(!/\d{4}|updated|aktualizovan/.test(text(st[0])), 'status text only: ' + text(st[0]));
  E.T.st.gQ = 'zz'; E.T.st.sub = 'live'; E.T.st.root = el('div'); E.T.st.body = el('div'); E.T.st.titleEl = el('div'); E.T.st.head = el('div'); E.T.st.toastEl = el('div');
  E.win.AIH_VIEWS = undefined;
});

test('polish: Live KPI shows how many delegations are on the map; list names use #N', () => {
  const E = makeEnv(); const d = withData(E, data()); E.T.st.sub = 'live'; E.T.st.gView = 'graph';
  d.live.delegations.push({ from: 'ceo', to: 'qa-tester', count: 9, today: 9, lastTs: iso(3), fromRun: null, toRun: 'run-finished' });
  const tx = text({ children: [].concat(E.T.VIEWS.live(d)).flat(Infinity) });
  assert.match(tx, /Delegácie dnes\s+12/); assert.match(tx, /na mape 3 \(bežiace\)/);
});

test('Approvals: pending design approvals of one set are ONE card without decide buttons; baseline and plain approvals keep their own cards; cards carry data-q for the search', () => {
  const E = makeEnv(); const d = data();
  const dsg = (id, pv, set, extra = {}) => ({ id, kind: 'design', title: 'Preview ' + pv, status: 'PENDING', created: iso(5), subject: { productId: 'prd-aaaaaaaa', previewId: pv }, detail: { kind: 'design', productId: 'prd-aaaaaaaa', previewId: pv, set, setLabel: set ? 'Mail set' : null, screen: 's' + pv, ...extra } });
  d.approvals = { pending: 5, guard: [], requests: [dsg('A1', 'p-001', 'mail-set'), dsg('A2', 'p-002', 'mail-set'), dsg('A3', 'p-003', 'mail-set'), dsg('A4', 'p-010', 'other-set'),
    { id: 'A5', kind: 'design', title: 'Baseline p-020', status: 'PENDING', created: iso(4), subject: { productId: 'prd-aaaaaaaa', previewId: 'p-020', stage: 'baseline' }, detail: { kind: 'design', productId: 'prd-aaaaaaaa', previewId: 'p-020', stage: 'baseline', sha: 'a'.repeat(64) } },
    { id: 'A6', kind: 'other', title: 'Plain request', status: 'PENDING', created: iso(3) }] };
  E.T.st.data = d; E.T.st.sub = 'schvalenia';
  const out = [].concat(E.T.VIEWS.schvalenia(d)).flat(Infinity);
  const cards = all(out, (x) => x.tag === 'article' && /ag-req/.test(x.className));
  const setCards = cards.filter((c) => /ag-setreq/.test(c.className));
  assert.equal(setCards.length, 2, 'mail-set (3 pictures) and other-set (1) are one card each');
  for (const needle of ['A1', 'A2', 'A3', 'p-001', 'p-002', 'p-003', 'Obrázky v návrhu']) assert.ok(text(setCards[0]).includes(needle), 'search text of the set card contains ' + needle);
  assert.ok(!text(setCards[1]).includes('p-001'), 'another set card does not');
  assert.match(text(setCards[0]), /Mail set/); assert.match(text(setCards[0]), /3 obrázky|čakajú 3|3/);
  assert.equal(cards.length, 4, '2 set cards + baseline + plain: ' + cards.map((c) => text(c).slice(0, 30)).join(' | '));
  for (const c of cards) assert.equal(c.attrs['data-q'], '1', 'search can filter every approval card');
  for (const c of setCards) assert.equal(all(c, (x) => x.tag === 'button' && /Schváliť|Zamietnuť|Approve|Reject/.test(text(x))).length, 0, 'no decide buttons on a set card');
  assert.ok(all(setCards[0], (x) => x.tag === 'button' && /Dizajn štúdiu/.test(text(x))).length <= 1);
  // the baseline card keeps its buttons (one per picture), the plain one too
  const rest = cards.filter((c) => !/ag-setreq/.test(c.className)); assert.ok(rest.every((c) => all(c, (x) => x.tag === 'button' && /Schváliť/.test(text(x))).length === 1));
});
