// Mission Control v2 graph (WP-B2 fix round): fit / label rules. The layout wraps tall columns into sub-columns for the available canvas (finishLayout view option),
// every node keeps a name label (no zoom-based label drop), type never falls below its base size on screen, team edges are drawn, min zoom lets the whole graph fit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';

const win = {}; vm.runInNewContext(readFileSync(join(REPO, 'dashboard', 'mc', 'graph-model.js'), 'utf8'), { window: win });
const M = win.AIH_GRAPH_MODEL; const read = (f) => readFileSync(join(REPO, f), 'utf8');

function bigOrg() {
  const depts = ['board', 'management', 'quality', 'security', 'engineering', 'operations', 'knowledge', 'docs', 'ux'].map((id, i) => [id, i < 2 ? i + 1 : 3]);
  const agents = []; for (let i = 0; i < 9; i++) agents.push({ id: 'ag' + i, name: 'ag' + i, department: depts[i][0], reportsTo: 'ceo', tier: 'standard', model: 'sonnet', stats: { runs: 1, projects: { ['x/p' + (i % 5)]: 1 } } });
  return { org: { people: [{ id: 'owner', name: 'Owner' }, { id: 'ceo', name: 'CEO' }], departments: depts.map(([id, level]) => ({ id, name: id, level })), agents }, live: { sessions: [], recent: [], agents: [] }, tasks: [], attention: { failed: [] } };
}
const bigLive = () => { const d = bigOrg(); d.live.agents = d.org.agents.slice(0, 8).map((a, i) => ({ agent_id: 'r' + i, agent_type: a.id, status: 'RUNNING', started: new Date(Date.now() - i * 60000).toISOString(), project: 'x/p' + (i % 3), model: 'claude-sonnet-5-5', task_id: 't' + i })); return d; };

test('finishLayout without a view: one stack per column (deterministic, as before); with a view: tall columns wrap into sub-columns that fit the canvas', () => {
  const s = M.orgModel(bigOrg(), {}), a = M.fallbackLayout(s);
  assert.equal(a.rows, Math.max(...s.columns.map((c) => s.nodes.filter((n) => n.columnId === c.id && n.kind !== 'owner' && n.kind !== 'advisor').length)), 'no view -> no wrapping');
  const v = { w: 1100, h: 360 }, b = M.finishLayout(s, a.raw, { view: v });
  assert.ok(b.rows < a.rows, 'wrapped'); assert.ok(b.vcols.length > s.columns.length, 'sub-columns exist');
  const k = (L) => Math.min(1.25, v.w / L.bounds.w, v.h / L.bounds.h); assert.ok(k(b) > k(a), 'fit scale improves: ' + k(b) + ' vs ' + k(a));
  for (const id in b.pos) { const p = b.pos[id]; assert.ok(Number.isInteger(p.vc) && b.vcols[p.vc], 'node has a visual column: ' + id); }
  const ids = Object.keys(b.pos); for (const x of ids) for (const y of ids) if (x < y && !(s.nodes.find((n) => n.id === x).parent) && !(s.nodes.find((n) => n.id === y).parent)) {
    const p = b.pos[x], q = b.pos[y]; assert.ok(p.x >= q.x + q.w || q.x >= p.x + p.w || p.y >= q.y + q.h || q.y >= p.y + p.h, 'no overlap ' + x + ' / ' + y);
  }
});

test('finishLayout with a view stays inside its bounds, is deterministic and keeps the layout signature stable for the same canvas', () => {
  const s = M.liveModel(bigLive(), {}), a = M.fallbackLayout(s), v = { w: 800, h: 520 };
  const b = M.finishLayout(s, a.raw, { view: v }), c = M.finishLayout(s, a.raw, { view: v });
  assert.equal(b.sig, c.sig); assert.deepEqual(JSON.parse(JSON.stringify(b.pos)), JSON.parse(JSON.stringify(c.pos)));
  assert.ok(b.vcols.length <= s.columns.length + 2, 'live wraps into at most 2 sub-columns per column');
  for (const id in b.pos) { const p = b.pos[id], bd = b.bounds; assert.ok(p.x >= bd.x && p.y >= bd.y && p.x + p.w <= bd.x + bd.w && p.y + p.h <= bd.y + bd.h, 'inside bounds: ' + id); }
});

test('renderer: names are never dropped by zoom level, type is scaled to stay readable, team edges are drawn, the whole graph can fit', () => {
  const js = read('dashboard/mc/graph.js'), css = read('dashboard/mc/graph.css');
  assert.ok(!/mc-glod/.test(js + css), 'no zoom-level label drop (LOD1/LOD2 removed)');
  assert.match(css, /\.mc-nolabel \.mc-nlabel\{display:none\}/); assert.match(css, /\.mc-nlabel\{[^}]*font-size:calc\(13px\*var\(--gls,1\)\)/); assert.match(css, /\.mc-colh\{[^}]*font-size:calc\(12px\*var\(--gls,1\)\)/);
  assert.match(js, /K_MIN = 0\.25/); assert.ok(!/layoutOnly\) one|!e\.layoutOnly/.test(js), 'layout-only (team) edges are drawn');
  assert.match(js, /createElementNS|sv\('title'/); assert.match(js, /sv\('title', \{\}, \[document\.createTextNode\(n\.a11yLabel/, 'tooltip for every node');
});

test('renderer: count pills avoid names / hexes / other pills, badges scale with --gls, long second lines end with an ellipsis', () => {
  const js = read('dashboard/mc/graph.js');
  assert.match(js, /const clash = \(r\) =>/); assert.match(js, /placed\.push\(pillBox/); assert.match(js, /mc-badge ' \+ b\.tone, transform: S\.gls > 1/);
  assert.match(js, /subText\(n, S\.gls\)/); assert.match(js, /function addPlates/); assert.match(js, /while \(L > 6 && clash\(L\)\)/, 'names are shortened, never dropped'); assert.match(js, /headerHit\(v\)/);
});

test('wave 3 graph fixes: labels have a canvas-coloured patch, selection ring, svg is no Tab stop, structure edges keep full opacity, resize refits, isNew follows toRun, no layoutOnly', () => {
  const js = read('dashboard/mc/graph.js'), css = read('dashboard/mc/graph.css'), model = read('dashboard/mc/graph-model.js');
  assert.match(js, /class: 'mc-lbg '/); assert.match(css, /\.mc-lbg\{fill:var\(--gc-canvas\)/); assert.match(css, /\.mc-node\.is-sel \.mc-selring\{display:block\}/);
  assert.match(js, /class: 'mc-gsvg'[^)]*tabindex: '-1', role: 'presentation'/); assert.ok(!/k-structure \.mc-epath\{[^}]*opacity/.test(css), 'structure edge keeps the full token contrast');
  assert.match(js, /mini\.hidden = S\.w > 0 && S\.w < 560/); assert.match(js, /ensureVisible\(S\.sel\)/); assert.ok(!/layoutOnly/.test(js + model));
  assert.match(js, /S\.tiny/);
  // isNew goes to the edge of the run named by delegation.toRun
  const d = bigLive(); d.live.delegations = [{ from: 'ceo', to: 'ag0', count: 3, today: 1, lastTs: Date.now(), toRun: 'r1' }]; d.live.agents[1].agent_type = 'ag0';
  const s = M.liveModel(d, { prevMaxDelegationTs: 0 }), e = s.edges.find((x) => x.isNew); assert.ok(e, 'one new edge'); assert.equal(e.to, 'run:r1');
});

test('live node sub texts use the host format: "zastaraný · 4 h 58 min", "zlyhal · 26 min", minutes below 60', () => {
  const d = bigLive(); d.live.agents[0].status = 'RUNNING'; d.live.agents[0].started = new Date(Date.now() - 298 * 60000).toISOString(); d.live.agents[1].stale = true; d.live.agents[1].started = new Date(Date.now() - 298 * 60000).toISOString();
  d.attention.failed = [{ task_id: 'tf', agent: 'ag3', project: 'x/p0', created: new Date(Date.now() - 27 * 60000).toISOString(), finished: new Date(Date.now() - 26 * 60000).toISOString() }];
  const T = (k) => ({ 'stale · {0}': 'zastaraný · {0}', failed: 'zlyhal', '{0} min': '{0} min' }[k] || k), s = M.liveModel(d, { t: T });
  const sub = (id) => s.nodes.find((n) => n.id === id).sub;
  assert.equal(sub('run:r1'), 'zastaraný · 4 h 58 min'); assert.equal(sub('run:r0'), '4 h 58 min'); assert.equal(sub('fail:tf'), 'zlyhal · 26 min');
});
