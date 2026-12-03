// Mission Control v2 graph model (WP-B): org columns, collapsed / expanded departments, filters, run nodes (#1/#2, "more"), recorded delegation counts,
// isNew, deterministic fallback layout, topology key stability, ELK options from the plan. Pure vm checks (no DOM): the renderer is checked in a browser by the QA harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';

const win = {}; vm.runInNewContext(readFileSync(join(REPO, 'dashboard', 'mc', 'graph-model.js'), 'utf8'), { window: win });
const M = win.AIH_GRAPH_MODEL; const plain = (x) => JSON.parse(JSON.stringify(x));

const NOW = Date.parse('2026-12-02T12:00:00Z'), min = (m) => new Date(NOW - m * 60000).toISOString();
const A = (id, department, reportsTo, tier, model, runs = 1, projects = {}) => ({ id, name: id, department, reportsTo, tier, model, stats: { runs, projects } });
function data() {
  const agents = [A('cto-advisor', 'board', 'ceo', 'top', 'opus', 2), A('solution-architect', 'management', 'ceo', 'senior', 'opus', 5, { 'x/alpha': 3 }), A('code-reviewer', 'management', 'ceo', 'senior', 'opus', 4, { 'x/alpha': 4 }),
    A('qa-tester', 'quality', 'code-reviewer', 'standard', 'sonnet', 6, { 'x/alpha': 6 }), A('security-reviewer', 'security', 'code-reviewer', 'senior', 'opus', 2, { 'x/beta': 2 }),
    A('backend-developer', 'engineering', 'solution-architect', 'standard', 'sonnet', 9, { 'x/alpha': 5, 'x/beta': 4 }), A('android-developer', 'engineering', 'solution-architect', 'standard', 'sonnet', 0),
    A('m365-developer', 'engineering', 'solution-architect', 'standard', 'sonnet', 3, { 'x/beta': 3 }), A('windows-developer', 'engineering', 'solution-architect', 'standard', 'sonnet', 0), A('ios-developer', 'engineering', 'solution-architect', 'standard', 'sonnet', 0),
    A('git-manager', 'operations', 'ceo', 'standard', 'sonnet', 7, { 'x/beta': 7 }), A('tech-writer', 'knowledge', 'ceo', 'light', 'haiku', 0)];
  const R = (id, type, status, m, project, model, task) => ({ agent_id: id, agent_type: type, status, started: min(m), project, model, task_id: task, description: 'd ' + task });
  return {
    org: { people: [{ id: 'owner', name: 'Owner' }, { id: 'ceo', name: 'CEO' }], departments: [['board', 1], ['management', 2], ['quality', 3], ['security', 3], ['engineering', 3], ['operations', 3], ['knowledge', 3]].map(([id, level]) => ({ id, name: id, level })), agents },
    live: { sessions: [{ status: 'RUNNING', model: 'claude-opus-4-8' }], recent: [], agents: [
      R('r1', 'backend-developer', 'RUNNING', 12, 'x/alpha', 'claude-sonnet-5-5', 't1'), R('r2', 'backend-developer', 'RUNNING', 8, 'x/beta', 'claude-opus-4-8', 't2'),
      R('r3', 'code-reviewer', 'BLOCKED', 4, 'x/alpha', 'claude-opus-4-8', 't3'), R('r4', 'qa-tester', 'RUNNING', 3, 'x/alpha', 'claude-sonnet-5-5', 't4')] },
    tasks: [{ task_id: 't1', parent_agent: 'ceo', agent: 'backend-developer', project: 'x/alpha', status: 'IN_PROGRESS', created: min(12) }, { task_id: 't2', parent_agent: 'ceo', agent: 'backend-developer', project: 'x/beta', status: 'IN_PROGRESS', created: min(8) },
      { task_id: 't3', parent_agent: 'backend-developer', agent: 'code-reviewer', project: 'x/alpha', status: 'IN_PROGRESS', created: min(4) }, { task_id: 't4', parent_agent: 'backend-developer', agent: 'qa-tester', project: 'x/alpha', status: 'IN_PROGRESS', created: min(3) },
      { task_id: 't0', parent_agent: 'ceo', agent: 'backend-developer', project: 'x/alpha', status: 'DONE', created: min(300) }],
    attention: { failed: [{ task_id: 'tf', agent: 'security-reviewer', project: 'x/beta', created: min(40), finished: min(30) }] },
  };
}
const ids = (s) => s.nodes.map((n) => n.id);

test('org model: five columns in plan order, owner + CEO + advisor in column 0, divisions derived from agent ids, teams from projects', () => {
  const s = M.orgModel(data(), { now: NOW });
  assert.deepEqual(plain(s.columns).map((c) => c.id), ['ceo', 'management', 'shared', 'divisions', 'teams']);
  const col = (id) => plain(s.nodes.filter((n) => n.columnId === id).map((n) => n.id));
  assert.deepEqual(col('ceo'), ['owner', 'ceo', 'adv:cto-advisor']);
  assert.deepEqual(col('management'), ['dept:management']);
  assert.deepEqual(col('shared'), ['dept:quality', 'dept:security', 'dept:operations', 'dept:knowledge']);
  assert.deepEqual(col('divisions'), ['div:web', 'div:android', 'div:m365', 'div:windows', 'div:ios']);
  assert.deepEqual(col('teams'), ['team:x/alpha', 'team:x/beta']);
  assert.equal(s.nodes.find((n) => n.id === 'div:ios').label, 'iOS and macOS');
  assert.equal(s.nodes.find((n) => n.id === 'adv:cto-advisor').kind, 'advisor');
  assert.equal(s.stats.total, 12); assert.equal(s.stats.shown, 12); assert.equal(s.stats.hidden, 0);
  for (const n of s.nodes) assert.equal(n.column, s.columns.findIndex((c) => c.id === n.columnId));
});

test('org model: static hierarchy edges are structure, the advisor edge is an overlay outside the ELK graph, the reporting line decides the parent bucket', () => {
  const s = M.orgModel(data(), {});
  assert.ok(s.edges.every((e) => e.kind === 'structure'));
  const has = (f, t) => s.edges.some((e) => e.from === f && e.to === t);
  assert.ok(has('owner', 'ceo') && has('ceo', 'dept:management'));
  assert.ok(has('dept:management', 'div:web'), 'developers report to the architect -> management -> division');
  assert.ok(has('dept:management', 'dept:quality') && has('ceo', 'dept:operations'), 'qa reports to code-reviewer (management), git-manager to the CEO');
  assert.deepEqual(plain(s.overlays).map((e) => [e.kind, e.from, e.to]), [['advisor', 'ceo', 'adv:cto-advisor']]);
  const inp = M.layoutInput(s); assert.ok(!inp.nodes.some((n) => n.id === 'owner' || n.id === 'adv:cto-advisor'), 'owner and advisor are placed by finishLayout, not by ELK');
  for (const e of s.edges) assert.ok(s.nodes.some((n) => n.id === e.from) && s.nodes.some((n) => n.id === e.to), 'no dangling edge');
});

test('org model: collapsed department = one node with count + state; expanded = card + one focusable row per agent (rows are not laid out by ELK)', () => {
  const c = M.orgModel(data(), {}), q = c.nodes.find((n) => n.id === 'dept:quality');
  assert.equal(q.count, 1); assert.equal(q.expanded, false); assert.ok(!c.nodes.some((n) => n.parent));
  const e = M.orgModel(data(), { expanded: new Set(['dept:management']) }), card = e.nodes.find((n) => n.id === 'dept:management'), rows = e.nodes.filter((n) => n.parent === 'dept:management');
  assert.equal(card.expanded, true); assert.equal(card.box, true); assert.deepEqual(plain(rows.map((r) => r.id)), ['code-reviewer', 'solution-architect']);
  assert.ok(card.h > 62 + rows.length * 50 - 1, 'the card is tall enough for its rows');
  assert.ok(!M.layoutInput(e).nodes.some((n) => n.id === 'code-reviewer'));
  const L = M.fallbackLayout(e); assert.ok(L.pos['code-reviewer'].y > L.pos['dept:management'].y && L.pos['code-reviewer'].x > L.pos['dept:management'].x, 'rows sit inside the card');
  const sel = M.orgModel(data(), { selected: 'div:web' }); assert.ok(sel.overlays.some((o) => o.kind === 'team' && o.to === 'team:x/alpha'), 'selection draws overlay edges to the teams it serves');
  assert.equal(M.topologyKey(sel), M.topologyKey(c), 'selection does not change the layout key (overlays are not part of it)');
});

test('org model: states from live runs / failures; filters remove nodes (not hide), stats shown/total follow', () => {
  const s = M.orgModel(data(), {}), st = (id) => s.nodes.find((n) => n.id === id).state;
  assert.equal(st('dept:security'), 'FAILED'); assert.equal(st('div:web'), 'RUNNING'); assert.equal(st('dept:knowledge'), 'IDLE'); assert.equal(s.nodes.find((n) => n.id === 'dept:security').badge.glyph, 'bang');
  const run = M.orgModel(data(), { filters: { state: 'RUNNING' } });
  assert.deepEqual(plain(run.nodes.filter((n) => n.kind === 'dept' || n.kind === 'division').map((n) => n.id)).sort(), ['dept:quality', 'div:web']);
  assert.equal(run.stats.total, 12); assert.ok(run.stats.shown < 12); assert.equal(run.stats.shown, run.stats.byState.RUNNING);
  const proj = M.orgModel(data(), { filters: { project: 'x/beta' } }); assert.ok(proj.nodes.every((n) => n.kind !== 'team' || n.project === 'x/beta'));
  const mod = M.orgModel(data(), { filters: { model: 'opus' } }); assert.ok(mod.stats.shown > 0 && mod.stats.shown < 12);
  const tier = M.orgModel(data(), { filters: { tier: 'light' } }); assert.deepEqual(plain(tier.nodes.filter((n) => n.kind === 'dept').map((n) => n.id)), ['dept:knowledge']);
  const none = M.orgModel(data(), { filters: { state: 'WAITING' } }); assert.equal(none.stats.shown, 0); assert.ok(none.nodes.every((n) => ['owner', 'ceo'].includes(n.id) || n.kind === 'team'));
});

test('live model: every concurrent run is its own node (#1/#2), parents from tasks, columns by depth, failed + blocked stay as nodes, projects last', () => {
  const s = M.liveModel(data(), { now: NOW });
  assert.deepEqual(plain(s.columns).map((c) => c.id), ['ceo', 'd1', 'd2', 'proj']);
  const run = (id) => s.nodes.find((n) => n.id === id);
  assert.equal(run('run:r1').label, 'backend-developer #1'); assert.equal(run('run:r2').label, 'backend-developer #2'); assert.equal(run('run:r1').column, 1); assert.equal(run('run:r3').column, 2);
  assert.equal(run('run:r3').state, 'BLOCKED'); assert.equal(run('run:r3').badge.glyph, 'wait'); assert.equal(run('fail:tf').state, 'FAILED'); assert.equal(run('fail:tf').badge.text, '!');
  assert.equal(run('run:r4').parentRun, 'run:r1', 'delegated by the first backend-developer run');
  assert.equal(run('run:r1').model.mismatch, false); assert.equal(run('run:r2').model.mismatch, true, 'configured sonnet but the recorded model is opus');
  assert.deepEqual(plain(s.nodes.filter((n) => n.kind === 'team').map((n) => n.id)), ['team:x/alpha', 'team:x/beta']);
  assert.equal(s.stats.total, 5); assert.equal(s.stats.byState.FAILED, 1); assert.equal(s.stats.byState.BLOCKED, 1);
  assert.ok(run('run:r2').a11yLabel.includes('delegated by') && run('run:r2').a11yLabel.includes('model mismatch'));
});

test('live model: delegation pair counts come from tasks[] (3 backend runs by the CEO) and the pill count sits on the first run of the type', () => {
  const s = M.liveModel(data(), { now: NOW }), e = (id) => s.edges.find((x) => x.id === id);
  assert.equal(e('e:ceo>run:r1').count, 3); assert.equal(e('e:ceo>run:r2').count, 0); assert.equal(e('e:run:r1>run:r4').count, 1);
  assert.ok(s.edges.filter((x) => x.kind === 'structure').every((x) => x.to.startsWith('team:') || x.to === 'ceo'));
  const d = data(); d.live.delegations = [{ from: 'ceo', to: 'backend-developer', count: 11, today: 4, lastTs: NOW - 1000 }, { from: 'backend-developer', to: 'qa-tester', count: 2, today: 1, lastTs: NOW - 90000 }];
  const w = M.liveModel(d, { now: NOW }); assert.equal(w.edges.find((x) => x.id === 'e:ceo>run:r1').count, 11); assert.equal(w.edges.find((x) => x.id === 'e:ceo>run:r1').today, 4);
});
test('live model: isNew marks exactly the newest delegation edge, only when a previous max timestamp is given and it is older', () => {
  const d = data(); d.live.delegations = [{ from: 'ceo', to: 'backend-developer', count: 3, today: 3, lastTs: NOW - 5000 }, { from: 'backend-developer', to: 'qa-tester', count: 1, today: 1, lastTs: NOW - 90000 }, { from: 'ceo', to: 'code-reviewer', count: 1, today: 1, lastTs: NOW - 7000 }];
  const none = M.liveModel(d, { now: NOW }); assert.equal(none.edges.filter((x) => x.isNew).length, 0, 'first poll: nothing is new');
  const s = M.liveModel(d, { now: NOW, prevMaxDelegationTs: NOW - 60000 }); assert.deepEqual(plain(s.edges.filter((x) => x.isNew).map((x) => x.id)), ['e:ceo>run:r1']);
  assert.equal(s.stats.maxDelegationTs, NOW - 5000);
  assert.equal(M.liveModel(d, { now: NOW, prevMaxDelegationTs: NOW - 5000 }).edges.filter((x) => x.isNew).length, 0, 'same maximum = not new');
});

test('live model: more than 12 runs of one agent type -> 12 nodes + one "+N" node; filters by state / project / model', () => {
  const d = data(); for (let i = 0; i < 14; i++) d.live.agents.push({ agent_id: 'p' + i, agent_type: 'git-manager', status: 'RUNNING', started: min(20 - i), project: 'x/beta', model: 'claude-sonnet-5-5', task_id: 'tp' + i });
  const s = M.liveModel(d, { now: NOW }), gm = s.nodes.filter((n) => n.agentType === 'git-manager' && n.kind === 'run');
  assert.equal(gm.length, M.MAX_RUNS_PER_TYPE); assert.equal(gm[0].label, 'git-manager #3', 'oldest 2 overflow; numbering counts all runs'); const more = s.nodes.find((n) => n.kind === 'more'); assert.equal(more.label, '+2'); assert.equal(s.stats.total, 5 + 14);
  const f = M.liveModel(data(), { now: NOW, filters: { state: ['FAILED', 'BLOCKED'] } }); assert.deepEqual(plain(f.nodes.filter((n) => n.kind === 'run').map((n) => n.id)).sort(), ['fail:tf', 'run:r3']); assert.equal(f.stats.shown, 2); assert.equal(f.stats.total, 5);
  const p = M.liveModel(data(), { now: NOW, filters: { project: 'x/beta' } }); assert.ok(p.nodes.filter((n) => n.kind === 'run').every((n) => n.project === 'x/beta'));
  const m = M.liveModel(data(), { now: NOW, filters: { model: 'opus' } }); assert.deepEqual(plain(m.nodes.filter((n) => n.kind === 'run').map((n) => n.id)).sort(), ['run:r2', 'run:r3']);
});

test('fallbackLayout: deterministic, column per spec column, no overlaps inside a column, advisor under the CEO, owner above; finishLayout ignores ELK x', () => {
  for (const s of [M.orgModel(data(), { expanded: new Set(['dept:management']) }), M.liveModel(data(), { now: NOW })]) {
    const a = M.fallbackLayout(s), b = M.fallbackLayout(M.orgModel(data(), { expanded: new Set(['dept:management']) }));
    if (s.kind === 'org') assert.deepEqual(plain(a), plain(b), 'same input = same layout');
    const free = s.nodes.filter((n) => !n.parent && n.kind !== 'advisor' && n.kind !== 'owner');
    for (const n of free) assert.ok(a.pos[n.id], 'every node has a position: ' + n.id);
    for (let c = 0; c < s.columns.length; c++) { const col = free.filter((n) => n.column === c).map((n) => a.pos[n.id]).sort((x, y) => x.y - y.y); for (let i = 1; i < col.length; i++) assert.ok(col[i].y >= col[i - 1].y + col[i - 1].h, 'no overlap in column ' + c); const xs = new Set(col.map((p) => p.x + p.w / 2)); assert.equal(xs.size, 1, 'a column is a straight line'); }
    const ceo = a.pos.ceo, adv = a.pos['adv:cto-advisor'], own = a.pos.owner; assert.ok(adv.y >= ceo.y + ceo.h && own.y + own.h <= ceo.y, 'owner above, advisor under'); assert.equal(adv.x + adv.w / 2, ceo.x + ceo.w / 2);
    assert.equal(a.columns.length, s.columns.length); for (let i = 1; i < a.columns.length; i++) assert.ok(a.columns[i].x > a.columns[i - 1].x);
    for (const id in a.pos) { const p = a.pos[id], bd = a.bounds; assert.ok(p.x >= bd.x && p.y >= bd.y && p.x + p.w <= bd.x + bd.w && p.y + p.h <= bd.y + bd.h, 'inside bounds: ' + id); }
  }
  const s = M.liveModel(data(), { now: NOW }); const raw = {}; for (const n of M.layoutInput(s).nodes) raw[n.id] = { x: 9999, y: 0 }; assert.equal(M.finishLayout(s, raw).pos['run:r1'].x, M.fallbackLayout(s).pos['run:r1'].x);
});

test('topology key: a poll that only changes state / counts / sub lines keeps the key (no re-layout, nothing jumps); a new run changes it', () => {
  const d = data(), k0 = M.topologyKey(M.liveModel(d, { now: NOW })); d.live.agents[0].status = 'BLOCKED'; d.live.delegations = [{ from: 'ceo', to: 'backend-developer', count: 99, today: 1, lastTs: NOW }];
  assert.equal(M.topologyKey(M.liveModel(d, { now: NOW + 600000 })), k0);
  d.live.agents.push({ agent_id: 'r9', agent_type: 'qa-tester', status: 'RUNNING', started: min(1), project: 'x/alpha', model: 'claude-sonnet-5-5', task_id: 't4' }); assert.notEqual(M.topologyKey(M.liveModel(d, { now: NOW })), k0);
  const o0 = data(); const ko = M.topologyKey(M.orgModel(o0, {})); o0.live.agents[0].status = 'WAITING'; assert.equal(M.topologyKey(M.orgModel(o0, {})), ko);
});

test('ELK options follow the plan (section 3) and search matches words in node text', () => {
  const o = M.ELK_OPTIONS.org, l = M.ELK_OPTIONS.live;
  assert.equal(o['elk.algorithm'], 'layered'); assert.equal(o['elk.direction'], 'RIGHT'); assert.equal(o['elk.partitioning.activate'], 'true'); assert.equal(o['elk.edgeRouting'], 'ORTHOGONAL');
  assert.equal(o['elk.layered.spacing.nodeNodeBetweenLayers'], '96'); assert.equal(o['elk.spacing.nodeNode'], '20'); assert.equal(o['elk.layered.nodePlacement.strategy'], 'BRANDES_KOEPF'); assert.equal(o['elk.layered.considerModelOrder.strategy'], 'NODES_AND_EDGES');
  assert.equal(l['elk.edgeRouting'], 'SPLINES'); assert.equal(l['elk.layered.spacing.nodeNodeBetweenLayers'], '120'); assert.equal(l['elk.spacing.nodeNode'], '28'); assert.equal(l['elk.layered.considerModelOrder.strategy'], 'NODES_AND_EDGES');
  const s = M.liveModel(data(), { now: NOW }), n = s.nodes.find((x) => x.id === 'run:r1'); assert.ok(M.matches(n, 'backend alpha') && M.matches(n, '') && !M.matches(n, 'nonsense'));
});

test('60-node live model builds and lays out with the fallback in well under 300 ms (ELK itself is timed in the browser harness / AIH_GRAPH.selfTest)', () => {
  const d = data(); for (let i = 0; i < 55; i++) d.live.agents.push({ agent_id: 'q' + i, agent_type: ['qa-tester', 'git-manager', 'tech-writer', 'm365-developer'][i % 4], status: 'RUNNING', started: min(i + 1), project: 'x/p' + (i % 6), model: 'claude-sonnet-5-5', task_id: 'tq' + i });
  const t0 = process.hrtime.bigint(), s = M.liveModel(d, { now: NOW }), L = M.fallbackLayout(s), ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(s.nodes.length >= 60, 'nodes: ' + s.nodes.length); assert.ok(Object.keys(L.pos).length === s.nodes.length); assert.ok(ms < 300, 'ms ' + ms);
});

test('node width and topology key never depend on the sub line (9/10, 99/100, 999/1000 min, Slovak dictionary)', () => {
  const SK = JSON.parse(readFileSync(join(REPO, 'dashboard', 'i18n', 'sk.json'), 'utf8')), T = (k) => (k in SK ? SK[k] : k);
  const keyAt = (m, status) => { const d = data(); d.live.agents[0].started = new Date(NOW - m * 60000).toISOString(); d.live.agents[0].status = status; const s = M.liveModel(d, { now: NOW, t: T }); return [M.topologyKey(s), s.nodes.find((n) => n.id === 'run:r1').sub, s.nodes.find((n) => n.id === 'run:r1').w]; };
  for (const st of ['RUNNING', 'BLOCKED', 'WAITING', 'STALE']) for (const [a, b] of [[9, 10], [99, 100], [999, 1000]]) { const x = keyAt(a, st), y = keyAt(b, st); assert.notEqual(x[1], y[1]); assert.equal(x[0], y[0], st + ' ' + a + '/' + b); assert.equal(x[2], y[2]); }
});

test('run cap keeps FAILED / BLOCKED first, then the newest; "+N" node respects filters, shows the worst hidden state and is absent when nothing overflows', () => {
  const d = data(); d.live.agents = []; for (let i = 0; i < 15; i++) d.live.agents.push({ agent_id: 'g' + i, agent_type: 'git-manager', status: i === 0 ? 'BLOCKED' : 'RUNNING', started: min(100 - i), project: i % 2 ? 'x/beta' : 'x/alpha', model: 'claude-sonnet-5-5', task_id: 'tg' + i });
  const s = M.liveModel(d, { now: NOW }), ids = s.nodes.filter((n) => n.kind === 'run' && n.agentType === 'git-manager').map((n) => n.runId);
  assert.equal(ids.length, 12); assert.ok(ids.includes('g0'), 'the oldest run is kept because it is BLOCKED'); assert.ok(!ids.includes('g3') || ids.includes('g14'), 'newest preferred');
  assert.equal(s.nodes.find((n) => n.kind === 'more').label, '+3');
  const f = M.liveModel(d, { now: NOW, filters: { project: 'x/alpha' } }); assert.ok(!f.nodes.some((n) => n.kind === 'more'), '8 matching runs -> no overflow node');
  const w = M.liveModel(d, { now: NOW, filters: { state: 'RUNNING' } }); assert.equal(w.nodes.find((n) => n.kind === 'more').state, 'RUNNING');
  assert.ok(!M.liveModel(data(), { now: NOW }).nodes.some((n) => n.kind === 'more'));
});
