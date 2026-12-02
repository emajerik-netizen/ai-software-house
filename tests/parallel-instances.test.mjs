// Extension 5/6 follow-ups: decision "Other" for approvals, parallel agent instances (analytics grouping + views), small UI fixes (skip link, h1, wording).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { REPO, tempHome } from './helpers.mjs';

const HOME = tempHome('aih-par-'); const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH; mkdirSync(AIH, { recursive: true });
const M = await import('../ai-house/lib/manage.mjs');
const A = await import('../ai-house/lib/analytics.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const read = (f) => readFileSync(join(REPO, f), 'utf8');
const SK = JSON.parse(read('dashboard/i18n/sk.json'));
const msgOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };

test('approvals: decision OTHER needs a note and is refused for product / production / permissions / install kinds', () => {
  const a = M.approvalRequest({ kind: 'other', title: 'x', reason: 'r' });
  assert.match(msgOf(() => M.approvalDecide(a.id, 'OTHER', '', 'owner', { via: 'gui' })), /needs a note/);
  const d = M.approvalDecide(a.id, 'OTHER', 'ask me again on Monday', 'owner', { via: 'gui' });
  assert.equal(d.status, 'OTHER'); assert.equal(d.decisionNote, 'ask me again on Monday');
  for (const k of ['production', 'permissions']) { const r = M.approvalRequest({ kind: k, title: 'x', reason: 'r' }); assert.match(msgOf(() => M.approvalDecide(r.id, 'OTHER', 'n', 'owner', { via: 'gui' })), /not allowed/, k); }
  const inst = M.approvalRequest({ kind: 'install', title: 'x', reason: 'r', subject: { package: 'graphifyy' } }); assert.match(msgOf(() => M.approvalDecide(inst.id, 'OTHER', 'n', 'owner', { via: 'gui' })), /not allowed/);
  for (const k of M.PRODUCT_APPROVAL_KINDS) assert.ok(M.OTHER_FORBIDDEN_KINDS.includes(k), k);
  assert.match(msgOf(() => M.approvalDecide(a.id, 'MAYBE', 'n', 'owner', { via: 'gui' })), /decision/);
});

test('analytics.groupRunning: per type, oldest first, only RUNNING, capped with a "more" count, sessions counted', () => {
  const t = (m) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();
  const runs = [
    { agent_id: 'r3', agent_type: 'dev', status: 'RUNNING', started: t(30), session_id: 's2', project: 'p2' },
    { agent_id: 'r1', agent_type: 'dev', status: 'RUNNING', started: t(1), session_id: 's1', project: 'p1' },
    { agent_id: 'r2', agent_type: 'dev', status: 'RUNNING', started: t(10), session_id: 's1', project: 'p1' },
    { agent_id: 'r4', agent_type: 'dev', status: 'COMPLETED', started: t(0), session_id: 's1' },
    { agent_id: 'q1', agent_type: 'qa', status: 'RUNNING', started: t(5), session_id: 's1', project: 'p1' },
    { agent_id: 'x', status: 'RUNNING', started: t(5) },
  ];
  const g = A.groupRunning(runs);
  assert.deepEqual(g.map((x) => x.agent_type), ['dev', 'qa']);
  assert.deepEqual(g[0].ids, ['r1', 'r2', 'r3']); assert.equal(g[0].total, 3); assert.equal(g[0].more, 0); assert.equal(g[0].sessions, 2); assert.equal(g[0].projects, 2);
  assert.equal(g[1].total, 1);
  const many = Array.from({ length: 20 }, (_, i) => ({ agent_id: 'm' + String(i).padStart(2, '0'), agent_type: 'dev', status: 'RUNNING', started: t(i), session_id: 's' + i }));
  const c = A.groupRunning(many); assert.equal(c[0].ids.length, A.MAX_INSTANCES); assert.equal(c[0].more, 8); assert.equal(c[0].total, 20);
  assert.deepEqual(A.groupRunning([]), []); assert.deepEqual(A.groupRunning(null), []);
});

// ---- views in a stub DOM: a tiny element tree is enough to read names, labels and structure ----
function el(tag) { return { tag, children: [], attrs: {}, className: '', style: {}, listeners: {}, nodeType: 1,
  setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, append(...k) { this.children.push(...k); }, addEventListener(k, f) { this.listeners[k] = f; }, querySelector: () => null, querySelectorAll: () => [] }; }
const text = (n) => (n == null ? '' : typeof n === 'string' ? n : n.children.map(text).join(' '));
const walk = (n, f) => { if (!n || typeof n === 'string') return; f(n); n.children.forEach((c) => walk(c, f)); };
const all = (n, f) => { const o = []; walk(n, (x) => { if (f(x)) o.push(x); }); return o; };
function load(lang = 'sk') {
  const noop = () => {}; const win = { AIH_LANG: lang, AIH_I18N: lang === 'sk' ? SK : {}, AIH_TEST: true, addEventListener: noop };
  const document = { addEventListener: noop, querySelector: () => null, hidden: false, createElement: el, createElementNS: (ns, t) => el(t), createTextNode: (s) => String(s) };
  const ctx = vm.createContext({ window: win, document, location: { search: '' }, URLSearchParams, Intl, Date, console, setTimeout, clearTimeout, setInterval, CSS: { escape: (x) => x } });
  vm.runInContext(read('dashboard/agenti.js'), ctx); return win.__aihTest;
}
const NOW = Date.now();
const mkRun = (i, type = 'backend-developer') => ({ agent_id: 'run' + i, agent_type: type, session_id: 'sess' + i, project: 'proj' + i, description: 'task ' + i, status: 'RUNNING', started: new Date(NOW - (30 - i) * 60e3).toISOString(), model: 'sonnet', eta: { quality: 'UNAVAILABLE', reason: 'x' } });
const data = (n) => {
  const runs = Array.from({ length: n }, (_, i) => mkRun(i));
  return { live: { sessions: [], agents: runs, recent: [], groups: A.groupRunning(runs) },
    org: { departments: [{ id: 'eng', name: 'Engineering' }], people: [], builtIn: [], agents: [
      { id: 'backend-developer', name: 'Vývojár', tier: 'standard', roles: ['dev'], department: 'eng', reportsTo: 'architect', stats: { runs: 5 } },
      { id: 'architect', name: 'Architekt', tier: 'senior', roles: ['arch'], department: 'eng', stats: { runs: 5 } },
      { id: 'idle-agent', name: 'Idle', tier: 'light', roles: [], department: 'eng', reportsTo: 'architect', stats: { runs: 2 } }] }, attention: { failed: [] } };
};

test('Live graph model: 3 concurrent runs = 3 instance nodes with own task / project / model / start, same tier and parent; idle agents stay one node', () => {
  const T = load(); const d = data(3); const m = T.gModel(d);
  const inst = m.nodes.filter((n) => n.inst); assert.equal(inst.length, 3);
  assert.equal(m.nodes.filter((n) => n.a && n.a.id === 'backend-developer' && !n.inst).length, 0, 'the plain node is replaced by the instances');
  const J = (x) => JSON.stringify(x);
  assert.equal(J(inst.map((n) => n.task)), J(['task 0', 'task 1', 'task 2'])); assert.equal(J(inst.map((n) => n.project)), J(['proj0', 'proj1', 'proj2']));
  assert.ok(inst.every((n) => n.tier === 'standard' && n.parent === 'architect' && n.state === 'RUNNING' && n.model === 'sonnet' && n.start));
  assert.equal(J(inst.map((n) => n.name)), J(['Vývojár 1/3', 'Vývojár 2/3', 'Vývojár 3/3']));
  assert.equal(new Set(inst.map((n) => n.id)).size, 3);
  assert.equal(m.nodes.filter((n) => n.id === 'idle-agent').length, 1); assert.equal(m.byId.get('idle-agent').state, 'IDLE');
  const one = T.gModel(data(1)); assert.equal(one.nodes.filter((n) => n.a && n.a.id === 'backend-developer').length, 1, 'one run = one node');
  assert.ok(!one.nodes.some((n) => n.inst));
});

test('children of an agent with several instances report to its first instance; a cap of 12 instances plus a "+N more" node', () => {
  const T = load(); const d = data(15); d.org.agents.push({ id: 'helper', name: 'Pomocník', tier: 'light', roles: [], department: 'eng', reportsTo: 'backend-developer', stats: { runs: 1 } });
  const m = T.gModel(d); const inst = m.nodes.filter((n) => n.inst), more = m.nodes.filter((n) => n.more);
  assert.equal(inst.length, 12); assert.equal(more.length, 1); assert.equal(more[0].more, 3); assert.match(more[0].task, /\+3 ďalšie inštancie/);
  assert.equal(m.byId.get('helper').parent, inst[0].id); assert.ok(m.byId.has(m.byId.get('helper').parent));
  assert.equal(T.instGroup('backend-developer', d).total, 15);
});

test('views render: graph + list: one control per instance (tree items with level / position), Teams group header "Vývojár ×3", detail per instance', () => {
  const T = load(); const d = data(3);
  T.st.sub = 'live'; T.st.gView = 'graph'; T.st.gFilter = 'all';
  const g = T.VIEWS.live(d)[0];
  const nodes = all(g, (x) => x.attrs['data-inst'] === '1'); assert.equal(nodes.length, 3);
  assert.ok(nodes.every((x) => /Vývojár \d\/3, Štandardná/.test(x.attrs['aria-label']) || /Vývojár \d\/3/.test(x.attrs['aria-label'])));
  assert.ok(nodes.some((x) => /Projekt: proj1/.test(x.attrs['aria-label']) && /Úloha: task 1/.test(x.attrs['aria-label'])));
  T.st.gView = 'list';
  const tree = all(T.VIEWS.live(d)[0], (x) => x.attrs.role === 'treeitem' && /Vývojár/.test(x.attrs['aria-label'])); assert.equal(tree.length, 3);
  assert.ok(tree.every((x) => x.attrs['aria-level'] === '3' && x.attrs['aria-setsize'] === '4'));
  // detail of ONE instance
  T.st.gView = 'graph'; T.st.orgSel = 'backend-developer#run1';
  const aside = all(T.VIEWS.live(d)[0], (x) => x.tag === 'aside')[0]; assert.ok(aside); const tx = text(aside);
  assert.match(tx, /Vývojár 2\/3/); assert.match(tx, /proj1/); assert.doesNotMatch(tx, /proj0|proj2/);
  // Teams view
  T.st.sub = 'org'; T.st.orgMode = 'teams'; T.st.orgSel = null;
  const teams = T.VIEWS.org(d); const grp = all({ tag: 'x', children: teams.flat(Infinity) }, (x) => x.attrs && x.attrs.role === 'group' && /×3/.test(x.attrs['aria-label']));
  assert.equal(grp.length, 1); assert.equal(all(grp[0], (x) => x.attrs['data-inst'] === '1').length, 3); assert.match(grp[0].className, /ag-tier-standard/);
  assert.match(text(grp[0].children[0]), /Vývojár ×3/);
});

test('i18n: the new keys have Slovak texts; "AI overview" h1; wording "prístupnosti"', () => {
  for (const k of ['Project: ', 'instance ', '+{0} more instances', 'AI overview', 'other answer', 'Answer saved.']) assert.ok(SK[k], k);
  assert.equal(SK['AI overview'], 'Prehľad AI');
  const T = load('sk'); assert.equal(T.TP('+1 more instance', '+{0} more instances', 1), '+1 ďalšia inštancia'); assert.equal(T.TP('+1 more instance', '+{0} more instances', 5), '+5 ďalších inštancií');
  const dir = join(REPO, 'ai-house', 'lib', 'messages');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('factory.sk.json'))) assert.ok(!/kontrol\w* dostupnosti/.test(readFileSync(join(dir, f), 'utf8')), f);
  assert.ok(!/kontrol\w* dostupnosti/.test(read('dashboard/demo-data.mjs')));
  const js = read('dashboard/agenti.js'); assert.match(js, /st\.sub === 'prehlad' \? T\('AI overview'\)/);
});

test('skip link focuses the main content without a route change; the Approvals view offers "Other" with a Slovak label', () => {
  const sh = read('dashboard/shell.js'); assert.match(sh, /\.mc-skip'\)[^\n]*preventDefault\(\); app\.focus\(\)/);
  const js = read('dashboard/agenti.js'); assert.match(js, /OTHER: T\('other answer'\)/); assert.match(js, /decide\(r, 'OTHER'\)/);
});

test('E5: Live agents default = active agents + their parents (+N hidden), depth levels, one button size, 80 % zoom floor, PageHeader, no English leftovers', () => {
  const T = load(); const d = data(2);
  const m = T.gModel(d);
  assert.equal(m.byId.get('idle-agent').act, undefined, 'an idle agent is hidden by default');
  assert.ok(m.byId.get('architect').act && m.byId.get('ceo').act, 'parents of active agents stay visible');
  assert.equal(m.hiddenN, 1);
  assert.equal(m.byId.get('architect').depth, 1); assert.equal(m.nodes.find((n) => n.inst).depth, 2);
  const css = read('dashboard/mc/mc.css'), ag = read('dashboard/agenti.css'), js = read('dashboard/agenti.js');
  assert.match(css, /\.mc-btn\.sm, \.btn\.sm \{ min-height: 32px/); assert.match(css, /\.btn\.ghost/);
  assert.match(css, /min-width: max-content/); assert.match(css, /flex: 0 0 240px/);
  assert.match(js, /const ZMIN = 80/); assert.match(js, /mc-ph-acts/); assert.match(js, /ag-grid4/); assert.match(js, /ag-linkbar/);
  assert.ok(!/ag-big/.test(js.slice(js.indexOf('VIEWS.prehlad = ')), 'the duplicate banner is gone'));
  assert.match(ag, /\.ag-root \{ --violet: var\(--mc-accent\)/);
});
