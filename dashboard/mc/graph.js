// Mission Control graph renderer (WP-B): SVG topology (hex status-ring nodes, edge count pills), ELK layered layout, own pan/zoom,
// minimap, fullscreen (+ CSS fallback), keyboard, search highlight. Data -> spec: mc/graph-model.js. No innerHTML, no inline style attributes
// (CSP `script-src 'self'; style-src 'self'`), no eval. Needs window.AIH_GRAPH_MODEL; ELK (mc/vendor/elk/elk.bundled.js) is optional - without it
// (or when it fails) the deterministic fallback layout is used and a notice is shown.
//
// PUBLIC API (for WP-D1)
//   const g = AIH_GRAPH.create(hostEl, opts)
//     opts = { t, kind:'org'|'live', onSelect(id, node), onToggle(bucketId, node), onEscape(focusedId), minimap, fbar, legend, fullscreenButton,
//              fullscreenEl, label, forceFallback }      t = the host translator T(key); defaults: minimap + fbar for 'org', legend for 'live'
//   await g.setData(spec)       spec from AIH_GRAPH_MODEL.orgModel()/liveModel(); lays out (cached by topology), diffs the DOM; the first call fits the view,
//                               later calls keep the viewport unless the user never moved it. Resolves { engine:'elk'|'fallback', ms, relayout:boolean }.
//                               Call it on every poll: same topology = no re-layout, only states / numbers change (nothing jumps).
//   g.select(id|null)           mark a node selected (visual only; does not call onSelect)       g.getSelected()
//   g.focusNode(id)             move keyboard focus to the node and scroll it into view (use after closing the drawer: Esc -> g.focusNode(id))
//   g.highlight(text)           search highlight: nodes that do not match the text are dimmed (not removed); '' clears
//   g.fit()  g.zoomBy(f, at?)  g.setView({x,y,k})  g.getView()     k in [0.25, 2]; x/y = translation in px
//   g.toggleFullscreen()  g.isFullscreen()                          Fullscreen API when available, else the CSS fallback class .mc-gfull
//   g.flashEdge(edgeId)         animate ONE delegation edge for 4 s (setData does it itself for the edge with isNew; never more than one at a time)
//   g.getLayout()               { pos, bounds, columns, engine } of the last layout (tests / QA)
//   g.destroy()
//   AIH_GRAPH.selfTest()        -> Promise<{ ok, ms, engine, nodes, budgetMs, withinBudget }>   60-node layout (spike / QA; ok = ELK ran)
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const M = () => window.AIH_GRAPH_MODEL;
  const K_MIN = 0.25, K_MAX = 2;
  const num = (v) => Math.round(v * 100) / 100;
  const sv = (tag, attrs, kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, String(attrs[k])); for (const c of [].concat(kids || [])) if (c) e.append(c); return e; };
  const hx = (tag, attrs, kids) => { const e = document.createElement(tag); for (const k in attrs || {}) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, String(attrs[k])); for (const c of [].concat(kids || [])) if (c !== null && c !== undefined && c !== false) e.append(c); return e; };
  const fmt = (s, ...a) => String(s).replace(/\{(\d)\}/g, (_, i) => (a[Number(i)] === undefined ? '' : a[Number(i)]));
  const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // 24-grid outline glyphs (Lucide-style, same designs as the concept)
  const G = {
    owner: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'],
    ceo: ['M5 11h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z', 'M12 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', 'M12 7v4M8 16h.01M16 16h.01'],
    advisor: ['M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5', 'M9 18h6M10 22h4'],
    team: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
    architect: ['m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z', 'm22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65', 'm22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65'],
    dev: ['M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M9 9h6v6H9z', 'M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2'],
    review: ['M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
    security: ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'],
    qa: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'm9 12 2 2 4-4'],
    git: ['M6 3v12', 'M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M18 9a9 9 0 0 1-9 9'],
    grid: ['M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z', 'M15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z'],
    doc: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M8 13h8M8 17h5'],
    more: ['M5 12h.01M12 12h.01M19 12h.01'],
  };
  const glyphFor = (n) => {
    const g = n.glyph || n.kind, s = String(g);
    if (G[s] && !['agent', 'run'].includes(s)) return G[s];
    if (/architect|analyst|planner/.test(s)) return G.architect; if (/review|inspect/.test(s)) return G.review; if (/secur|threat/.test(s)) return G.security;
    if (/^qa|test/.test(s)) return G.qa; if (/git|release/.test(s)) return G.git; if (/m365|power|spfx|sharepoint/.test(s)) return G.grid; if (/doc|writer|know/.test(s)) return G.doc;
    return G.dev;
  };
  const ICON = {
    plus: ['M12 5v14M5 12h14'], minus: ['M5 12h14'], fit: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
    full: ['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'], exit: ['M4 14h6v6', 'M20 10h-6V4', 'M14 10l7-7', 'M3 21l7-7'], chev: ['m6 9 6 6 6-6'],
    wait: ['M5 22h14M5 2h14M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2'],
  };
  const icon = (paths, size, cls) => sv('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: cls || 'mc-gi' }, paths.map((d) => sv('path', { d })));
  const hexPts = (cx, cy, r) => [[0, -r], [0.866 * r, -r / 2], [0.866 * r, r / 2], [0, r], [-0.866 * r, r / 2], [-0.866 * r, -r / 2]].map(([x, y]) => num(cx + x) + ',' + num(cy + y)).join(' ');
  const trunc = (s, max) => (String(s).length > max ? String(s).slice(0, Math.max(1, max - 1)) + '…' : String(s));

  // ---- layout engine ---------------------------------------------------------------------------------------------------------------------
  let elkInst = null;
  const hasElk = () => typeof window.ELK === 'function';
  async function elkLayout(spec) {
    const inp = M().layoutInput(spec);
    if (!elkInst) elkInst = new window.ELK();
    const root = { id: 'root', layoutOptions: Object.assign({}, M().ELK_OPTIONS[spec.kind] || M().ELK_OPTIONS.org),
      children: inp.nodes.map((n) => ({ id: n.id, width: n.width, height: n.height, layoutOptions: { 'elk.partitioning.partition': String(n.partition) } })),
      edges: inp.edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })) };
    const r = await elkInst.layout(root), raw = {};
    for (const c of r.children || []) raw[c.id] = { y: c.y };
    return M().finishLayout(spec, raw);
  }
  async function selfTest() {
    const t0 = performance.now(); let engine = 'fallback', n = 60;
    const cols = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id })), nodes = [], edges = [];
    for (let i = 0; i < n; i++) nodes.push({ id: 'n' + i, kind: 'run', w: 120, h: 100, column: i === 0 ? 0 : 1 + (i % 3), columnId: 'x' });
    for (let i = 1; i < n; i++) edges.push({ id: 'e' + i, from: i <= 12 ? 'n0' : 'n' + (1 + ((i - 13) % 12)), to: 'n' + i, kind: 'recorded' });
    const spec = { kind: 'live', columns: cols, nodes, edges, overlays: [] };
    try {
      if (hasElk()) { await elkLayout(spec); engine = 'elk'; } else M().fallbackLayout(spec);
    } catch (e) { engine = 'fallback'; M().fallbackLayout(spec); }
    const ms = Math.round((performance.now() - t0) * 10) / 10;
    return { ok: engine === 'elk', ms, engine, nodes: n, budgetMs: 300, withinBudget: ms < 300 };
  }

  // ---- create -------------------------------------------------------------------------------------------------------------------------------
  function create(host, opts) {
    opts = opts || {}; const T = opts.t || ((s) => s), kind = opts.kind || 'org'; const Mdl = M();
    const S = { spec: null, lay: null, key: '', seq: 0, view: { x: 0, y: 0, k: 1 }, moved: false, sel: null, focus: null, hl: '', cache: new Map(), nodeEls: new Map(), edgeEls: new Map(), flash: null, flashT: 0, animated: new Set(), fs: false, fsCss: false, w: 0, h: 0, dead: false, suppress: false, hasView: false, gls: 1, tiny: false, fw: 0, fh: 0 };
    const root = hx('div', { class: 'mc-gcanvas mc-g-' + kind, role: 'group', 'aria-label': opts.label || T('Topology graph') });
    const svg = sv('svg', { class: 'mc-gsvg', width: '100%', height: '100%', focusable: 'false', tabindex: '-1', role: 'presentation' }); // not a Tab stop of its own (the nodes are)
    const view = sv('g', { class: 'mc-gview' }), gCols = sv('g', { class: 'mc-gcols', 'aria-hidden': 'true' }), gEdges = sv('g', { class: 'mc-gedges', 'aria-hidden': 'true' }), gOver = sv('g', { class: 'mc-gover', 'aria-hidden': 'true' }), gNodes = sv('g', { class: 'mc-gnodes' });
    view.append(gCols, gEdges, gOver, gNodes); svg.append(view);
    const status = hx('div', { class: 'mc-gsr', role: 'status', 'aria-live': 'polite' }), note = hx('div', { class: 'mc-gnote', role: 'status', hidden: '' });
    const btn = (ic, label, fn, cls) => { const b = hx('button', { type: 'button', class: 'mc-gbtn' + (cls ? ' ' + cls : ''), 'aria-label': label, title: label }, [icon(ic, 16)]); b.addEventListener('click', fn); return b; };
    const bFull = btn(ICON.full, T('Full screen'), () => toggleFullscreen(), 'mc-gfullbtn');
    const zoomCtl = hx('div', { class: 'mc-zoomctl', role: 'group', 'aria-label': T('Zoom') }, [btn(ICON.plus, T('Zoom in'), () => zoomBy(1.25)), btn(ICON.minus, T('Zoom out'), () => zoomBy(1 / 1.25)), btn(ICON.fit, T('Fit to window'), () => { S.moved = false; fit(); })]);
    const wantMini = opts.minimap === undefined ? kind === 'org' : !!opts.minimap, wantBar = opts.fbar === undefined ? kind === 'org' : !!opts.fbar, wantLegend = opts.legend === undefined ? kind === 'live' : !!opts.legend;
    const mmSvg = sv('svg', { class: 'mc-mmsvg', preserveAspectRatio: 'xMidYMid meet', focusable: 'false' }), mmNodes = sv('g', {}), mmVp = sv('rect', { class: 'mc-mmvp' }); mmSvg.append(mmNodes, mmVp);
    const mini = wantMini ? hx('div', { class: 'mc-minimap', 'aria-hidden': 'true' }, [mmSvg]) : null;
    const fbar = wantBar ? hx('div', { class: 'mc-fbar' }) : null;
    const legend = wantLegend ? buildLegend() : null;
    root.append(svg, zoomCtl, ...(opts.fullscreenButton === false ? [] : [bFull]), ...[mini, fbar, legend].filter(Boolean), note, status);
    host.append(root);

    function buildLegend() {
      const ring = (c) => hx('i', { class: 'mc-lring ' + c }), line = (c) => sv('svg', { width: 34, height: 8, 'aria-hidden': 'true' }, [sv('line', { x1: 0, y1: 4, x2: 34, y2: 4, class: 'mc-lline ' + c })]);
      return hx('div', { class: 'mc-glegend' }, [
        hx('div', { class: 'mc-lg-t' }, [T('Legend'), hx('small', null, [T('node state')])]),
        hx('div', { class: 'mc-lg-st' }, [hx('span', null, [ring('g'), T('running')]), hx('span', null, [ring('a'), T('blocked')]), hx('span', null, [ring('r'), T('failed')])]),
        hx('div', { class: 'mc-lg-l' }, [line('rec'), T('recorded delegation')]), hx('div', { class: 'mc-lg-l' }, [line('str'), T('structure / project')]), hx('div', { class: 'mc-lg-l' }, [line('new'), T('new delegation (animated only this one)')])]);
    }

    // ---- view (pan / zoom) ---------------------------------------------------------------------------------------------------------------
    const clampK = (k) => Math.min(K_MAX, Math.max(K_MIN, k));
    function size() { const r = svg.getBoundingClientRect(); S.w = r.width; S.h = r.height; return r; }
    function applyView() {
      const v = S.view; view.setAttribute('transform', 'translate(' + num(v.x) + ' ' + num(v.y) + ') scale(' + Math.round(v.k * 10000) / 10000 + ')');
      // text keeps >= its base size ON SCREEN (12-13 px): below k 1 the world font grows by 1/k (quantised, so a zoom step rebuilds the labels only when needed)
      const g = Math.ceil(Math.min(2, Math.max(1, 1 / v.k)) * 10 - 1e-9) / 10;
      if (g !== S.gls) { S.gls = g; root.style.setProperty('--gls', String(g)); if (S.spec && S.lay) { drawNodes(); drawEdges(); } }
      const tiny = 12 * g * v.k < 10; if (tiny !== S.tiny) { S.tiny = tiny; if (S.spec && S.lay) lodPass(); } // text that would be under 10 px on screen is hidden (tooltip + aria-label stay) instead of shown tiny
      drawVp();
    }
    function zoomAt(f, cx, cy) { const v = S.view, k2 = clampK(v.k * f), r = k2 / v.k; v.x = cx - (cx - v.x) * r; v.y = cy - (cy - v.y) * r; v.k = k2; S.moved = true; applyView(); }
    function zoomBy(f, at) { size(); zoomAt(f, at ? at.x : S.w / 2, at ? at.y : S.h / 2); }
    function setView(v) { S.view = { x: Number(v.x) || 0, y: Number(v.y) || 0, k: clampK(Number(v.k) || 1) }; S.moved = true; S.hasView = true; applyView(); }
    // the graph may use the whole canvas: first without any reserve; the bottom reserve (legend / minimap / state bar) is only taken when an overlay would really cover a node
    function overlayHit(v) {
      const sr = svg.getBoundingClientRect(), boxes = [zoomCtl, mini, fbar, legend, opts.fullscreenButton === false ? null : bFull].filter(Boolean).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => ({ x0: r.left - sr.left - 6, x1: r.right - sr.left + 6, y0: r.top - sr.top - 6, y1: r.bottom - sr.top + 6 }));
      for (const n of S.spec.nodes) {
        const p = S.lay.pos[n.id]; if (!p || n.parent) continue; const x0 = (p.x - 24) * v.k + v.x, x1 = (p.x + p.w + 24) * v.k + v.x, y0 = p.y * v.k + v.y, y1 = (p.y + p.h) * v.k + v.y;
        if (boxes.some((o) => x0 < o.x1 && x1 > o.x0 && y0 < o.y1 && y1 > o.y0)) return true;
      }
      return false;
    }
    const reserve = () => (legend ? legend.offsetHeight + 4 : mini ? 112 : fbar ? 44 : 0);
    function adapt() { // re-flow tall columns / spare width for the current canvas (cached by topology; only while the user has not moved the view)
      if (!S.lay || !S.lay.raw || S.w < 10 || S.h < 10) return false;
      const L2 = Mdl.finishLayout(S.spec, S.lay.raw, { view: { w: S.w - 32, h: S.h - 32 - reserve() / 2 } }); if (L2.sig === S.lay.sig) return false;
      L2.engine = S.lay.engine; S.lay = L2; S.cache.set(S.key, L2); drawColumns(); drawNodes(); drawEdges(); drawMini(); return true;
    }
    function headerHit(v) {
      if (!bFull || opts.fullscreenButton === false || !S.lay.columns.length) return false; const sr = svg.getBoundingClientRect(), r = bFull.getBoundingClientRect(); if (!r.width) return false;
      const bx0 = r.left - sr.left - 8, bx1 = r.right - sr.left + 8, by0 = r.top - sr.top - 6, by1 = r.bottom - sr.top + 6, y = (S.lay.bounds.y + 14) * v.k + v.y, labels = new Map(S.spec.columns.map((c) => [c.id, c.label]));
      return S.lay.columns.some((c) => { const w = String(labels.get(c.id) || c.label).length * 9.4, cx = (c.x + c.w / 2) * v.k + v.x; return cx - w / 2 < bx1 && cx + w / 2 > bx0 && y - 14 < by1 && y + 4 > by0; });
    }
    function fit() {
      if (!S.lay) return; size(); syncMini(); if (S.w < 10 || S.h < 10) return; adapt(); const b = S.lay.bounds, p = 16;
      const calc = (res, rp) => { const H = S.h - 2 * p - res, W = S.w - 2 * p - (rp || 0), k = Math.min(1.25, Math.max(K_MIN, Math.min(W / b.w, H / b.h))); return { k, x: p + (W - b.w * k) / 2 - b.x * k, y: p + (H - b.h * k) / 2 - b.y * k }; };
      let res = 0, v = calc(0); if (overlayHit(v)) { res = reserve(); v = calc(res); }
      if (headerHit(v)) v = calc(res, 56); // column headers stay clear of the full-screen button (top right)
      S.view = v; S.hasView = true; S.fw = S.w; S.fh = S.h; applyView();
    }
    const toWorld = (sx, sy) => ({ x: (sx - S.view.x) / S.view.k, y: (sy - S.view.y) / S.view.k });
    function panTo(wx, wy) { size(); S.view.x = S.w / 2 - wx * S.view.k; S.view.y = S.h / 2 - wy * S.view.k; S.moved = true; applyView(); }

    const ptrs = new Map(); let drag = null, pinch = null;
    svg.addEventListener('wheel', (e) => {
      e.preventDefault(); const r = size();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01)), e.clientX - r.left, e.clientY - r.top);
      else { S.view.x -= e.deltaX; S.view.y -= e.deltaY; S.moved = true; applyView(); }
    }, { passive: false });
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button > 0) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) drag = { x: e.clientX, y: e.clientY, vx: S.view.x, vy: S.view.y, on: false };
      else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: S.view.k }; drag = null; }
    });
    svg.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && ptrs.size >= 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = size(); if (pinch.d > 0) { zoomAt(clampK(pinch.k * d / pinch.d) / S.view.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); } S.suppress = true; return; }
      if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on && Math.hypot(dx, dy) > 4) { drag.on = true; root.classList.add('mc-gdrag'); try { svg.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } }
      if (drag.on) { S.view.x = drag.vx + dx; S.view.y = drag.vy + dy; S.moved = true; S.suppress = true; applyView(); }
    });
    const endPtr = (e) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) { if (drag && drag.on) setTimeout(() => { S.suppress = false; }, 0); else S.suppress = false; drag = null; root.classList.remove('mc-gdrag'); } };
    svg.addEventListener('pointerup', endPtr); svg.addEventListener('pointercancel', endPtr);
    let gScale = 1; // Safari / WKWebView trackpad pinch
    svg.addEventListener('gesturestart', (e) => { e.preventDefault(); gScale = 1; });
    svg.addEventListener('gesturechange', (e) => { e.preventDefault(); const r = size(); zoomAt(e.scale / gScale, (e.clientX || r.left + r.width / 2) - r.left, (e.clientY || r.top + r.height / 2) - r.top); gScale = e.scale; });

    // ---- selection / click ---------------------------------------------------------------------------------------------------------------
    const nodeOf = (id) => (S.spec ? S.spec.nodes.find((n) => n.id === id) : null);
    function activate(id, toggle) {
      const n = nodeOf(id); if (!n) return; select(id); if (opts.onSelect) opts.onSelect(id, n);
      if (toggle && opts.onToggle && (n.kind === 'dept' || n.kind === 'division') && n.count > 0) opts.onToggle(id, n);
    }
    svg.addEventListener('click', (e) => {
      if (S.suppress) { S.suppress = false; return; }
      const el = e.target.closest && e.target.closest('.mc-node');
      if (!el) { if (S.sel) { select(null); if (opts.onSelect) opts.onSelect(null, null); } return; }
      activate(el.getAttribute('data-id'), true);
    });
    svg.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('.mc-node'); if (el) { S.focus = el.getAttribute('data-id'); rove(); ensureVisible(S.focus); } });
    function select(id) {
      S.sel = id || null;
      for (const [nid, el] of S.nodeEls) { const on = nid === S.sel; el.classList.toggle('is-sel', on); el.setAttribute('aria-pressed', on ? 'true' : 'false'); }
      for (const [, e] of S.edgeEls) e.el.classList.toggle('is-hot', !!S.sel && (e.from === S.sel || e.to === S.sel));
    }
    function rove() {
      const first = S.spec && S.spec.nodes.length ? S.spec.nodes[0].id : null, cur = S.nodeEls.has(S.focus) ? S.focus : (S.nodeEls.has(S.sel) ? S.sel : first);
      for (const [nid, el] of S.nodeEls) el.setAttribute('tabindex', nid === cur ? '0' : '-1');
    }
    function ensureVisible(id) {
      const p = S.lay && S.lay.pos[id]; if (!p) return; size(); if (S.w < 10) return; const m = 36, v = S.view;
      const x0 = p.x * v.k + v.x, x1 = (p.x + p.w) * v.k + v.x, y0 = p.y * v.k + v.y, y1 = (p.y + p.h) * v.k + v.y; let dx = 0, dy = 0;
      if (x0 < m) dx = m - x0; else if (x1 > S.w - m) dx = S.w - m - x1; if (y0 < m) dy = m - y0; else if (y1 > S.h - m) dy = S.h - m - y1;
      if (dx || dy) { v.x += dx; v.y += dy; applyView(); } // keeps the focused node in view; this is NOT a user move (a later refit on resize stays allowed)
    }
    function focusNode(id) { const el = S.nodeEls.get(id); if (!el) return; S.focus = id; rove(); el.focus({ preventScroll: true }); ensureVisible(id); }
    function spatial(fromId, dir) {
      const pos = S.lay.pos, a = pos[fromId]; if (!a) return null; const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }; let best = null, bs = Infinity;
      for (const n of S.spec.nodes) {
        if (n.id === fromId) continue; const p = pos[n.id]; if (!p) continue; const c = { x: p.x + p.w / 2, y: p.y + p.h / 2 }, dx = c.x - ac.x, dy = c.y - ac.y;
        const along = dir === 'R' ? dx : dir === 'L' ? -dx : dir === 'D' ? dy : -dy, perp = dir === 'R' || dir === 'L' ? Math.abs(dy) : Math.abs(dx);
        if (along < 4) continue; const s = along + 2.2 * perp; if (s < bs) { bs = s; best = n.id; }
      }
      return best;
    }
    root.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // browser / OS shortcuts (Cmd+F, Ctrl +/-/0 ...) stay untouched
      if (e.target.closest && e.target.closest('.mc-gbtn') && (e.key === 'Enter' || e.key === ' ')) return; // native button activation
      const n = e.target.closest && e.target.closest('.mc-node'), id = n ? n.getAttribute('data-id') : S.focus;
      const dirs = { ArrowRight: 'R', ArrowLeft: 'L', ArrowDown: 'D', ArrowUp: 'U' };
      if (dirs[e.key] && id && S.lay) { e.preventDefault(); const to = spatial(id, dirs[e.key]); if (to) focusNode(to); return; }
      if ((e.key === 'Home' || e.key === 'End') && S.spec && S.spec.nodes.length) { e.preventDefault(); focusNode(S.spec.nodes[e.key === 'Home' ? 0 : S.spec.nodes.length - 1].id); return; }
      if (e.key === 'Enter' && id) { e.preventDefault(); activate(id, true); return; }
      if (e.key === ' ' && id) { e.preventDefault(); activate(id, false); return; }
      if (e.key === 'Escape') { if (S.fs) { e.preventDefault(); e.stopPropagation(); toggleFullscreen(); return; } if (opts.onEscape) opts.onEscape(id || null); return; }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(1.25); } else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / 1.25); }
      else if (e.key === '0') { e.preventDefault(); S.moved = false; fit(); } else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFullscreen(); }
    });

    // ---- fullscreen ----------------------------------------------------------------------------------------------------------------------
    const fsEl = () => opts.fullscreenEl || root;
    const fsActive = () => document.fullscreenElement === fsEl() || S.fsCss;
    let inerted = [];
    function trap(on) { // CSS fullscreen fallback: everything outside the graph is inert (no Tab into the hidden page)
      for (const [el, was] of inerted) { if (!was) el.removeAttribute('inert'); } inerted = []; if (!on) return;
      for (let n = fsEl(); n && n !== document.body; n = n.parentElement) for (const sib of n.parentElement.children) if (sib !== n && !sib.hasAttribute('inert') && sib.tagName !== 'SCRIPT') { inerted.push([sib, false]); sib.setAttribute('inert', ''); }
    }
    function syncFs() { trap(S.fsCss); S.fs = fsActive(); root.classList.toggle('is-full', S.fs); const b = bFull.querySelector('svg'); if (b) bFull.replaceChildren(icon(S.fs ? ICON.exit : ICON.full, 16)); bFull.setAttribute('aria-label', S.fs ? T('Exit full screen') : T('Full screen')); bFull.setAttribute('title', bFull.getAttribute('aria-label')); setTimeout(() => { size(); if (!S.moved) fit(); }, 30); }
    function toggleFullscreen() {
      const el = fsEl();
      if (S.fsCss) { S.fsCss = false; el.classList.remove('mc-gfull'); syncFs(); return Promise.resolve(false); }
      if (document.fullscreenElement === el) return document.exitFullscreen().catch(() => {});
      const css = () => { S.fsCss = true; el.classList.add('mc-gfull'); syncFs(); return false; };
      if (document.fullscreenEnabled && el.requestFullscreen) { try { return Promise.resolve(el.requestFullscreen()).then(() => true).catch(css); } catch (_) { return Promise.resolve(css()); } }
      return Promise.resolve(css());
    }
    const onFsChange = () => syncFs(); document.addEventListener('fullscreenchange', onFsChange);
    const onDocKey = (e) => { if (e.key === 'Escape' && S.fsCss) { e.preventDefault(); toggleFullscreen(); } }; document.addEventListener('keydown', onDocKey);
    const syncMini = () => { if (mini) mini.hidden = S.w > 0 && S.w < 560; }; // narrow canvas (host drawer open): the minimap would cover nodes
    let ro = null; if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => { size(); syncMini(); const ch = Math.abs(S.w - S.fw) > 2 || Math.abs(S.h - S.fh) > 2; // compared with the size of the last fit (other code measures the canvas too)
      if (S.lay && (!S.hasView || (!S.moved && ch))) fit(); else if (S.lay && ch && S.moved && S.sel) { S.fw = S.w; S.fh = S.h; ensureVisible(S.sel); drawVp(); } else drawVp(); }); ro.observe(svg); }

    // ---- minimap -------------------------------------------------------------------------------------------------------------------------
    function drawMini() {
      if (!mini || !S.lay) return; const b = S.lay.bounds; mmSvg.setAttribute('viewBox', [num(b.x), num(b.y), num(b.w), num(b.h)].join(' ')); mmNodes.replaceChildren();
      for (const n of S.spec.nodes) { const p = S.lay.pos[n.id]; if (!p || n.parent) continue; mmNodes.append(sv('rect', { x: num(p.x + p.w / 2 - 14), y: num(p.y + (n.cy || 0) - 14), width: n.box ? p.w : 28, height: n.box ? p.h : 28, rx: 4, class: 'mc-mmn s-' + (n.state || 'NONE') })); }
      drawVp();
    }
    function drawVp() {
      if (!mini || !S.lay) return; size(); const v = S.view; if (S.w < 10) return;
      mmVp.setAttribute('x', num(-v.x / v.k)); mmVp.setAttribute('y', num(-v.y / v.k)); mmVp.setAttribute('width', num(S.w / v.k)); mmVp.setAttribute('height', num(S.h / v.k));
    }
    function miniTo(e) {
      const r = mmSvg.getBoundingClientRect(), b = S.lay.bounds, s = Math.min(r.width / b.w, r.height / b.h), ox = (r.width - b.w * s) / 2, oy = (r.height - b.h * s) / 2;
      panTo(b.x + (e.clientX - r.left - ox) / s, b.y + (e.clientY - r.top - oy) / s);
    }
    if (mini) { let md = false; mini.addEventListener('pointerdown', (e) => { if (!S.lay) return; md = true; try { mini.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } miniTo(e); }); mini.addEventListener('pointermove', (e) => { if (md && S.lay) miniTo(e); }); const up = () => { md = false; }; mini.addEventListener('pointerup', up); mini.addEventListener('pointercancel', up); }

    // ---- drawing -------------------------------------------------------------------------------------------------------------------------
    const labelY = (n, g) => n.cy + (n.kind === 'ceo' ? 62 : n.kind === 'owner' || n.kind === 'advisor' ? 38 : n.kind === 'team' ? 42 : 46) + ((g || 1) - 1) * 13;
    const LCH = 7.9; // generous average glyph width (px per char at font-size 13) for the label overlap estimate
    const subMax = (n, g) => Math.max(6, Math.floor((n.w + (n.kind === 'team' ? 90 : n.kind === 'run' ? 110 : 20)) / (7.3 * (g || 1)))); // the second line may use the node width + a little of the gap; longer text ends with an ellipsis (full text in the tooltip)
    const subText = (n, g) => { const s0 = String(n.sub || ''), m = subMax(n, g); if (s0.length <= m) return s0; const seg = s0.split(' · ')[0]; return seg.length <= m ? seg : trunc(seg, m); }; // too long: the first part ("11 agentov"), the full text stays in the tooltip
    // solid canvas-coloured plate behind every name / second line, measured (getBBox, estimate while hidden): an edge never shows through text
    function addPlates(el) {
      for (const r of [...el.querySelectorAll('.mc-lbg')]) r.remove();
      for (const t of [...el.querySelectorAll('.mc-nlabel,.mc-nsub')]) {
        const sub = t.classList.contains('mc-nsub'); let x, y, w, h;
        try { const b = t.getBBox(); if (b.width > 0) { x = b.x; y = b.y; w = b.width; h = b.height; } } catch (_) { /* hidden */ }
        if (w === undefined) { w = t.textContent.length * (sub ? 7.3 : 7.8) * S.gls; h = (sub ? 13 : 15) * S.gls; x = Number(t.getAttribute('x')) - (t.getAttribute('text-anchor') === 'middle' ? w / 2 : 0); y = Number(t.getAttribute('y')) - h * 0.8; }
        t.parentNode.insertBefore(sv('rect', { class: 'mc-lbg ' + (sub ? 's' : 'l'), x: num(x - 4), y: num(y - 1), width: num(w + 8), height: num(h + 2), rx: 3 }), t);
      }
    }
    function buildNode(n, el) {
      const kids = [], cx = n.w / 2, cy = n.cy; kids.push(sv('rect', { class: 'mc-hit', x: 0, y: 0, width: n.w, height: n.h }));
      const glyph = (sc, dim, x, y) => sv('g', { class: 'mc-glyph' + (dim ? ' dim' : ''), transform: 'translate(' + num(x - 12 * sc) + ' ' + num(y - 12 * sc) + ') scale(' + sc + ')' }, glyphFor(n).map((d) => sv('path', { d })));
      const badge = (bx, by) => {
        if (!n.badge) return null; const b = n.badge;
        return sv('g', { class: 'mc-badge ' + b.tone, transform: S.gls > 1 ? 'translate(' + bx + ' ' + by + ') scale(' + S.gls + ') translate(' + (-bx) + ' ' + (-by) + ')' : null }, [sv('circle', { cx: bx, cy: by, r: 9 }), b.glyph === 'wait' ? sv('g', { class: 'mc-badgeg', transform: 'translate(' + (bx - 6) + ' ' + (by - 6) + ') scale(.5)' }, ICON.wait.map((d) => sv('path', { d }))) : sv('text', { x: bx, y: by + 4, 'text-anchor': 'middle' }, [document.createTextNode(b.text)])]);
      };
      if (n.parent) { // row inside an expanded department card
        kids.push(sv('rect', { class: 'mc-rowbg', x: 0, y: 0, width: n.w, height: n.h, rx: 8 }), sv('polygon', { class: 'mc-nf mc-nb', points: hexPts(22, 23, 17) }), glyph(0.58, false, 22, 23),
          sv('text', { class: 'mc-nlabel', x: 48, y: 20 }, [document.createTextNode(trunc(n.label, 22))]), sv('text', { class: 'mc-nsub' + (n.subTone ? ' ' + n.subTone : ''), x: 48, y: 36 }, [document.createTextNode(trunc(n.sub, 26))]));
        const b = badge(34, 11); if (b) kids.push(b);
      } else if (n.box) { // expanded department card
        kids.push(sv('rect', { class: 'mc-ncard', x: 0, y: 0, width: n.w, height: n.h, rx: 12 }), sv('polygon', { class: 'mc-nf mc-nb', points: hexPts(30, 30, 19) }), sv('text', { class: 'mc-ncount', x: 30, y: 36, 'text-anchor': 'middle' }, [document.createTextNode(String(n.count))]),
          sv('text', { class: 'mc-nlabel', x: 58, y: 28 }, [document.createTextNode(trunc(n.label, 21))]), sv('text', { class: 'mc-nsub' + (n.subTone ? ' ' + n.subTone : ''), x: 58, y: 46 }, [document.createTextNode(trunc(n.sub, 26))]),
          sv('g', { class: 'mc-chev', transform: 'translate(' + (n.w - 30) + ' 18) scale(.75)' }, ICON.chev.map((d) => sv('path', { d, transform: 'rotate(180 12 12)' }))));
        const b = badge(46, 13); if (b) kids.push(b);
      } else {
        kids.push(n.kind === 'ceo' ? sv('circle', { class: 'mc-selring', cx, cy, r: 52 }) : n.kind === 'owner' || n.kind === 'advisor' ? sv('circle', { class: 'mc-selring', cx, cy, r: 29 }) : sv('polygon', { class: 'mc-selring', points: hexPts(cx, cy, n.kind === 'team' ? 31 : 34) })); // selection ring (dashed, like the concept)
        if (n.kind === 'owner' || n.kind === 'advisor') kids.push(sv('circle', { class: 'mc-nf ' + (n.kind === 'advisor' ? 'mc-vadv' : 'mc-vown'), cx, cy, r: 22 }), glyph(0.67, true, cx, cy));
        else if (n.kind === 'ceo') kids.push(sv('circle', { class: 'mc-ceoh', cx, cy, r: 46 }), sv('circle', { class: 'mc-nb', cx, cy, r: 36 }), sv('circle', { class: 'mc-nf', cx, cy, r: 31 }), glyph(1.08, false, cx, cy));
        else if (n.kind === 'team') kids.push(sv('polygon', { class: 'mc-vnode', points: hexPts(cx, cy, 24) }), glyph(0.67, true, cx, cy));
        else { kids.push(sv('polygon', { class: 'mc-nf mc-nb', points: hexPts(cx, cy, 27) }));
          if (n.glyph === 'count') kids.push(sv('text', { class: 'mc-ncount', x: cx, y: cy + 6, 'text-anchor': 'middle' }, [document.createTextNode(String(n.count))])); else kids.push(glyph(0.75, false, cx, cy)); }
        if (n.kind !== 'owner') { const bb = badge(cx + 23, cy - 21); if (bb) kids.push(bb); }
        const ly = labelY(n, S.gls), max = Math.floor((n.w - 4) / 7.4);
        kids.push(sv('text', { class: 'mc-nlabel', x: cx, y: ly, 'text-anchor': 'middle' }, [document.createTextNode(trunc(n.label, max))]));
        if (n.sub) kids.push(sv('text', { class: 'mc-nsub' + (n.subTone ? ' ' + n.subTone : ''), x: cx, y: ly + 16 + (S.gls - 1) * 12, 'text-anchor': 'middle' }, [document.createTextNode(subText(n, S.gls))]));
      }
      el.replaceChildren(sv('title', {}, [document.createTextNode(n.a11yLabel || n.label)]), ...kids); // native tooltip: a label hidden by the overlap pass stays readable
      addPlates(el);
    }
    const nodeSig = (n, p) => [n.kind, n.state, n.label, n.sub, n.subTone, n.count, n.expanded ? 1 : 0, n.w, n.h, n.badge ? n.badge.tone + n.badge.text + n.badge.glyph : '', n.a11yLabel, S.gls, p ? num(p.x) + ',' + num(p.y) : ''].join('|');
    function drawNodes() {
      const seen = new Set();
      for (const n of S.spec.nodes) {
        const p = S.lay.pos[n.id]; if (!p) continue; seen.add(n.id);
        let el = S.nodeEls.get(n.id);
        if (!el) { el = sv('g', { class: 'mc-node', 'data-id': n.id, role: 'button', tabindex: '-1', 'aria-pressed': 'false' }); gNodes.append(el); S.nodeEls.set(n.id, el); el.__sig = ''; }
        const sig = nodeSig(n, p);
        if (el.__sig !== sig) {
          el.__sig = sig; el.setAttribute('class', 'mc-node k-' + n.kind + ' s-' + (n.state || 'NONE') + (n.parent ? ' mc-nrow' : '') + (n.expanded ? ' is-open' : '') + (S.sel === n.id ? ' is-sel' : '') + (S.hl && !Mdl.matches(n, S.hl) ? ' is-dim' : ''));
          el.setAttribute('transform', 'translate(' + num(p.x) + ' ' + num(p.y) + ')'); el.setAttribute('aria-label', n.a11yLabel || n.label);
          if (n.kind === 'dept' || n.kind === 'division') el.setAttribute('aria-expanded', n.expanded ? 'true' : 'false'); else el.removeAttribute('aria-expanded');
          buildNode(n, el);
        }
      }
      for (const [id, el] of [...S.nodeEls]) if (!seen.has(id)) {
        if (el.contains(document.activeElement)) { const gone = S.spec.nodes.find((x) => x.id === id), tgt = (gone && gone.parent && seen.has(gone.parent) && gone.parent) || [...seen][0]; S.focus = tgt || null; if (tgt && S.nodeEls.get(tgt)) { rove(); S.nodeEls.get(tgt).focus({ preventScroll: true }); } } // focus never falls back to <body>
        el.remove(); S.nodeEls.delete(id);
      }
      // keep spec order in the DOM (cards under their rows)
      let prev = null; for (const n of S.spec.nodes) { const el = S.nodeEls.get(n.id); if (!el) continue; if (prev ? prev.nextSibling !== el : gNodes.firstChild !== el) gNodes.insertBefore(el, prev ? prev.nextSibling : gNodes.firstChild); prev = el; }
      select(S.sel); rove(); lodPass();
    }
    // label level of detail: a name stays visible unless it really collides with another label / hex (then the second line goes first, then the name; tooltip + aria-label remain)
    function nodeBoxes() { // world boxes of every node's hex, name and second line (label estimate, shared by lodPass and the edge pill placement)
      const g = S.gls, it = [];
      for (const n of S.spec.nodes) {
        const p = S.lay.pos[n.id]; if (!p || n.parent || n.box) continue; const cx = p.x + n.w / 2, ly = p.y + labelY(n, g), ls = Math.min(String(n.label).length, Math.floor((n.w - 4) / 7.4)), ss = n.sub ? subText(n, g).length : 0, sy = ly + 16 + (g - 1) * 12;
        it.push({ id: n.id, cx, ls, ly, hex: { x0: cx - 28, x1: cx + 28, y0: p.y + n.cy - 28, y1: p.y + n.cy + 28 }, l: { x0: cx - ls * LCH * g / 2, x1: cx + ls * LCH * g / 2, y0: ly - 11 * g, y1: ly + 3 * g }, s: ss ? { x0: cx - ss * 7.3 * g / 2, x1: cx + ss * 7.3 * g / 2, y0: sy - 10 * g, y1: sy + 3 * g } : null });
      }
      return it;
    }
    function lodPass() { // a name is never dropped: the second line goes first, then the name is shortened (ellipsis) until it no longer collides; only text under 10 px on screen is hidden
      if (!S.spec || !S.lay) return; const g = S.gls, it = nodeBoxes().filter((x) => S.nodeEls.has(x.id)), nodeBy = new Map(S.spec.nodes.map((n) => [n.id, n]));
      const hit = (a, b) => a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0, noSub = new Set(), noLab = new Set();
      for (const a of it) for (const b of it) { if (a === b) continue; if (hit(a.s, b.l) || hit(a.s, b.s) || hit(a.s, b.hex)) noSub.add(a.id); }
      for (const a of it) {
        const mk = (l) => ({ x0: a.cx - l * LCH * g / 2, x1: a.cx + l * LCH * g / 2, y0: a.l.y0, y1: a.l.y1 }), clash = (l) => { const bx = mk(l); return it.some((b) => b !== a && (hit(bx, b.hex) || hit(bx, b.l))); };
        let L = a.ls; while (L > 6 && clash(L)) L = Math.max(6, Math.floor(L * 0.85));
        if (L < a.ls) { a.l = mk(L); noSub.add(a.id); }
        const el = S.nodeEls.get(a.id), n = nodeBy.get(a.id), lab = el.querySelector('.mc-nlabel'), txt = trunc(n.label, L);
        if (lab && lab.textContent !== txt) { lab.textContent = txt; addPlates(el); }
      }
      if (S.tiny) for (const a of it) noLab.add(a.id);
      for (const id of noLab) noSub.add(id); // never a second line without its name
      for (const a of it) { const el = S.nodeEls.get(a.id); el.classList.toggle('mc-nosub', noSub.has(a.id)); el.classList.toggle('mc-nolabel', noLab.has(a.id)); }
    }
    function anchor(n, p, side) { return n.box || n.parent ? { x: side === 'out' ? p.x + p.w : p.x, y: p.y + n.cy } : { x: p.x + p.w / 2 + (side === 'out' ? n.r : -n.r), y: p.y + n.cy }; }
    function rounded(pts, r) { // polyline with rounded corners
      const q = pts.filter((p, i) => !i || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y); let d = 'M' + num(q[0].x) + ' ' + num(q[0].y);
      for (let i = 1; i < q.length - 1; i++) {
        const a = q[i - 1], b = q[i], c = q[i + 1], l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(c.x - b.x, c.y - b.y), rr = Math.min(r, l1 / 2, l2 / 2);
        if (!rr || (a.x === c.x && b.x === a.x) || (a.y === c.y && b.y === a.y)) { d += 'L' + num(b.x) + ' ' + num(b.y); continue; }
        d += 'L' + num(b.x + (a.x - b.x) / l1 * rr) + ' ' + num(b.y + (a.y - b.y) / l1 * rr) + 'Q' + num(b.x) + ' ' + num(b.y) + ' ' + num(b.x + (c.x - b.x) / l2 * rr) + ' ' + num(b.y + (c.y - b.y) / l2 * rr);
      }
      return d + 'L' + num(q[q.length - 1].x) + ' ' + num(q[q.length - 1].y);
    }
    // Organisation: channel routing - verticals only in the gaps between columns; a horizontal run across columns in between uses the nearest free lane (never through a node / label)
    function orgPath(A, B, a, b) {
      const L = S.lay, V = L.vcols || L.columns, pa = L.pos[A.id], pb = L.pos[B.id], ca = pa && pa.vc !== undefined ? pa.vc : A.column, cb = pb && pb.vc !== undefined ? pb.vc : B.column; // sub-columns of a wrapped column count as columns
      if (cb <= ca || !V[ca] || !V[cb]) return rounded([a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, b], 8);
      const gapAfter = V[ca + 1] ? V[ca + 1].x - (V[ca].x + V[ca].w) : 96, gapBefore = V[cb].x - (V[cb - 1].x + V[cb - 1].w);
      const t1 = V[ca].x + V[ca].w + gapAfter / 2, t2 = V[cb].x - gapBefore / 2;
      if (cb === ca + 1) return rounded([a, { x: t1, y: a.y }, { x: t1, y: b.y }, b], 8);
      const boxes = S.spec.nodes.filter((n) => !n.parent && S.lay.pos[n.id] && S.lay.pos[n.id].vc > ca && S.lay.pos[n.id].vc < cb).map((n) => S.lay.pos[n.id]);
      const ivs = boxes.map((p) => [p.y - 3, p.y + p.h + 3]).sort((x, y) => x[0] - y[0]), merged = [];
      for (const v of ivs) { const l = merged[merged.length - 1]; if (l && v[0] <= l[1]) l[1] = Math.max(l[1], v[1]); else merged.push(v.slice()); }
      let ly = b.y; if (merged.some((v) => b.y >= v[0] && b.y <= v[1])) { // the straight run would cross a node: take the nearest free lane between two nodes of the columns in between
        const lanes = []; for (let k = 1; k < merged.length; k++) if (merged[k][0] - merged[k - 1][1] >= 6) lanes.push((merged[k][0] + merged[k - 1][1]) / 2);
        if (lanes.length) ly = lanes.sort((x, y) => Math.abs(x - b.y) - Math.abs(y - b.y))[0];
      }
      return rounded([a, { x: t1, y: a.y }, { x: t1, y: ly }, { x: t2, y: ly }, { x: t2, y: b.y }, b], 8);
    }
    function edgePath(a, b, k, A, B) {
      if (k === 'live') { const dx = Math.max(24, (b.x - a.x) * 0.5); return 'M' + num(a.x) + ' ' + num(a.y) + 'C' + num(a.x + dx) + ' ' + num(a.y) + ' ' + num(b.x - dx) + ' ' + num(b.y) + ' ' + num(b.x) + ' ' + num(b.y); }
      return orgPath(A, B, a, b);
    }
    function pill(cx, cy, text, cls) {
      const g = S.gls, w = Math.max(30, text.length * 7.6 + 16);
      return sv('g', { class: 'mc-epill' + (cls ? ' ' + cls : ''), transform: 'translate(' + num(cx) + ' ' + num(cy) + ')' + (g > 1 ? ' scale(' + g + ')' : '') }, [sv('rect', { x: num(-w / 2), y: -11, width: num(w), height: 22, rx: 11 }), sv('text', { x: 0, y: 4.5, 'text-anchor': 'middle' }, [document.createTextNode(text)])]);
    }
    function drawEdges() {
      const boxes = nodeBoxes(), placed = [], hitB = (a, b) => a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      const pillBox = (x, y, text) => { const g = S.gls, w = Math.max(30, text.length * 7.6 + 16) * g, h = 22 * g; return { x0: x - w / 2 - 2, x1: x + w / 2 + 2, y0: y - h / 2 - 2, y1: y + h / 2 + 2 }; };
      const clash = (r) => boxes.filter((b) => hitB(r, b.hex) + hitB(r, b.l) + hitB(r, b.s) > 0).length + placed.filter((q) => hitB(r, q)).length;
      const pos = S.lay.pos, byId = new Map(S.spec.nodes.map((n) => [n.id, n])), seen = new Set(), flashId = S.flash;
      const one = (e, layer, over) => {
        const A = byId.get(e.from), B = byId.get(e.to), pa = pos[e.from], pb = pos[e.to]; if (!A || !B || !pa || !pb) return;
        const key = (over ? 'o:' : 'e:') + e.id; seen.add(key); let rec = S.edgeEls.get(key);
        if (!rec) { rec = { el: sv('g', { class: 'mc-edge' }), from: e.from, to: e.to, sig: '' }; layer.append(rec.el); S.edgeEls.set(key, rec); }
        let d, midx, midy;
        if (e.kind === 'advisor' || A.kind === 'owner') { const x = pa.x + pa.w / 2, y1 = pa.y + pa.h - 4, y2 = B.kind === 'advisor' ? pb.y + B.cy - 22 : pb.y + B.cy - 46; d = 'M' + num(x) + ' ' + num(y1) + 'V' + num(y2); midx = x; midy = e.kind === 'advisor' ? Math.max((y1 + y2) / 2, y2 - 18 * S.gls) : (y1 + y2) / 2; } // advisor pill sits just above the advisor, clear of the CEO's second line
        else { const a = anchor(A, pa, 'out'), b = anchor(B, pb, 'in'); d = edgePath(a, b, S.spec.kind, A, B); midx = (a.x + b.x) / 2; midy = (a.y + b.y) / 2; if (S.spec.kind === 'live' && e.count > 0) { // live count pill: near the target end of the curve; the first position that touches no hex / name / other pill wins (else the least crowded one)
            const dx = Math.max(24, (b.x - a.x) * 0.5), at = (t) => { const u = 1 - t, bz = (p0, p1, p2, p3) => u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3; return { x: bz(a.x, a.x + dx, b.x - dx, b.x), y: bz(a.y, a.y, b.y, b.y) }; };
            let best = null; for (const off of [0, -1, 1]) { for (const t of [0.78, 0.7, 0.62, 0.86, 0.54, 0.46, 0.38, 0.9]) { const c0 = at(t), c = { x: c0.x, y: c0.y + off * 24 * S.gls }, n0 = clash(pillBox(c.x, c.y, e.count + '×')); if (!best || n0 < best.n) best = { n: n0, c }; if (!n0) break; } if (best.n === 0) break; }
            midx = best.c.x; midy = best.c.y; placed.push(pillBox(midx, midy, e.count + '×')); } }
        const lbl = e.kind === 'advisor' ? (e.plain ? '' : T('advises')) : e.count > 0 ? e.count + '×' : '';
        const sig = [d, e.kind, lbl, S.gls, num(midx), num(midy), e.id === flashId ? 'n' : ''].join('|');
        if (rec.sig !== sig) {
          rec.sig = sig; rec.from = e.from; rec.to = e.to; rec.el.setAttribute('class', 'mc-edge k-' + e.kind + (e.id === flashId ? ' is-new' : '') + (S.hl ? ' is-dim' : ''));
          const w = e.kind === 'recorded' ? Math.round((1.3 + Math.min(1.6, Math.log2(e.count + 1) * 0.35)) * 100) / 100 : 1.3;
          rec.el.replaceChildren(sv('path', { class: 'mc-epath', d, 'stroke-width': w }), ...(lbl ? [pill(midx, midy, lbl, e.kind === 'advisor' ? 'adv' : '')] : []));
        }
      };
      for (const e of S.spec.edges) one(e, gEdges, false); for (const e of S.spec.overlays) one(e, gOver, true);
      for (const [k, rec] of [...S.edgeEls]) if (!seen.has(k)) { rec.el.remove(); S.edgeEls.delete(k); }
      select(S.sel);
    }
    function drawColumns() {
      gCols.replaceChildren(); const b = S.lay.bounds, y = b.y + 14;
      const labels = new Map(S.spec.columns.map((c) => [c.id, c.label])); for (const c of S.lay.columns) { gCols.append(sv('text', { class: 'mc-colh', x: num(c.x + c.w / 2), y: num(y), 'text-anchor': 'middle' }, [document.createTextNode(labels.get(c.id) || c.label)])); }
      if (S.lay.columns.length) gCols.append(sv('line', { class: 'mc-colline', x1: num(b.x + 8), x2: num(b.x + b.w - 8), y1: num(y + 14), y2: num(y + 14) }));
    }
    function drawBar() {
      if (!fbar) return; const st = S.spec.stats, bs = st.byState, idle = bs.IDLE + bs.NEVER, blocked = bs.BLOCKED + bs.WAITING;
      const chip = (cls, label, n) => hx('span', { class: 'mc-fchip ' + cls }, [hx('i', { 'aria-hidden': 'true' }), hx('span', { class: 'lb' }, [label]), hx('b', null, [String(n)])]);
      fbar.replaceChildren(chip('g', T('running'), bs.RUNNING), chip('n', T('idle'), idle), chip('r', T('failed'), bs.FAILED), chip('a', T('blocked'), blocked), hx('span', { class: 'mc-fshown' }, [fmt(T('{0} of {1} shown'), st.shown, st.total)]));
    }
    function flashEdge(id) {
      if (!id || reduced() || S.animated.has(id)) return; if (S.animated.size > 200) S.animated.clear(); S.animated.add(id); S.flash = id; if (S.lay) drawEdges(); clearTimeout(S.flashT);
      S.flashT = setTimeout(() => { S.flash = null; if (S.lay && !S.dead) drawEdges(); }, 4000);
    }

    // ---- setData -------------------------------------------------------------------------------------------------------------------------
    async function layoutFor(spec) {
      const key = Mdl.topologyKey(spec); if (S.cache.has(key)) return { lay: S.cache.get(key), key, relayout: false };
      let lay = null, engine = 'fallback';
      if (hasElk() && !opts.forceFallback) { try { lay = await elkLayout(spec); engine = 'elk'; } catch (e) { lay = null; } }
      if (!lay) lay = Mdl.fallbackLayout(spec);
      lay.engine = engine; if (S.cache.size > 12) S.cache.delete(S.cache.keys().next().value); S.cache.set(key, lay); return { lay, key, relayout: true };
    }
    async function setData(spec) {
      if (S.dead) return null; const seq = ++S.seq, t0 = performance.now(); const r = await layoutFor(spec); if (seq !== S.seq || S.dead) return null;
      const topoChanged = r.key !== S.key; S.spec = spec; S.lay = r.lay; S.key = r.key;
      if (r.lay.engine === 'fallback') { note.textContent = T('Simplified layout - the layout engine is not available.'); note.hidden = false; } else note.hidden = true;
      drawColumns(); drawNodes(); drawEdges(); drawBar(); drawMini();
      const msg = fmt(T('{0} of {1} shown'), spec.stats.shown, spec.stats.total); if (status.textContent !== msg) status.textContent = msg;
      if (!S.hasView || (topoChanged && !S.moved)) fit(); else drawVp();
      const nw = spec.edges.find((e) => e.isNew); if (nw) flashEdge(nw.id);
      if (S.focus && !S.nodeEls.has(S.focus)) S.focus = null;
      return { engine: r.lay.engine, ms: Math.round((performance.now() - t0) * 10) / 10, relayout: r.relayout };
    }
    function highlight(q) { S.hl = String(q || '').trim(); if (!S.spec) return; for (const n of S.spec.nodes) { const el = S.nodeEls.get(n.id); if (el) el.classList.toggle('is-dim', !!S.hl && !Mdl.matches(n, S.hl)); } for (const [, rec] of S.edgeEls) rec.el.classList.toggle('is-dim', !!S.hl); }
    function destroy() { S.dead = true; ro && ro.disconnect(); document.removeEventListener('fullscreenchange', onFsChange); document.removeEventListener('keydown', onDocKey); clearTimeout(S.flashT); if (S.fsCss) fsEl().classList.remove('mc-gfull'); root.remove(); }
    applyView();
    return { setData, select, getSelected: () => S.sel, focusNode, highlight, fit: () => { S.moved = false; fit(); }, zoomBy, setView, getView: () => ({ x: S.view.x, y: S.view.y, k: S.view.k }), toggleFullscreen, isFullscreen: () => S.fs, flashEdge, getLayout: () => (S.lay ? { pos: S.lay.pos, bounds: S.lay.bounds, columns: S.lay.columns, engine: S.lay.engine } : null), root, destroy };
  }
  window.AIH_GRAPH = { create, selfTest, version: 1 };
})();
