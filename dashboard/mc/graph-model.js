// Mission Control graph model (WP-B): pure functions, no DOM, no imports - testable through `vm` like nav-model.js.
// Turns the /api/agents answer into a GraphSpec the renderer (graph.js) draws; also the deterministic fallback layout.
//
//   AIH_GRAPH_MODEL.orgModel(data, { expanded:Set<bucketId>, filters, selected, t })        -> GraphSpec  (Organisation screen)
//   AIH_GRAPH_MODEL.liveModel(data, { filters, selected, prevMaxDelegationTs, now, t })     -> GraphSpec  (Live agents screen)
//   AIH_GRAPH_MODEL.fallbackLayout(spec)  -> Layout      deterministic column layout (no ELK) - also used when ELK is missing / fails
//   AIH_GRAPH_MODEL.layoutInput(spec)     -> { nodes, edges }   what is fed to ELK (no advisor, no in-card rows, no overlays)
//   AIH_GRAPH_MODEL.finishLayout(spec, raw, {view:{w,h}}?) -> Layout  raw = { id: {y} } from ELK or fallback; snaps columns, places advisor + in-card rows; view = wrap tall columns / fill width
//   AIH_GRAPH_MODEL.ELK_OPTIONS.org | .live              layout options (plan section 3)
//   AIH_GRAPH_MODEL.topologyKey(spec)     -> string      same key = same layout (poll that only changes state / numbers never re-layouts)
//   AIH_GRAPH_MODEL.matches(node, q)      -> boolean     search highlight (text in node.search)
//
// GraphSpec = { kind:'org'|'live', columns:[{id,label}], nodes:[Node], edges:[Edge], overlays:[Edge], selected,
//               stats:{ shown, total, hidden, byState, maxDelegationTs } }
// Node = { id, kind:'owner'|'ceo'|'advisor'|'dept'|'division'|'team'|'agent'|'run'|'more', label, sub, subTone:''|'a'|'r', column, columnId,
//          state:'RUNNING'|'WAITING'|'BLOCKED'|'FAILED'|'STALE'|'IDLE'|'NEVER'|'' (team / owner / advisor), tier, project, count, members:[id],
//          model:{ configured, used:[family], mismatch }, agentType, runId, startedAt, a11yLabel, search, badge:{tone,glyph,text}|null,
//          parent (in-card row), expanded (dept card), w, h, cy (glyph centre from the top), r (glyph half width), box (anchors on the box), glyph, order }
// Edge = { id, from, to, kind:'structure'|'recorded'|'advisor'|'team', count, today, lastTs, isNew }
// Filters: { state:'all'|STATE|[STATE], project, model:'all'|family, tier:'all'|tier }  (text search = highlight only, see matches()).
// Nodes that do not pass a filter are NOT in the spec (a `hidden` attribute would be reset by the shell search - agenti.js E5 r2 #2).
(function () {
  'use strict';
  const STATES = ['FAILED', 'BLOCKED', 'WAITING', 'RUNNING', 'STALE', 'IDLE', 'NEVER']; // urgency order
  const ACTIVE = ['RUNNING', 'WAITING', 'QUEUED', 'REVIEWING', 'APPROVAL_REQUIRED', 'BLOCKED', 'STALE'];
  const WAITING_ST = ['WAITING', 'QUEUED', 'REVIEWING', 'APPROVAL_REQUIRED'];
  const MAX_RUNS_PER_TYPE = 12, MAX_TEAMS = 8;
  const DIVISIONS = [['web', 'Web'], ['android', 'Android'], ['m365', 'Microsoft 365'], ['windows', 'Windows'], ['ios', null]];
  const ELK_OPTIONS = {
    org: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.partitioning.activate': 'true', 'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '96', 'elk.spacing.nodeNode': '20', 'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES', 'elk.padding': '[top=24,left=24,bottom=24,right=24]' },
    live: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.partitioning.activate': 'true', 'elk.edgeRouting': 'SPLINES',
      'elk.layered.spacing.nodeNodeBetweenLayers': '120', 'elk.spacing.nodeNode': '28', 'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.padding': '[top=24,left=24,bottom=24,right=24]' },
  };
  const GAP = { org: 76, live: 120 };

  const identity = (s) => s;
  const fmt = (s, ...a) => String(s).replace(/\{(\d)\}/g, (_, i) => (a[Number(i)] === undefined ? '' : a[Number(i)]));
  const family = (m) => { const s = String(m || '').toLowerCase(); return s.includes('opus') ? 'opus' : s.includes('sonnet') ? 'sonnet' : s.includes('haiku') ? 'haiku' : s.includes('fable') ? 'fable' : ''; };
  const urgency = (s) => { const i = STATES.indexOf(s); return i < 0 ? 99 : i; };
  const worst = (list) => list.reduce((a, s) => (urgency(s) < urgency(a) ? s : a), 'NEVER');
  const projName = (p) => String(p || '').split('/').filter(Boolean).pop() || String(p || '');
  const minutes = (iso, now) => { const t = Date.parse(iso); return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 60000)) : null; };
  const textW = (s, px) => Math.round(String(s).length * px * 0.58);

  function filters(f) {
    f = f || {};
    const st = f.state === undefined || f.state === 'all' || f.state === '' ? null : new Set([].concat(f.state));
    const pick = (v) => (v === undefined || v === null || v === '' || v === 'all' ? null : String(v));
    return { st, project: pick(f.project), model: pick(f.model), tier: pick(f.tier), any: !!(st || pick(f.project) || pick(f.model) || pick(f.tier)) };
  }
  function pass(F, n) { // n: { state, project(s), model family, tier }
    if (F.st && !F.st.has(n.state)) return false;
    if (F.project && !(n.projects || [n.project]).includes(F.project)) return false;
    if (F.model && n.used !== F.model) return false;
    if (F.tier && n.tier !== F.tier) return false;
    return true;
  }
  const stateNames = (T) => ({ RUNNING: T('running'), WAITING: T('waiting'), BLOCKED: T('blocked'), FAILED: T('failed'), STALE: T('stale'), IDLE: T('idle'), NEVER: T('never run') });
  const divisionOf = (a) => {
    const d = String(a.division || '').toLowerCase(); if (DIVISIONS.some((x) => x[0] === d)) return d;
    const id = String(a.id || '');
    if (/^android/.test(id)) return 'android'; if (/^windows/.test(id)) return 'windows'; if (/^(ios|macos)/.test(id)) return 'ios';
    if (/m365|power-automate|spfx|sharepoint/.test(id)) return 'm365'; if (/^(backend|frontend|web|fullstack)/.test(id)) return 'web';
    return null;
  };
  const titleCase = (s) => String(s).split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  // 'one|few|many' (Slovak) or 'one|many' (English): the dictionary entry carries the forms
  const plural = (form, n) => { const p = String(form).split('|'); const i = p.length >= 3 ? (n === 1 ? 0 : n >= 2 && n <= 4 ? 1 : 2) : (n === 1 ? 0 : p.length - 1); return n + ' ' + p[i]; };
  const dispName = (id, T) => (/fable|cto-advisor/i.test(String(id || '')) ? (T ? T('Brain') : 'Brain') : id); // the advisor is shown as "Brain" (sk: Mozog); search still matches the agent id
  const advLabel = (a, T) => dispName(a.id, T);
  const isAdvisor = (a) => /fable|cto-advisor/.test(String(a.id || '')) || (a.tier === 'top' && a.department === 'board');

  // search highlight: every whitespace separated word must occur in the node's search text
  function matches(node, q) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return true;
    const s = node.search || String(node.label || '').toLowerCase(); return words.every((w) => s.includes(w));
  }

  // ---- shared building blocks -------------------------------------------------------------------------------------------------------------
  const shape = {
    owner: { w: 110, h: 96, cy: 30, r: 22 }, advisor: { w: 110, h: 96, cy: 30, r: 22 }, ceo: { w: 120, h: 134, cy: 48, r: 36 },
    agent: { w: 120, h: 100, cy: 30, r: 24 }, run: { w: 160, h: 100, cy: 30, r: 24 }, more: { w: 120, h: 100, cy: 30, r: 24 },
    dept: { w: 120, h: 100, cy: 30, r: 24 }, division: { w: 120, h: 100, cy: 30, r: 24 }, team: { w: 220, h: 92, cy: 28, r: 21 },
  };
  function mk(kind, id, label, sub, extra) {
    const s = shape[kind] || shape.agent;
    const n = Object.assign({ id, kind, label, sub: sub || '', subTone: '', column: 0, columnId: '', state: '', tier: null, project: '', count: 0, members: [], model: { configured: '', used: [], mismatch: false },
      agentType: '', runId: '', startedAt: null, a11yLabel: label, search: String(label).toLowerCase(), badge: null, parent: null, expanded: false, glyph: kind, order: 0 }, s, extra || {});
    n.w = Math.ceil(Math.max(n.w, Math.min(190, textW(n.label, 13) + 16)) / 20) * 20; // the width depends on the label only (never on the sub line: '9 min' -> '10 min' must not change the topology key); quantised
    return n;
  }
  const tone = (state) => (state === 'FAILED' ? 'r' : state === 'BLOCKED' || state === 'WAITING' || state === 'STALE' ? 'a' : '');
  function badgeFor(state, mismatchN) {
    if (state === 'FAILED') return { tone: 'r', glyph: 'bang', text: '!' };
    if (state === 'BLOCKED' || state === 'WAITING') return { tone: 'a', glyph: 'wait', text: '' };
    if (mismatchN) return { tone: 'a', glyph: 'num', text: String(mismatchN) };
    return null;
  }
  function stats(shownNodes, total, extra) {
    const byState = {}; for (const s of STATES) byState[s] = 0; for (const n of shownNodes) if (byState[n.state] !== undefined) byState[n.state]++;
    return Object.assign({ shown: shownNodes.length, total, hidden: Math.max(0, total - shownNodes.length), byState }, extra || {});
  }
  function finalize(spec, colIds, labels) {
    const used = colIds.filter((c) => spec.nodes.some((n) => n.columnId === c));
    spec.columns = used.map((c) => ({ id: c, label: labels[c] }));
    for (const n of spec.nodes) n.column = used.indexOf(n.columnId);
    spec.nodes.forEach((n, i) => { n.order = i; });
    const ids = new Set(spec.nodes.map((n) => n.id));
    spec.edges = spec.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
    spec.overlays = spec.overlays.filter((e) => ids.has(e.from) && ids.has(e.to));
    return spec;
  }
  const personNodes = (O, T, st, ceoSub) => {
    const people = (O && O.people) || [];
    const owner = people.find((p) => p.id === 'owner'), ceo = people.find((p) => p.id === 'ceo');
    const out = [];
    out.push(mk('owner', 'owner', T('Owner'), '', { columnId: 'ceo', a11yLabel: T('Owner'), glyph: 'owner' }));
    const cl = T('CEO');
    out.push(mk('ceo', 'ceo', cl, ceoSub || '', { columnId: 'ceo', state: st, a11yLabel: cl + (ceoSub ? ', ' + ceoSub : ''), search: (cl + ' ' + (ceo && ceo.name || '')).toLowerCase(), glyph: 'ceo' }));
    return out;
  };

  // ---- Organisation -----------------------------------------------------------------------------------------------------------------------
  function orgModel(data, o) {
    o = o || {}; const T = o.t || identity, F = filters(o.filters), projLabel = (p) => (o.projectNames && o.projectNames[p]) || titleCase(projName(p)), expanded = o.expanded || new Set(), SN = stateNames(T);
    data = data || {}; const O = data.org || {}, L = data.live || {}, agents = O.agents || [];
    const failedAg = new Set(((data.attention && data.attention.failed) || []).map((x) => x.agent));
    const liveRuns = L.agents || [], recent = L.recent || [];
    const info = new Map(); const projCount = new Map();
    for (const a of agents) {
      const runs = liveRuns.filter((r) => r.agent_type === a.id);
      const running = runs.filter((r) => r.status === 'RUNNING');
      const state = running.length ? 'RUNNING' : runs.some((r) => WAITING_ST.includes(r.status)) ? 'WAITING' : runs.some((r) => r.status === 'BLOCKED') ? 'BLOCKED' : failedAg.has(a.id) ? 'FAILED' : a.stats && a.stats.runs > 0 ? 'IDLE' : 'NEVER';
      const last = recent.find((r) => r.agent_type === a.id);
      const usedM = family((running[0] || runs[0] || last || {}).model) || family(a.model);
      const cfg = family(a.model), projs = [...new Set([...Object.keys((a.stats && a.stats.projects) || {}), ...runs.map((r) => r.project)].filter(Boolean))];
      info.set(a.id, { a, state, used: usedM, tier: a.tier || null, projects: projs, runsN: running.length, mismatch: !!(cfg && usedM && cfg !== usedM), cfg });
      for (const r of running) projCount.set(r.project, (projCount.get(r.project) || 0) + 1);
      for (const [p, c] of Object.entries((a.stats && a.stats.projects) || {})) projCount.set(p, (projCount.get(p) || 0) + 0.001 * c);
    }
    const advisorA = agents.find(isAdvisor), advisorId = advisorA ? advisorA.id : null;
    const sessRun = (L.sessions || []).some((s) => s.status === 'RUNNING');
    const sessModel = family(((L.sessions || [])[0] || {}).model);
    const ceoSub = sessModel ? sessModel[0].toUpperCase() + sessModel.slice(1) : '';
    const nodes = personNodes(O, T, sessRun ? 'RUNNING' : 'IDLE', ceoSub);
    const edges = [{ id: 'e:owner>ceo', from: 'owner', to: 'ceo', kind: 'structure', count: 0, today: 0, lastTs: 0, isNew: false }];
    const overlays = [];
    const depts = O.departments || []; const deptOf = (id) => depts.find((d) => d.id === id);
    // buckets: department (shared / management) or division
    const buckets = new Map(); // id -> { id, kind, label, columnId, ags: [info] }
    const bucketOfAgent = new Map();
    const addTo = (bid, kind, label, columnId, ag, order) => { let b = buckets.get(bid); if (!b) buckets.set(bid, b = { id: bid, kind, label, columnId, ags: [], order }); b.ags.push(ag); bucketOfAgent.set(ag.a.id, bid); };
    const totalAgents = agents.length; const shownAgents = [];
    for (const ag of info.values()) {
      if (ag.a.id === advisorId) continue;
      if (!pass(F, ag)) continue; shownAgents.push(ag);
      const div = divisionOf(ag.a);
      if (div) { const di = DIVISIONS.findIndex((x) => x[0] === div); addTo('div:' + div, 'division', DIVISIONS[di][1] || T('iOS and macOS'), 'divisions', ag, 100 + di); continue; }
      const d = deptOf(ag.a.department), di = Math.max(0, depts.indexOf(d));
      addTo('dept:' + (ag.a.department || 'other'), 'dept', d ? T(d.name) : T('Other'), d && d.level === 2 ? 'management' : d && d.level <= 1 ? 'management' : 'shared', ag, di);
    }
    const advInfo = advisorA ? info.get(advisorA.id) : null;
    if (advInfo && pass(F, advInfo)) {
      shownAgents.push(advInfo);
      nodes.push(mk('advisor', 'adv:' + advisorA.id, advLabel(advisorA, T), T('Advisor').toLowerCase(), { columnId: 'ceo', state: advInfo.state === 'NEVER' || advInfo.state === 'IDLE' ? '' : advInfo.state, agentType: advisorA.id, tier: advInfo.tier, members: [advisorA.id],
        a11yLabel: T('Advisor') + ' ' + advisorA.id, search: (T('Advisor') + ' ' + advisorA.id).toLowerCase(), glyph: 'advisor' }));
      overlays.push({ id: 'e:ceo>adv', from: 'ceo', to: 'adv:' + advisorA.id, kind: 'advisor', count: 0, today: 0, lastTs: 0, isNew: false });
    }
    const list = [...buckets.values()].sort((x, y) => x.order - y.order);
    for (const b of list) {
      const ags = b.ags.sort((x, y) => urgency(x.state) - urgency(y.state) || x.a.id.localeCompare(y.a.id));
      const st = worst(ags.map((x) => x.state)), run = ags.filter((x) => x.state === 'RUNNING').length, fail = ags.filter((x) => x.state === 'FAILED').length;
      const subKey = run ? fmt(T('{0} running'), run) : fail ? fmt(T('{0} failed'), fail) : T('idle');
      const exp = expanded.has(b.id);
      const states = ags.map((x) => x.state);
      const hasBadge = states.includes('FAILED') ? 'FAILED' : states.includes('BLOCKED') ? 'BLOCKED' : '';
      const node = mk(b.kind, b.id, b.label, subKey, { columnId: b.columnId, state: st === 'NEVER' ? 'IDLE' : st, count: ags.length, members: ags.map((x) => x.a.id), subTone: run ? '' : tone(st), badge: hasBadge ? badgeFor(hasBadge) : null,
        expanded: exp, projects: [...new Set(ags.flatMap((x) => x.projects))], glyph: 'count',
        a11yLabel: b.label + ', ' + plural(T('agent|agents'), ags.length) + ', ' + subKey + (exp ? ', ' + T('expanded') : ', ' + T('collapsed')),
        search: (b.label + ' ' + ags.map((x) => x.a.id).join(' ')).toLowerCase() });
      node.agentsN = ags.length;
      if (exp) { node.kindBox = true; node.box = true; node.w = 226; node.h = 62 + ags.length * 50 + 6; node.cy = 30; node.r = 113; }
      nodes.push(node);
      if (exp) for (const x of ags) {
        const nm = x.a.id; const lbl = nm + ', ' + (x.a.tier ? x.a.tier + ', ' : '') + SN[x.state] + (x.mismatch ? ', ' + T('model mismatch') : '');
        nodes.push(mk('agent', nm, dispName(nm, T), SN[x.state], { columnId: b.columnId, state: x.state, tier: x.tier, parent: b.id, w: 200, h: 46, cy: 23, r: 17, agentType: nm, members: [nm], subTone: tone(x.state),
          projects: x.projects, model: { configured: x.cfg, used: x.used ? [x.used] : [], mismatch: x.mismatch }, badge: badgeFor(x.state === 'FAILED' ? 'FAILED' : '', 0), a11yLabel: lbl, search: nm.toLowerCase() + ' ' + (x.projects.join(' ')).toLowerCase(), glyph: nm }));
      }
    }
    // teams = top projects by activity (live runs weigh most)
    const wanted = [...projCount.entries()].sort((x, y) => y[1] - x[1] || String(x[0]).localeCompare(String(y[0]))).slice(0, MAX_TEAMS).map((x) => x[0]);
    const teamAgents = new Map(); for (const p of wanted) teamAgents.set(p, shownAgents.filter((ag) => ag.projects.includes(p)));
    for (const p of wanted) {
      if (F.project && p !== F.project) continue;
      const ags = teamAgents.get(p); if (F.any && !ags.length) continue;
      const run = ags.filter((x) => x.state === 'RUNNING').length;
      const sub = plural(T('agent|agents'), ags.length) + ' · ' + fmt(T('{0} running'), run), pl = projLabel(p);
      nodes.push(mk('team', 'team:' + p, pl, sub, { columnId: 'teams', project: p, count: ags.length, members: ags.map((x) => x.a.id), a11yLabel: pl + ', ' + sub, search: (pl + ' ' + p).toLowerCase(), glyph: 'team' }));
    }
    const nodeIds = new Set(nodes.map((n) => n.id));
    // structure edges: owner -> ceo; ceo -> management; bucket -> bucket by the reporting line (earlier column only, else CEO)
    const COLRANK = { ceo: 0, management: 1, shared: 2, divisions: 3, teams: 4 };
    for (const b of list) {
      const bn = nodes.find((n) => n.id === b.id), tally = new Map();
      for (const ag of b.ags) for (const r of [].concat(ag.a.reportsTo || [])) { const pb = bucketOfAgent.get(r); if (pb && pb !== b.id) tally.set(pb, (tally.get(pb) || 0) + 1); }
      let parent = [...tally.entries()].sort((x, y) => y[1] - x[1] || String(x[0]).localeCompare(String(y[0])))[0];
      parent = parent && nodeIds.has(parent[0]) && COLRANK[nodes.find((n) => n.id === parent[0]).columnId] < COLRANK[bn.columnId] ? parent[0] : 'ceo';
      edges.push({ id: 'e:' + parent + '>' + b.id, from: parent, to: b.id, kind: 'structure', count: 0, today: 0, lastTs: 0, isNew: false });
    }
    for (const n of nodes) if (n.kind === 'team') { // primary link (stable); the other dept / division links of the team are selection overlays
      const cnt = new Map(); for (const ag of teamAgents.get(n.project) || []) { const b = bucketOfAgent.get(ag.a.id); if (b) cnt.set(b, (cnt.get(b) || 0) + 1 + (((ag.a.stats || {}).projects || {})[n.project] || 0) / 1000); }
      const best = [...cnt.entries()].sort((x, y) => y[1] - x[1] || String(x[0]).localeCompare(String(y[0])))[0];
      const prim = best ? best[0] : (nodes.find((x) => x.kind === 'division') || {}).id;
      if (prim) edges.push({ id: 'e:' + prim + '>' + n.id, from: prim, to: n.id, kind: 'structure', count: 0, today: 0, lastTs: 0, isNew: false }); // primary link of the team: orders the team column in ELK and is drawn (dashed structure edge); the other links appear as selection overlays
    }
    const sel = o.selected ? nodes.find((n) => n.id === o.selected) : null;
    if (sel && sel.kind !== 'team') {
      const mine = new Set(sel.projects || []);
      for (const n of nodes) if (n.kind === 'team' && mine.has(n.project)) overlays.push({ id: 'o:' + sel.id + '>' + n.id, from: sel.parent || sel.id, to: n.id, kind: 'team', count: 0, today: 0, lastTs: 0, isNew: false });
    }
    const spec = { kind: 'org', columns: [], nodes, edges, overlays, selected: o.selected || null, stats: null };
    finalize(spec, ['ceo', 'management', 'shared', 'divisions', 'teams'], { ceo: T('CEO'), management: T('Management'), shared: T('Shared departments'), divisions: T('Divisions'), teams: T('Project teams') });
    spec.stats = stats(shownAgents, totalAgents, { maxDelegationTs: maxDelegationTs(data) });
    return spec;
  }

  // ---- delegations (recorded) -------------------------------------------------------------------------------------------------------------
  // live.delegations (WP-C) = [{ from, to, count, today, lastTs, fromRun?, toRun? }]; until it exists the same numbers are aggregated from tasks[]
  function delegations(data, now) {
    const L = (data && data.live) || {}; const out = new Map();
    if (Array.isArray(L.delegations)) { for (const d of L.delegations) out.set(d.from + '>' + d.to, { from: d.from, to: d.to, count: d.count || 0, today: d.today || 0, lastTs: Number(d.lastTs) || Date.parse(d.lastTs) || 0, toRun: d.toRun || null }); return out; }
    const day0 = new Date(now || Date.now()); day0.setHours(0, 0, 0, 0);
    for (const t of (data && data.tasks) || []) {
      const from = t.parent_agent || 'ceo', to = t.agent; if (!to) continue; const k = from + '>' + to, ts = Date.parse(t.created || t.started) || 0;
      const e = out.get(k) || out.set(k, { from, to, count: 0, today: 0, lastTs: 0 }).get(k);
      e.count++; if (ts >= day0.getTime()) e.today++; if (ts > e.lastTs) e.lastTs = ts;
    }
    return out;
  }
  function maxDelegationTs(data) { let m = 0; for (const d of delegations(data).values()) if (d.lastTs > m) m = d.lastTs; return m; }

  // ---- Live ---------------------------------------------------------------------------------------------------------------------------------
  function liveModel(data, o) {
    o = o || {}; const T = o.t || identity, F = filters(o.filters), projLabel = (p) => (o.projectNames && o.projectNames[p]) || titleCase(projName(p)), now = o.now || Date.now(), SN = stateNames(T);
    data = data || {}; const O = data.org || {}, L = data.live || {}; const agentsById = new Map(((O.agents) || []).map((a) => [a.id, a]));
    const tasks = data.tasks || []; const taskById = new Map(tasks.map((t) => [t.task_id, t]));
    const dels = delegations(data, now);
    const raw = []; // { id, type, status/state, started, project, model, taskId, failed }
    for (const r of L.agents || []) if (ACTIVE.includes(r.status) || r.stale) raw.push({ id: 'run:' + r.agent_id, runId: r.agent_id, type: r.agent_type, state: r.stale ? 'STALE' : r.status === 'RUNNING' ? 'RUNNING' : r.status === 'BLOCKED' ? 'BLOCKED' : r.status === 'STALE' ? 'STALE' : 'WAITING',
      started: r.started, project: r.project || '', model: r.model || '', taskId: r.task_id, desc: r.description || '' });
    for (const f of (data.attention && data.attention.failed) || []) raw.push({ id: 'fail:' + f.task_id, runId: f.task_id, type: f.agent, state: 'FAILED', started: f.finished || f.created, project: f.project || '', model: '', taskId: f.task_id, desc: f.description || '' });
    const total = raw.length;
    for (const r of raw) { const ag = agentsById.get(r.type) || {}; r.ok = pass(F, { state: r.state, projects: [r.project], used: family(r.model), tier: ag.tier || null }); }
    const advisorA = (O.agents || []).find(isAdvisor), advId = advisorA ? advisorA.id : null;
    const byStart0 = (x, y) => (Date.parse(x.started) || 0) - (Date.parse(y.started) || 0) || String(x.id).localeCompare(String(y.id));
    const advRuns = advId ? raw.filter((r) => r.type === advId && r.ok).sort(byStart0) : []; // the advisor's runs light up the fixed advisor under the CEO (one copy per concurrent run), never a node on the right
    const byType = new Map(); for (const r of raw) if (r.type !== advId) (byType.get(r.type) || byType.set(r.type, []).get(r.type)).push(r);
    const kept = []; const moreN = new Map(); const byStart = (x, y) => (Date.parse(x.started) || 0) - (Date.parse(y.started) || 0) || String(x.id).localeCompare(String(y.id));
    for (const [type, rs] of byType) {
      rs.sort(byStart); rs.forEach((r, i) => { r.idx = i + 1; r.of = rs.length; }); // numbering counts every concurrent run, so a filter never renumbers
      const ok = rs.filter((r) => r.ok); if (!ok.length) continue;
      const rank = (r) => (r.state === 'FAILED' ? 0 : r.state === 'BLOCKED' ? 1 : 2); // failed / blocked first, then the newest
      const pri = ok.slice().sort((x, y) => rank(x) - rank(y) || byStart(y, x)), keep = new Set(pri.slice(0, MAX_RUNS_PER_TYPE));
      kept.push(...ok.filter((r) => keep.has(r)));
      const over = pri.slice(MAX_RUNS_PER_TYPE); if (over.length) moreN.set(type, { n: over.length, state: worst(over.map((r) => r.state)) });
    }
    // parent + depth
    const typeFirst = new Map(); for (const r of kept) if (!typeFirst.has(r.type)) typeFirst.set(r.type, r);
    for (const r of kept) { const t = r.taskId ? taskById.get(r.taskId) : null; r.parentType = (t && t.parent_agent) || 'ceo'; }
    const depthOf = (r, guard) => { if (guard > 4 || r.parentType === 'ceo' || !typeFirst.has(r.parentType) || typeFirst.get(r.parentType) === r) return 1; return 1 + depthOf(typeFirst.get(r.parentType), guard + 1); };
    const nodes = [], edges = [], overlays = [];
    const sessRun = (L.sessions || []).some((s) => s.status === 'RUNNING'); const sessModel = family(((L.sessions || [])[0] || {}).model);
    nodes.push(...personNodes(O, T, sessRun ? 'RUNNING' : 'IDLE', sessModel ? sessModel[0].toUpperCase() + sessModel.slice(1) : ''));
    edges.push({ id: 'e:owner>ceo', from: 'owner', to: 'ceo', kind: 'structure', count: 0, today: 0, lastTs: 0, isNew: false });
    const shown = [];
    if (advisorA) {
      const base = advLabel(advisorA, T), slots = advRuns.length ? advRuns : [null];
      slots.forEach((r, i) => {
        const id = 'adv:' + advisorA.id + (i ? '@' + r.runId : ''), label = base + (slots.length > 1 ? ' #' + (i + 1) : '');
        let sub = T('Advisor').toLowerCase(), state = '';
        if (r) { const mins = minutes(r.started, now), dur = mins === null ? '' : mins < 60 ? fmt(T('{0} min'), mins) : Math.floor(mins / 60) + ' h' + (mins % 60 ? ' ' + (mins % 60) + ' min' : '');
          state = r.state; sub = r.state === 'RUNNING' ? (dur || SN[r.state]) : r.state === 'FAILED' ? T('failed') : r.state === 'BLOCKED' ? T('blocked') : r.state === 'STALE' ? fmt(T('stale · {0}'), dur) : T('waiting'); }
        const n = mk('advisor', id, label, sub, { columnId: 'ceo', state, advIdx: i, agentType: advisorA.id, runId: r ? r.runId : '', startedAt: r ? r.started : null, project: r ? r.project : '', projects: r ? [r.project] : [],
          subTone: r ? tone(r.state) : '', badge: r ? badgeFor(r.state, 0) : null, members: [advisorA.id], glyph: 'advisor',
          a11yLabel: [T('Advisor'), label, r && SN[r.state], r && r.desc, r && r.project && projName(r.project)].filter(Boolean).join(', '), search: (T('Advisor') + ' ' + label + ' ' + advisorA.id + (r ? ' ' + r.project + ' ' + r.desc : '')).toLowerCase() });
        nodes.push(n); if (r) shown.push(n);
        overlays.push({ id: 'e:' + (i ? 'adv' + (i - 1) : 'ceo') + '>adv' + i, from: i ? nodes[nodes.length - 2].id : 'ceo', to: id, kind: 'advisor', plain: i > 0, count: 0, today: 0, lastTs: 0, isNew: false });
      });
    } const maxD = { v: 1 };
    for (const r of kept) {
      const ag = agentsById.get(r.type) || {}, used = family(r.model), cfg = family(ag.model), mismatch = !!(cfg && used && cfg !== used);
      const depth = depthOf(r, 0); if (depth > maxD.v) maxD.v = depth;
      const label = dispName(r.type, T) + (r.of > 1 ? ' #' + r.idx : ''), mins = minutes(r.started, now);
      const dur = mins === null ? '' : mins < 60 ? fmt(T('{0} min'), mins) : Math.floor(mins / 60) + ' h' + (mins % 60 ? ' ' + (mins % 60) + ' min' : ''); // < 60: minutes, else 'X h Y min' (host format)
      let sub = mins === null ? SN[r.state] : r.state === 'RUNNING' ? dur : r.state === 'STALE' ? fmt(T('stale · {0}'), dur) : (r.state === 'FAILED' ? T('failed') : r.state === 'BLOCKED' ? T('blocked') : T('waiting')) + ' · ' + dur;
      if (mismatch) sub += ' · ' + fmt(T('{0} models'), 2);
      const parentNode = r.parentType !== 'ceo' && typeFirst.has(r.parentType) && typeFirst.get(r.parentType) !== r ? typeFirst.get(r.parentType) : null;
      const n = mk('run', r.id, label, sub, { columnId: 'd' + depth, state: r.state, tier: ag.tier || null, project: r.project, projects: [r.project], agentType: r.type, runId: r.runId, startedAt: r.started, subTone: mismatch && r.state === 'RUNNING' ? 'a' : tone(r.state),
        model: { configured: cfg, used: used ? [used] : [], mismatch }, badge: badgeFor(r.state, mismatch ? 2 : 0), parentRun: parentNode ? parentNode.id : 'ceo', glyph: r.type,
        a11yLabel: [label, ag.tier, SN[r.state], r.desc, r.project && projName(r.project), parentNode ? T('delegated by') + ' ' + r.parentType : T('delegated by') + ' CEO', mismatch ? T('model mismatch') : ''].filter(Boolean).join(', '),
        search: (label + ' ' + r.type + ' ' + r.project + ' ' + r.desc).toLowerCase() });
      nodes.push(n); shown.push(n);
    }
    for (const [type, m0] of moreN) { if (m0.n > 0) nodes.push(mk('more', 'more:' + type, '+' + m0.n, type, { columnId: 'd1', state: m0.state, agentType: type, a11yLabel: '+' + m0.n + ' ' + type, search: type, glyph: 'more' })); }
    // delegation edges (recorded, with counts); the pair total sits on the first run of the target type, other runs show a plain line
    const lastForPair = { key: null, ts: -1 };
    const firstOfPair = new Set();
    for (const n of nodes) if (n.kind === 'run') {
      const from = n.parentRun, fromType = from === 'ceo' ? 'ceo' : (nodes.find((x) => x.id === from) || {}).agentType, key = fromType + '>' + n.agentType, d = dels.get(key);
      const first = !firstOfPair.has(key) && d; if (d) firstOfPair.add(key);
      edges.push({ id: 'e:' + from + '>' + n.id, from, to: n.id, kind: 'recorded', count: first ? d.count : 0, today: first ? d.today : 0, lastTs: d && first ? d.lastTs : 0, isNew: false, pair: key });
      if (d && d.lastTs > lastForPair.ts && first) { lastForPair.ts = d.lastTs; lastForPair.pair = key; lastForPair.fallback = 'e:' + from + '>' + n.id; lastForPair.toRun = d.toRun; }
    }
    // isNew sits on the edge of the run that was actually delegated to (delegation.toRun = run id or agent_id), else on the first run of the target type
    if (lastForPair.pair) { const hitRun = lastForPair.toRun ? nodes.find((n) => n.kind === 'run' && (n.runId === lastForPair.toRun || n.id === lastForPair.toRun) && edges.some((e) => e.pair === lastForPair.pair && e.to === n.id)) : null; lastForPair.key = hitRun ? edges.find((e) => e.pair === lastForPair.pair && e.to === hitRun.id).id : lastForPair.fallback; }
    const maxTs = maxDelegationTs(data);
    if (typeof o.prevMaxDelegationTs === 'number' && lastForPair.key && lastForPair.ts > o.prevMaxDelegationTs) { const e = edges.find((x) => x.id === lastForPair.key); if (e) e.isNew = true; }
    // projects (teams) of the shown runs
    const projs = new Map(); for (const n of shown) if (n.project && n.kind === 'run') (projs.get(n.project) || projs.set(n.project, []).get(n.project)).push(n);
    for (const [p, rs] of projs) {
      const tt = tasks.filter((t) => t.project === p), done = tt.filter((t) => t.status === 'DONE').length;
      const sub = tt.length ? fmt(T('{0} of {1} tasks'), done, tt.length) : fmt(T('{0} running'), rs.filter((r) => r.state === 'RUNNING').length), pl = projLabel(p);
      nodes.push(mk('team', 'team:' + p, pl, sub, { columnId: 'proj', project: p, count: rs.length, members: rs.map((r) => r.id), a11yLabel: pl + ', ' + sub, search: (pl + ' ' + p).toLowerCase(), glyph: 'team' }));
      for (const r of rs) edges.push({ id: 'e:' + r.id + '>team:' + p, from: r.id, to: 'team:' + p, kind: 'structure', count: 0, today: 0, lastTs: 0, isNew: false });
    }
    const labels = { ceo: T('CEO'), proj: T('Project teams') }; const ids = ['ceo']; for (let d = 1; d <= maxD.v; d++) { ids.push('d' + d); labels['d' + d] = d === 1 ? T('Delegated') : T('Sub-delegated'); } ids.push('proj');
    const spec = { kind: 'live', columns: [], nodes, edges, overlays, selected: o.selected || null, stats: null };
    finalize(spec, ids, labels);
    spec.stats = stats(shown, total, { maxDelegationTs: maxTs });
    return spec;
  }

  // ---- layout helpers -----------------------------------------------------------------------------------------------------------------------
  const isFree = (n) => n.kind === 'advisor' || n.kind === 'owner' || n.parent; // not laid out by ELK: the owner sits above and the advisor under the CEO, in-card rows sit inside their card
  function layoutInput(spec) {
    const nodes = spec.nodes.filter((n) => !isFree(n)).map((n) => ({ id: n.id, width: n.w, height: n.h, partition: n.column }));
    const ids = new Set(nodes.map((n) => n.id));
    return { nodes, edges: spec.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => ({ id: e.id, from: e.from, to: e.to })) };
  }
  function topologyKey(spec) {
    return spec.kind + '|' + spec.columns.map((c) => c.id).join(',') + '|' + spec.nodes.map((n) => [n.id, n.w, n.h, n.column].join(':')).join(',') + '|' + spec.edges.map((e) => e.from + '>' + e.to).join(',');
  }
  // raw = { id: { y } } (any x is ignored: x comes from the column, so a column stays a straight line and the headers always line up)
  // o.view = { w, h } (screen px available to the graph) lets a tall column wrap into 2-3 sub-columns (rows per column is picked for the best fit scale) and spreads
  // the columns over spare width; without o.view every column is one stack (deterministic: tests / host without a size yet). Layout gets rows, extra, sig, raw, vcols.
  const ROW_GAP = { org: 16, live: 20 }, SUB_GAP = 36, KCAP = 1.25;
  function finishLayout(spec, raw, o) {
    raw = raw || {}; o = o || {}; const gap = GAP[spec.kind] || 96, pad = 24, isOrg = spec.kind === 'org';
    const free = spec.nodes.filter((n) => !isFree(n)), ncol = spec.columns.length;
    const yOf = (n) => (raw[n.id] && Number.isFinite(raw[n.id].y) ? raw[n.id].y : 0);
    const stacks = spec.columns.map(() => []); for (const n of free) stacks[n.column].push(n);
    stacks.forEach((st) => st.sort((a, b) => yOf(a) - yOf(b) || a.order - b.order));
    let rg = ROW_GAP[spec.kind] || 16, gEst = 1; const rg0 = rg; // rg / gEst grow with the text scale (1/k) so a name never touches the next hex
    const hOf = (st) => st.reduce((a, n) => a + n.h, 0) + rg * Math.max(0, st.length - 1);
    const maxRows = Math.max(1, ...stacks.map((s) => s.length));
    const build = (R, extra, compact) => {
      const pos = {}, vcols = [], headers = [];
      const chunksOf = stacks.map((st) => { if (!isOrg && st.length > R && st.length > 1) return [st.filter((_, i) => i % 2 === 0), st.filter((_, i) => i % 2 === 1)]; // live zig-zag: alternate rows in 2 sub-columns, so the y order (and with it the CEO fan) stays monotone
        const ns = Math.max(1, Math.ceil(st.length / R)), per = Math.max(1, Math.ceil(st.length / ns)), out = []; for (let i = 0; i < st.length; i += per) out.push(st.slice(i, i + per)); return out; });
      let x = pad; const mid = 72 + Math.max(0, ...chunksOf.flat().map(hOf)) / 2;
      chunksOf.forEach((chunks, ci) => {
        const x0 = x;
        chunks.forEach((ch, si) => {
          const w = Math.max(0, ...ch.map((n) => n.w)), vc = vcols.length; vcols.push({ x, w, col: ci });
          let yy = null;
          if (isOrg) yy = mid - hOf(chunks.length > 1 ? chunks[0] : ch) / 2; // wrapped chunks start on one line (clean rows), a single stack is centred
          else if (chunks.length > 1 || compact) { const all = stacks[ci]; yy = (yOf(all[0]) + yOf(all[all.length - 1]) + all[all.length - 1].h) / 2 + 72 - hOf(ch) / 2; } // wrapped / compact: restacked around the ELK centre of the column (ELK may spread a column over far more height than its nodes need)
          const all = stacks[ci], zig = !isOrg && chunks.length === 2 && all.length > R, zStep = (all[0].h + rg) / 2, zTop = (yOf(all[0]) + yOf(all[all.length - 1]) + all[all.length - 1].h) / 2 + 72 - all.length * zStep / 2;
          for (const n of ch) { pos[n.id] = { x: x + (w - n.w) / 2, y: zig ? zTop + all.indexOf(n) * zStep : yy === null ? 72 + yOf(n) : yy, w: n.w, h: n.h, vc }; if (yy !== null) yy += n.h + rg; }
          x += w + (si < chunks.length - 1 ? SUB_GAP : 0);
        });
        headers.push({ id: spec.columns[ci].id, label: spec.columns[ci].label, x: x0, w: Math.max(0, x - x0) });
        x += gap + extra;
      });
      return { pos, vcols, headers };
    };
    const finish = (b0) => {
      const pos = b0.pos; let minY = Infinity;
      if (!isOrg) { for (const n of free) if (pos[n.id].y < minY) minY = pos[n.id].y; if (Number.isFinite(minY)) for (const n of free) pos[n.id].y += 72 - minY; }
      for (const n of spec.nodes) if (n.parent && pos[n.parent]) { const p = pos[n.parent], sibs = spec.nodes.filter((s) => s.parent === n.parent), i = sibs.indexOf(n); pos[n.id] = { x: p.x + 13, y: p.y + 62 + i * 50, w: n.w, h: n.h, vc: p.vc }; } // in-card rows
      const ceo = pos.ceo; for (const n of spec.nodes) if (ceo && (n.kind === 'advisor' || n.kind === 'owner')) pos[n.id] = { x: ceo.x + (ceo.w - n.w) / 2, y: n.kind === 'owner' ? ceo.y - n.h - 22 - (gEst - 1) * 20 : ceo.y + ceo.h + 58 + (gEst - 1) * 44 + (n.advIdx || 0) * (n.h + 30 + (gEst - 1) * 26), w: n.w, h: n.h, vc: ceo.vc }; // owner above, advisor under the CEO
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const id in pos) { const p = pos[id]; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); }
      if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 200; y1 = 120; }
      return { pos, vcols: b0.vcols, columns: b0.headers, bounds: { x: x0 - pad, y: Math.min(y0, 72) - 44, w: x1 - x0 + 2 * pad, h: y1 - Math.min(y0, 72) + 44 + pad } };
    };
    const sized = !!(o.view && o.view.w > 50 && o.view.h > 50);
    let rows = maxRows, extra = 0, compact = false;
    if (sized && (maxRows > 2 || (!isOrg && maxRows > 1))) { // org: one clean column per level when it reads at k >= 0.6, else the fewest sub-columns that reach k >= 1 / the best scale
      let best = null;
      // fewest sub-columns that still reach the natural size (k >= 1); otherwise the best scale. Live keeps at most 2 sub-columns (curves cross the first one).
      const minR = isOrg ? 2 : Math.ceil(maxRows / 2); // live: one column while it reads (k >= 0.55), else a zig-zag of 2 sub-columns
      const cands = isOrg ? [] : [[maxRows, false]]; for (let R = maxRows; R >= minR; R--) if (isOrg || R === maxRows || R === minR) cands.push([R, true]);
      for (const [R, cp] of cands) { rg = rg0; gEst = 1; let L = finish(build(R, 0, cp)), k = Math.min(KCAP, o.view.w / L.bounds.w, o.view.h / L.bounds.h);
        gEst = Math.min(2, Math.max(1, 1 / k)); rg = rg0 + (gEst - 1) * 26; L = finish(build(R, 0, cp)); k = Math.min(KCAP, o.view.w / L.bounds.w, o.view.h / L.bounds.h); if (k >= (R === maxRows ? (isOrg ? 0.6 : 0.55) : 1)) { best = { R, cp, k, rg, gEst }; break; } if (!best || k > best.k * 1.04) best = { R, cp, k, rg, gEst }; }
      rows = best.R; compact = best.cp; rg = best.rg; gEst = best.gEst;
    }
    let lay = finish(build(rows, 0, compact));
    if (sized && ncol > 1) { // spare width (height-limited fit): widen the gaps between columns, at most +90 each
      const k = Math.min(KCAP, o.view.h / lay.bounds.h), spare = o.view.w / Math.max(k, 0.2) - lay.bounds.w;
      if (spare > 40) { extra = Math.min(spec.kind === 'org' ? 90 : 260, Math.floor(spare / (ncol - 1))); lay = finish(build(rows, extra, compact)); }
    }
    lay.rows = rows; lay.extra = extra; lay.sig = rows + (compact ? 'c' : '') + ':' + Math.round(extra / 15); lay.raw = raw;
    return lay;
  }
  // deterministic: nodes of a column stacked in spec order, columns vertically centred on the tallest one
  function fallbackLayout(spec) {
    const inp = layoutInput(spec), byCol = new Map(); const col = new Map(spec.nodes.map((n) => [n.id, n]));
    for (const n of inp.nodes) { const c = col.get(n.id).column; (byCol.get(c) || byCol.set(c, []).get(c)).push(n); }
    const hs = new Map(); let tall = 0; for (const [c, ns] of byCol) { const h = ns.reduce((a, n) => a + n.height, 0) + 20 * (ns.length - 1); hs.set(c, h); tall = Math.max(tall, h); }
    const raw = {}; for (const [c, ns] of byCol) { let y = (tall - hs.get(c)) / 2; for (const n of ns) { raw[n.id] = { y }; y += n.height + 20; } }
    return finishLayout(spec, raw);
  }

  window.AIH_GRAPH_MODEL = { orgModel, liveModel, fallbackLayout, layoutInput, finishLayout, topologyKey, matches, delegations, maxDelegationTs, family, ELK_OPTIONS, STATES, MAX_RUNS_PER_TYPE, MAX_TEAMS };
})();
