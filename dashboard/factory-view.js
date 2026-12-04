// Control Center tab "Factory" (Extension 4 / P1d, Mission Control style): products, phase, the two readiness labels, blockers, approvals, artifacts, tokens.
// Always in the sidebar (Mission Control v2 / WP-D2): with no product the page shows an honest empty state, never made-up numbers. Read-only: data from GET /api/agents/factory and /factory-product.
// Safety: every text from the data is placed with text nodes through h() (no HTML strings). Simple mode = cards + plain words; evidence, team, environment and history
// are shown only in advanced mode ("Pre pokročilých"). Scope honesty: "code verified" is NOT "ready for handover" and neither means a finished, tested real app.
(function () {
  'use strict';
  const T = (s) => { const d = window.AIH_I18N; return (d && Object.hasOwn(d, s) && d[s]) || s; };
  const TF = (key, ...a) => T(key).replace(/\{(\d)\}/g, (_, i) => a[Number(i)]);
  const SKL = window.AIH_LANG === 'sk';
  const LOCALE = SKL ? 'sk-SK' : undefined;
  const TP = (one, many, n, ...a) => {
    const fill = (s) => s.replace(/\{(\d)\}/g, (_, i) => [n, ...a][Number(i)]);
    const d = window.AIH_I18N;
    if (SKL && d && typeof d[many] === 'string' && d[many].includes('|')) { const [f1, f2, f5] = d[many].split('|'); return fill(n === 1 ? f1 : n >= 2 && n <= 4 ? f2 : f5); }
    return fill(n === 1 ? one : many);
  };
  const NA = '—'; // never 0 for "no data" (AC-14)
  const host = () => window.AIH_HOST || { tokenMeta: 'aih-token', tokenHeader: 'X-AIH-Token' };
  const token = () => (document.querySelector('meta[name="' + host().tokenMeta + '"]') || {}).content || '';
  const h = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'disabled' || k === 'type' || k === 'title') n[k] = v; else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const ico = (n, c) => (window.AIH_ICON ? window.AIH_ICON(n, c) : document.createTextNode(''));
  const SVGNS = 'http://www.w3.org/2000/svg';
  const lockIcon = () => { // no lock in icons.js: built with createElementNS (text-free, CSP-safe)
    const n = document.createElementNS(SVGNS, 'svg'); n.setAttribute('class', 'ic'); n.setAttribute('viewBox', '0 0 24 24'); n.setAttribute('width', '14'); n.setAttribute('height', '14'); n.setAttribute('fill', 'none'); n.setAttribute('stroke', 'currentColor'); n.setAttribute('stroke-width', '1.8'); n.setAttribute('stroke-linecap', 'round'); n.setAttribute('stroke-linejoin', 'round'); n.setAttribute('aria-hidden', 'true');
    const r = document.createElementNS(SVGNS, 'rect'); for (const [k, v] of [['x', '3'], ['y', '11'], ['width', '18'], ['height', '11'], ['rx', '2']]) r.setAttribute(k, v);
    const pa = document.createElementNS(SVGNS, 'path'); pa.setAttribute('d', 'M7 11V7a5 5 0 0 1 10 0v4'); n.append(r, pa); return n;
  };
  const expert = () => !!(window.AIH_AGENTI && window.AIH_AGENTI.expert());

  // ---- words. Gate labels are literal T() calls so the Slovak completeness test sees them.
  const GATE = { requirements: T('Requirements'), architecture: T('Architecture'), environment: T('Environment'), build: T('Build'), 'unit-tests': T('Tests'), 'code-review': T('Code review'), docs: T('Documentation'), security: T('Security'),
    'visual-qa': T('Check of the real app'), 'design-review': T('Design review'), 'design-direction': T('Design direction'), accessibility: T('Accessibility'), 'design-quality': T('Design quality'), package: T('Package'), checksums: T('Checksums'), release: T('Release approval'), sbom: T('Software bill of materials'), licences: T('Licences'), rollback: T('Rollback plan'), handover: T('Handover'), signing: T('Signing') };
  const gateName = (g) => GATE[g] || String(g || '');
  const ST = { PASS: [T('Passed'), 'ok', 'okc'], STALE: [T('Out of date'), 'wa', 'warn'], FAIL: [T('Failed'), 'er', 'xc'], BLOCKED: [T('Blocked'), 'er', 'xc'], MISSING: [T('No result yet'), 'ln', 'circ'], UNVERIFIED: [T('Not verified'), 'wa', 'warn'], NA: [T('Not needed'), 'ln', 'circ'] };
  const stOf = (s) => ST[s] || [String(s || NA), 'ln', 'circ'];
  const PHASES = [[['new', 'design', 'planning', 'discovery'], T('Design')], [['build', 'development', 'implementation'], T('Development')], [['verification', 'testing', 'qa', 'review'], T('Verification')], [['delivery', 'release', 'handover'], T('Handover phase')], [['maintenance', 'operation', 'operations'], T('Operation')]];
  const PHASE_NAME = { new: T('New'), design: T('Design'), planning: T('Planning'), build: T('Development'), development: T('Development'), implementation: T('Development'), verification: T('Verification'), testing: T('Verification'), delivery: T('Handover phase'), release: T('Handover phase'), maintenance: T('Operation') };
  const phaseIdx = (p) => PHASES.findIndex((x) => x[0].includes(p));
  const phaseName = (p) => PHASE_NAME[p] || String(p || NA);
  const TARGET = { windows: 'Windows', android: 'Android', ios: 'iOS', macos: 'macOS', web: 'Web', backend: T('Backend'), m365: 'SharePoint / M365', 'cross-platform': T('Cross-platform'), database: T('Database'), ai: 'AI' };
  const platformOf = (c) => ((c.targets || []).map((t) => TARGET[t] || t).join(', ')) || NA;
  const KIND = { plan: T('Plan'), design: T('Design'), acceptance: T('Acceptance'), release: T('Release'), signing: T('Signing'), production: T('Production') };

  const nf = (v, d) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: d == null ? 0 : d }).format(v);
  const fmtTok = (v) => { if (typeof v !== 'number' || !isFinite(v)) return NA; if (v >= 1e6) return nf(v / 1e6, 1) + (SKL ? ' mil.' : ' M'); if (v >= 1e3) return nf(v / 1e3, v >= 1e5 ? 0 : 1) + (SKL ? ' tis.' : ' k'); return String(v); };
  const fmtBytes = (b) => { if (typeof b !== 'number' || !isFinite(b)) return NA; if (b >= 1048576) return nf(b / 1048576, 1) + ' MB'; if (b >= 1024) return nf(b / 1024, 1) + ' kB'; return b + ' B'; };
  const fmtDur = (ms) => { if (typeof ms !== 'number' || !isFinite(ms)) return NA; const s = Math.round(ms / 1000); return s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s' : s + ' s'; };
  const fmtWhen = (iso) => { const t = Date.parse(iso); if (isNaN(t)) return NA; return new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
  const shortSha = (s) => (s ? s.slice(0, 6) + '…' + s.slice(-4) : NA);

  // chips: an icon AND a word (never colour only)
  const chip = (text, cls, icon) => h('span', { class: 'mc-chip ' + (cls || '') }, icon ? ico(icon) : null, text);
  const stChip = (status) => { const [t, c, i] = stOf(status); return chip(t, c, i); };

  // the reasons a product is not ready, in plain words: "Build: <text>" (the text comes from the server in the UI language)
  const hard = (b) => b.status === 'FAIL' || b.status === 'BLOCKED';
  const reasonLine = (b) => gateName(b.gate) + ': ' + (b.text || stOf(b.status)[0]) + (b.hint ? ' (' + b.hint + ')' : '');
  const sortB = (list) => (list || []).slice().sort((a, b) => (hard(a) === hard(b) ? 0 : hard(a) ? -1 : 1));
  const whyNot = (c, n) => { const bs = sortB(c.blockers); if (!bs.length) return c.notes && c.notes[0] && c.notes[0].text ? c.notes[0].text : T('the results are missing'); const more = (c.blockerCount || bs.length) - Math.min(n, bs.length); return bs.slice(0, n).map(reasonLine).join('; ') + (more > 0 ? ' ' + TF('(+{0} more)', more) : ''); };

  // ---- state
  const S = { list: null, err: '', sel: null, detail: null, detailId: null, detailErr: '', view: 'pipe', busy: false, last: 0, registered: false, timer: null, subscribed: false, gd: null };
  const root = h('div', { class: 'fa-root' });
  const headBox = h('div'), listBox = h('div'), detailBox = h('div', { id: 'fa-detail' });
  const live = h('div', { class: 'mc-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  // one gate detail drawer (opened from a lifecycle cell, a failed-gate row or a detail tile); built by renderDrawer()
  const drawer = h('aside', { id: 'fa-gd', class: 'mc-drawer fa-gd', hidden: true });
  root.append(headBox, listBox, detailBox, drawer, live);

  async function api(path) {
    const r = await fetch('/api/agents/' + path + (path.includes('?') ? '&' : '?') + 'lang=' + (window.AIH_LANG === 'sk' ? 'sk' : 'en'), { headers: { [host().tokenHeader || 'X-AIH-Token']: token() }, cache: 'no-store' });
    let j = {}; try { j = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  const errText = (e) => (e && e.status ? T('The Control Center answered with an error') + ' (HTTP ' + e.status + ')' : T('Could not reach the Control Center'));

  // ---------------------------------------------------------------- lifecycle (concept 06): divisions, 8 stages per product, right rail
  // The 8 stages fold the real gates; the state of a stage is derived ONLY from recorded gate results and pending approvals (no invented "running").
  const STAGES = [['requirements', T('Requirements'), ['requirements']], ['design', T('Design'), ['architecture', 'design-direction', 'design-review']], ['implementation', T('Implementation'), ['environment', 'code-review']], ['build', T('Build'), ['build']],
    ['tests', T('Tests'), ['unit-tests', 'visual-qa', 'accessibility', 'design-quality']], ['security', T('Security'), ['security']], ['docs', T('Documentation'), ['docs']], ['release', T('Release'), ['package', 'checksums', 'release', 'sbom', 'licences', 'rollback', 'handover', 'signing']]];
  const LOCK_STAGE = { plan: 'design', design: 'design', acceptance: 'tests', release: 'release', signing: 'release', production: 'release' }; // the stage an approval kind is waiting on
  const SW = { d: T('Passed'), r: T('In progress'), w: T('Waiting'), f: T('Failed'), n: T('Not run'), skip: T('Not needed'), unk: T('No data') };
  // a card from a server without `allGates` only has the "lite" gates: stages without data are UNKNOWN there (never "not run"), so nothing is inferred from them
  const hasAll = (c) => Array.isArray(c.allGates) && c.allGates.length > 0;
  const gatesOf = (c) => (hasAll(c) ? c.allGates : (c.gates || []).map((g) => ({ gate: g.gate, status: g.status, state: 'mandatory' })));
  const liveGates = (c) => gatesOf(c).filter((g) => g.state !== 'na' && g.status !== 'NA');
  const isHardG = (g) => g.status === 'FAIL' || g.status === 'BLOCKED'; // the same words as hard() for blockers: a stopping problem
  // One truth for the strip, the row tag, the KPI and the rail: a recorded FAIL / BLOCKED is NEVER hidden. If earlier stages have not run, the stage is still failed and its tooltip says so (`ooo`).
  // An approval that waits = lock on its stage; stale / unverified = amber warning; the connector into a failed / waiting / not-run / unknown stage stays neutral.
  function lifecycle(c) {
    const known = hasAll(c); const by = new Map(gatesOf(c).map((g) => [g.gate, g])); const locks = new Set((c.pending || []).map((a) => LOCK_STAGE[a.kind]).filter(Boolean));
    const out = STAGES.map(([id, label, members]) => {
      const ms = members.map((g) => by.get(g)).filter(Boolean); const live = ms.filter((g) => g.state !== 'na' && g.status !== 'NA'); let st; let icon = null; let blocked = false;
      if (!ms.length) st = known ? 'n' : 'unk'; else if (!live.length) st = 'skip';
      else if (live.some((g) => g.status === 'FAIL')) st = 'f';
      else if (live.some((g) => g.status === 'BLOCKED')) { st = 'f'; blocked = true; }
      else if (live.every((g) => g.status === 'PASS')) st = 'd';
      else if (live.some((g) => g.status === 'STALE' || g.status === 'UNVERIFIED')) { st = 'w'; icon = 'warn'; }
      else if (live.some((g) => g.status === 'PASS')) st = 'r';
      else st = 'n';
      if (locks.has(id) && st !== 'd' && st !== 'f') { st = 'w'; icon = 'lock'; }
      return { id, label, st, icon, blocked, ooo: false, why: live.map((g) => gateName(g.gate) + ': ' + stOf(g.status)[0]) };
    });
    let notRun = false;
    for (const s of out) { if (s.st === 'n') notRun = true; else if (s.st === 'f' && notRun) s.ooo = true; } // shown as failed anyway
    out.forEach((s, i) => { const prev = out[i - 1]; s.conn = i && s.st === 'd' && prev && (prev.st === 'd' || prev.st === 'skip') ? 'cg' : i && s.st === 'r' && prev && (prev.st === 'd' || prev.st === 'skip' || prev.st === 'r') ? 'co' : ''; });
    return out;
  }
  const stageIcon = (s) => (s.st === 'd' ? ico('check') : s.st === 'f' ? (s.blocked ? ico('pause') : ico('x')) : s.st === 'r' ? ico('play') : s.st === 'w' ? (s.icon === 'warn' ? ico('warn') : lockIcon()) : null);
  const stageWord = (s) => (s.st === 'w' ? (s.icon === 'warn' ? T('Needs a new check') : T('Waiting for approval')) : s.st === 'f' && s.blocked ? T('Blocked') : SW[s.st]);
  const gk = (pid, kind, key) => pid + ':' + kind + ':' + key; // identifies the trigger of the gate detail drawer
  const isOpenGd = (k) => !!(S.gd && gk(S.gd.pid, S.gd.kind, S.gd.key) === k);
  const gateCell = (s, pid) => {
    const word = stageWord(s); const own = s.label + ': ' + word; const why = s.why.filter((x) => x !== own); const tip = own + (why.length ? ' (' + why.join('; ') + ')' : '') + (s.ooo ? ' - ' + T('stopped although earlier stages have not run yet') : '');
    const k = gk(pid, 's', s.id);
    return h('div', { class: 'mc-gate ' + s.st + (s.blocked ? ' bk' : '') + (s.conn ? ' ' + s.conn : '') }, h('button', { type: 'button', class: 'cc', 'aria-label': tip, title: tip, 'data-gk': k, 'aria-expanded': String(isOpenGd(k)), 'aria-controls': 'fa-gd', onclick: () => openGate(pid, 's', s.id) }, stageIcon(s)));
  };
  // divisions: the first target decides (a product has one row); order = the concept, other targets after
  const DIVS = [['android', T('Android'), ['android']], ['windows', T('Windows'), ['windows']], ['apple', T('iOS and macOS'), ['ios', 'macos']], ['web', T('Web'), ['web']], ['m365', T('Microsoft 365'), ['m365']]];
  const divOf = (c) => { const t = (c.targets || [])[0]; const d = DIVS.find((x) => x[2].includes(t)); return d ? [d[0], d[1]] : [t ? 'x-' + t : 'x-none', t ? TARGET[t] || t : T('Other')]; };
  const toolless = (g) => g.status === 'BLOCKED' && g.reason === 'tool-not-yet-available'; // blocked only because the check tool does not exist yet: counted apart from real failures
  const failedOf = (c) => liveGates(c).filter(isHardG); // FAIL or BLOCKED: the same set the strip paints red
  const AGE = (ms) => { if (!isFinite(ms) || ms < 0) return NA; const m = Math.round(ms / 60000); if (m < 60) return Math.max(m, 1) + ' min'; const hh = Math.floor(m / 60), mm = m % 60; return hh >= 24 ? Math.floor(hh / 24) + ' d' : hh + ' h' + (mm && hh < 3 ? ' ' + mm + ' min' : ''); };
  const pendingAll = (list) => list.flatMap((c) => (c.pending || []).map((a) => ({ ...a, product: c.name, pid: c.id }))).sort((a, b) => (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0));

  function rowSummary(c) {
    if (c.error) return T('Could not be read');
    if (c.pending && c.pending.length) return c.pending[0].title || c.pending[0].id;
    const bs = sortB(c.blockers); if (bs.length && !c.deliveryReady) return reasonLine(bs[0]);
    return c.deliveryReady ? T('ready for handover') : phaseName(c.phase);
  }
  function rowTag(c) {
    if (c.error) return h('span', { class: 'mc-tag r' }, ico('warn'), T('Could not be read'));
    const hard = failedOf(c);
    if (hard.length) { // FAIL = red; BLOCKED = amber with the pause icon of the legend; blocked only because the tool does not exist yet = the same amber "without a tool" style as the KPI
      if (hard.some((g) => g.status === 'FAIL')) return h('span', { class: 'mc-tag r' }, ico('x'), T('Gate failed'));
      return h('span', { class: 'mc-tag a' }, ico('pause'), hard.every(toolless) ? T('Without a tool') : T('Gate blocked'));
    }
    if (c.pending && c.pending.length) return h('span', { class: 'mc-tag a' }, lockIcon(), TP('1 approval waiting', '{0} approvals waiting', c.pending.length));
    if (c.deliveryReady) return h('span', { class: 'mc-tag g' }, ico('check'), T('ready for handover'));
    if (c.codeVerified) return h('span', { class: 'mc-tag g' }, ico('check'), T('code verified'));
    return h('span', { class: 'mc-tag' }, c.phase ? phaseName(c.phase) : T('code not verified'));
  }
  // the row is a div: the name opens the product, each stage cell opens the gate detail (nested buttons are not valid HTML)
  function productRow(c) {
    const stages = c.error ? [] : lifecycle(c);
    return h('li', null, h('div', { class: 'fa-pr' + (c.id === S.sel ? ' sel' : '') },
      h('button', { type: 'button', class: 'fa-prn', 'aria-pressed': String(c.id === S.sel), 'data-fid': c.id, onclick: () => select(c.id) },
        h('span', { class: 'fa-nm' }, h('b', null, c.name, c.version ? h('span', { class: 'mono' }, c.version) : null), h('small', null, rowTag(c), h('span', { class: 'fa-sm' }, rowSummary(c))))),
      stages.length ? h('div', { class: 'mc-gates' }, stages.map((s) => gateCell(s, c.id))) : h('span', { class: 'mc-why' }, T('Could not be read'))));
  }
  const openDesign = () => (window.AIH_NAVIGATE ? window.AIH_NAVIGATE('nahlad') : null);
  const designBtn = (cls) => (window.AIH_NAVIGATE ? h('button', { type: 'button', class: 'mc-btn sm' + (cls ? ' ' + cls : ''), onclick: openDesign }, ico('layers'), T('Open Design Studio')) : null);
  const designBtnFor = (name) => { const b = designBtn(); if (b) b.setAttribute('aria-label', T('Open Design Studio') + ' - ' + name); return b; };
  const designRow = (c) => h('li', { class: 'fa-do-r' }, h('span', { class: 'fa-nm' }, h('b', null, c.name, c.version ? h('span', { class: 'mono' }, c.version) : null), h('small', null, h('span', { class: 'mc-tag' }, ico('layers'), T('Design only')), h('span', { class: 'fa-sm' }, c.previewCount ? TP('1 preview', '{0} previews', c.previewCount) : NA))),
    h('button', { type: 'button', class: 'fa-link fa-prn', 'data-fid': c.id, 'aria-pressed': String(c.id === S.sel), onclick: () => select(c.id) }, TF('Show details of {0}', c.name)), designBtnFor(c.name));
  const stageHead = () => h('div', { class: 'fa-stg', 'aria-hidden': 'true' }, h('span'), STAGES.map((s) => h('span', null, s[1])));
  const tracked = (list) => list.filter((c) => !c.error && !c.designOnly); // design-only products never count in the Factory numbers
  function pipeline(list) {
    const dOnly = list.filter((c) => c.designOnly && !c.error); list = list.filter((c) => !c.designOnly);
    const ready = list.filter((c) => c.deliveryReady && !c.error); const work = list.filter((c) => !(c.deliveryReady && !c.error));
    const groups = new Map(); for (const c of work) { const [k, label] = divOf(c); if (!groups.has(k)) groups.set(k, { label, items: [] }); groups.get(k).items.push(c); }
    const order = [...DIVS.map((d) => d[0]), ...[...groups.keys()].filter((k) => !DIVS.some((d) => d[0] === k)).sort()];
    const blocks = order.filter((k) => groups.has(k)).map((k) => { const g = groups.get(k); const act = g.items.filter((c) => (c.pending && c.pending.length) || failedOf(c).length).length;
      return h('section', { class: 'fa-div', 'aria-label': g.label }, h('div', { class: 'fa-dv' }, h('h2', null, g.label), h('i'), h('small', null, TP('1 product', '{0} products', g.items.length) + (act ? ' · ' + TP('1 needs attention', '{0} need attention', act) : ''))), h('ul', { class: 'fa-prs' }, g.items.map(productRow))); });
    const rel = ready.length ? h('details', { class: 'fa-rel' }, h('summary', null, ico('check'), h('b', null, T('Ready for handover')), ' ' + TP('1 product', '{0} products', ready.length) + ' · ' + T('collapsed'), h('span', { class: 'fa-relx' }, T('Show'))), h('ul', { class: 'fa-prs' }, ready.map(productRow))) : null;
    const dn = dOnly.length ? h('details', { class: 'fa-rel fa-do' }, h('summary', null, ico('layers'), h('b', null, TF('Design only ({0})', dOnly.length)), ' ' + T('collapsed'), h('span', { class: 'fa-relx' }, T('Show'))), h('ul', { class: 'fa-prs' }, dOnly.map(designRow))) : null;
    return h('div', { class: 'fa-pipe' }, stageHead(), blocks, rel, dn);
  }
  const kpi = (label, value, rows, cls) => h('div', { class: 'mc-kpi' + (cls ? ' ' + cls : '') }, h('div', { class: 'mc-kpi-t' }, h('span', null, label), h('b', null, String(value))), rows.map(([k, v, c]) => h('div', { class: 'mc-kr' }, h('span', null, k), h('b', { class: c || null }, v))));
  // real failures first, then the ones that wait for a tool
  const hardList = (ok) => ok.flatMap((c) => failedOf(c).map((g) => ({ c, g }))).sort((a, b) => toolless(a.g) - toolless(b.g));
  function kpiStrip(list) {
    const ok = tracked(list); const work = ok.filter((c) => !c.deliveryReady); const ready = ok.filter((c) => c.deliveryReady); const verified = ok.filter((c) => c.codeVerified);
    const pend = pendingAll(ok); const oldest = pend.length ? AGE(Date.now() - (Date.parse(pend[0].created) || NaN)) : NA;
    const all = hardList(ok); const fails = all.filter((x) => !toolless(x.g)); const noTool = all.length - fails.length; const failedProducts = new Set(fails.map((x) => x.c.id)).size;
    return h('section', { class: 'mc-kpis', 'aria-label': T('Factory summary') },
      kpi(T('Products in work'), work.length, [[T('All products'), String(ok.length)], [T('Ready for handover'), String(ready.length)]]),
      kpi(T('Approvals waiting'), pend.length, [[T('Oldest'), oldest], [T('Products'), String(new Set(pend.map((a) => a.pid)).size)]]),
      kpi(T('Failed gates'), fails.length, [[T('Products'), String(failedProducts)], [fails[0] ? fails[0].c.name : T('Latest'), fails[0] ? gateName(fails[0].g.gate) : NA, fails[0] ? 'r' : null], [T('Without a tool'), String(noTool), noTool ? 'a' : null]], fails.length ? 'bad' : ''),
      kpi(T('Code verified'), verified.length, [[T('Not verified'), String(ok.length - verified.length)], [T('Ready for handover'), String(ready.length)]]));
  }
  // m9: the legend sits under the lifecycle (left column) so it is visible at 1440 x 900 without scrolling the rail
  function legend() {
    return h('div', { class: 'mc-card fa-rc' }, h('div', { class: 'fa-rh' }, h('b', null, T('Legend'))), h('ul', { class: 'fa-lg' }, [['d', SW.d, ico('check')], ['r', SW.r, ico('play')], ['w', T('Waiting for approval'), lockIcon()], ['w', T('Needs a new check'), ico('warn')], ['f', SW.f, ico('x')], ['f bk', T('Blocked'), ico('pause')], ['n', SW.n, null]].map(([c, t, i]) => h('li', null, h('span', { class: 'mc-gate ' + c }, h('span', { class: 'cc' }, i)), t))),
      h('p', { class: 'mc-why' }, T('A failed or blocked gate is always shown. Not run is never a pass.')));
  }
  function rail(list) {
    const ok = tracked(list); const pend = pendingAll(ok); const fails = hardList(ok); const nReal = fails.filter((x) => !toolless(x.g)).length;
    const waiting = h('div', { class: 'mc-card fa-rc' }, h('div', { class: 'fa-rh' }, h('b', null, T('Approvals waiting')), h('em', null, String(pend.length))),
      pend.length ? h('ul', { class: 'fa-ap' }, pend.slice(0, 6).map((a) => h('li', null, h('span', null, a.title || a.id, h('small', null, a.product)), h('time', { class: 'mono' }, a.created ? AGE(Date.now() - Date.parse(a.created)) : NA)))) : h('p', { class: 'mc-why' }, T('No approval is waiting.')),
      pend.length > 6 ? h('p', { class: 'mc-why' }, TF('+{0} more', pend.length - 6)) : null,
      pend.length && window.AIH_NAVIGATE ? h('button', { type: 'button', class: 'mc-btn pri fa-wide', onclick: () => window.AIH_NAVIGATE('schvalenia') }, T('Open approvals')) : null);
    const failed = h('div', { class: 'mc-card fa-rc' }, h('div', { class: 'fa-rh' }, h('b', null, T('Failed gates')), h('em', null, h('span', { class: nReal ? 'r' : null }, TF('{0} failed', nReal)), ' · ', h('span', { class: fails.length - nReal ? 'a' : null }, TF('{0} without a tool', fails.length - nReal)))),
      fails.length ? h('ul', { class: 'fa-fl' }, fails.slice(0, 5).map(({ c, g }) => { const k = gk(c.id, 'g', g.gate); return h('li', null, h('button', { type: 'button', class: 'fa-fb', 'data-gk': k, 'aria-expanded': String(isOpenGd(k)), 'aria-controls': 'fa-gd', onclick: () => openGate(c.id, 'g', g.gate) }, h('span', { class: 'fa-fi' }, ico('xc')), h('span', null, h('b', null, c.name + ' · ' + gateName(g.gate)), h('small', null, ((c.blockers || []).find((b) => b.gate === g.gate) || {}).text || stOf(g.status)[0])))); })) : h('p', { class: 'mc-why' }, T('No gate has failed or is blocked.')));
    return h('aside', { class: 'fa-rail', 'aria-label': T('Gates and approvals') }, waiting, failed);
  }

  // ---------------------------------------------------------------- list
  function cardBtn(c) {
    const lite = (c.gates || []).slice(0, 4);
    const ready = c.deliveryReady;
    return h('button', { type: 'button', class: 'fa-card', 'aria-pressed': String(c.id === S.sel), 'data-fid': c.id, onclick: () => select(c.id) },
      h('span', { class: 'fa-card-h' }, h('span', { class: 'fa-ico' }, ico('fact')), h('span', { class: 'fa-card-t' }, h('b', null, c.name), h('small', null, platformOf(c) + ' · ' + (c.version || NA))), c.phase ? chip(phaseName(c.phase), 'da') : null),
      lite.length ? h('span', { class: 'fa-mini' }, lite.map((g) => { const [t, cl, i] = stOf(g.status); return h('span', { class: 'fa-mg ' + cl }, ico(i), h('span', null, gateName(g.gate)), h('span', { class: 'mc-sr' }, ': ' + t)); })) : null,
      h('span', { class: 'fa-lab' }, c.error ? chip(T('Could not be read'), 'er', 'warn') : c.designOnly ? chip(T('Design only'), 'ln', 'layers') : chip(c.codeVerified ? T('code verified') : T('code not verified'), c.codeVerified ? 'ok' : 'ln', c.codeVerified ? 'okc' : 'circ'),
        ready ? chip(T('ready for handover'), 'ok', 'okc') : null),
      c.designOnlyIgnored ? h('span', { class: 'mc-why' }, T('Marked design only, but code results exist - shown with all gates.')) : null,
      !c.error && !ready && !c.designOnly ? h('span', { class: 'fa-why' }, T('not ready, because') + ' ' + whyNot(c, 2)) : null,
      (c.pending && c.pending.length) || c.previewCount ? h('span', { class: 'fa-meta' }, c.pending && c.pending.length ? chip(TP('1 approval waiting', '{0} approvals waiting', c.pending.length), 'wa', 'okc') : null, c.previewCount ? chip(TP('1 preview', '{0} previews', c.previewCount), 'ln', 'layers') : null) : null);
  }
  function tableOf(list) {
    const rows = list.map((c) => h('tr', { class: c.id === S.sel ? 'sel' : null }, h('th', { scope: 'row', class: 'fa-rowh' }, h('button', { type: 'button', class: 'fa-link', 'data-fid': c.id, 'aria-pressed': String(c.id === S.sel), onclick: () => select(c.id) }, c.name)),
      h('td', null, platformOf(c)), h('td', { class: 'mono mc-nw' }, c.version || NA), h('td', null, c.phase ? chip(phaseName(c.phase), 'da') : NA),
      h('td', null, c.designOnly ? NA : h('span', { class: 'fa-mini' }, (c.gates || []).map((g) => { const [t, cl, i] = stOf(g.status); return h('span', { class: 'fa-mg ' + cl }, ico(i), h('span', null, gateName(g.gate)), h('span', { class: 'mc-sr' }, ': ' + t)); }))),
      h('td', null, c.designOnly ? chip(T('Design only'), 'ln', 'layers') : c.deliveryReady ? chip(T('Ready'), 'ok', 'okc') : c.codeVerified ? chip(T('code verified'), 'ok', 'okc') : chip(T('not verified'), 'ln', 'circ')),
      h('td', { class: 'mono mc-nw' }, c.tokens && c.tokens.value != null ? fmtTok(c.tokens.value) : NA)));
    return h('section', { class: 'mc-panel', 'aria-labelledby': 'fa-all-h' }, h('div', { class: 'fa-ph' }, h('h2', { id: 'fa-all-h' }, T('All products'))),
      h('div', { class: 'mc-tblwrap', role: 'region', tabindex: '0', 'aria-label': T('All products') + ' - ' + T('scrollable') }, h('table', { class: 'mc-tbl' }, h('caption', { class: 'mc-sr' }, T('All products')),
        h('thead', null, h('tr', null, [T('Product'), T('Platform'), T('Version'), T('Phase'), T('Gates'), T('Readiness'), T('Tokens')].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows))));
  }
  function renderHead() {
    const all = S.list ? S.list.products : []; const nd = all.filter((c) => c.designOnly && !c.error).length; const n = all.length - nd;
    const seg = n ? h('div', { class: 'mc-seg', role: 'group', 'aria-label': T('View') }, [['pipe', T('Lifecycle'), 'gate'], ['cards', T('Cards'), 'grid'], ['table', T('Table'), 'checklist']].map(([k, label, i]) => h('button', { type: 'button', 'aria-pressed': String(S.view === k), onclick: () => { S.view = k; renderList(); renderHead(); } }, ico(i), label))) : null;
    headBox.replaceChildren(h('div', { class: 'mc-page-h' }, h('div', null, h('h1', null, T('Factory')), h('p', { class: 'mc-sub' }, T('Products, phases and readiness for handover') + ' · ' + TP('1 product', '{0} products', n) + (nd ? ' · ' + TP('1 design only', '{0} design only', nd) : ''))), seg));
  }
  function renderList() {
    const ae = document.activeElement && listBox.contains(document.activeElement) ? document.activeElement : null; // focus inside the list survives the 20 s refresh
    const focus = ae ? ae.getAttribute('data-fid') : null; const focusGk = ae ? ae.getAttribute('data-gk') : null;
    if (S.err && !S.list) { listBox.replaceChildren(h('p', { class: 'ag-err', role: 'alert' }, S.err)); return; }
    const list = (S.list && S.list.products) || [];
    if (!list.length) { listBox.replaceChildren(h('div', { class: 'mc-panel fa-empty' }, h('p', { role: 'status' }, T('No product yet. When you ask for a new app, the product appears here.')), h('p', { class: 'mc-why' }, T('Products appear after "house.mjs factory ..." or when you ask the CEO for a new app. Nothing on this page is made up.')))); return; }
    const sec = h('div', { class: 'mc-sec' }, h('span', null, S.view === 'cards' ? T('Cards') : S.view === 'table' ? T('Table') : T('Lifecycle')), h('i'), h('small', null, T('every product passes the lifecycle with gates')));
    const cards = h('ul', { class: 'fa-cards', 'aria-label': T('Products') }, list.map((c) => h('li', null, cardBtn(c))));
    const main = S.view === 'table' ? tableOf(list) : S.view === 'cards' ? cards : h('div', { class: 'fa-g06' }, h('div', { class: 'fa-main' }, pipeline(list), legend()), rail(list));
    listBox.replaceChildren(kpiStrip(list), sec, main);
    const sel = focusGk ? '[data-gk="' + focusGk + '"]' : focus ? '[data-fid="' + focus + '"]' : null;
    if (sel) { const el = listBox.querySelector(sel); if (el) el.focus({ preventScroll: true }); }
  }

  // ---------------------------------------------------------------- detail
  const tile = (d, g, sub) => {
    const row = (d.gates || []).find((x) => x.gate === g); if (!row || row.state === 'na') return null;
    const [t, cl, i] = stOf(row.status); const last = (d.history || []).find((x) => x.gate === g);
    const line = row.text || (last && last.testCount != null ? TP('1 test', '{0} tests', last.testCount) : null) || (last ? fmtWhen(last.ts) : null) || sub || '';
    const k = gk(d.id, 'g', g);
    return h('button', { type: 'button', class: 'fa-tile', 'data-gk': k, 'aria-expanded': String(isOpenGd(k)), 'aria-controls': 'fa-gd', onclick: () => openGate(d.id, 'g', g) }, h('small', null, gateName(g)), h('div', { class: 'fa-tv ' + cl }, ico(i), h('span', null, t)), h('p', null, line));
  };
  const listOf = (rows, empty) => (rows.length ? h('ul', { class: 'fa-list' }, rows.map((r) => h('li', null, r))) : h('p', { class: 'mc-why' }, empty));
  const gl = (b) => [stChip(b.status), h('span', { class: 'fa-txt' }, h('b', null, gateName(b.gate)), ': ', b.text || stOf(b.status)[0], b.hint ? h('span', { class: 'mc-why fa-hint' }, ' (' + b.hint + ')') : null)];
  function steps(d) {
    const idx = phaseIdx(d.phase);
    return h('ol', { class: 'fa-steps', 'aria-label': T('Phase') }, PHASES.map((p, i) => h('li', { class: i < idx ? 'done' : i === idx ? 'cur' : null, 'aria-current': i === idx ? 'step' : null }, h('span', { class: 'fa-dot' }, i < idx ? ico('okc') : null), h('span', null, p[1] + (i === idx ? ' · ' + T('now') : '')))));
  }
  function readinessBlock(d) {
    const grp = (g) => ((d.gates || []).find((x) => x.gate === g) || {}).group;
    const all = sortB(d.allBlockers || d.blockers);
    const list = (bs, n) => (bs.length ? bs.slice(0, n).map(reasonLine).join('; ') + (bs.length > n ? ' ' + TF('(+{0} more)', bs.length - n) : '') : T('the results are missing'));
    const codeB = all.filter((x) => grp(x.gate) === 'CODE'), delB = all.filter((x) => grp(x.gate) === 'DELIVERY');
    const checked = d.checkedAt ? TF('Last checked {0}', fmtWhen(d.checkedAt)) : T('Not checked yet: the results below may look out of date until the check is run.');
    // the sentence always matches the label: the positive text only when the state is true, otherwise what is missing
    const t1 = d.codeVerified ? T('Build, tests and the independent checks have passed for this version.') : T('code not verified, because') + ' ' + list(codeB.length ? codeB : all, 4);
    const t2 = d.deliveryReady ? T('Everything needed for handover is in place.') : (d.codeVerified ? T('not ready, because') : T('The code must be verified first.') + ' ' + T('Not ready, because')) + ' ' + list(delB.length ? delB : all, 4);
    return h('div', { class: 'fa-ready' },
      h('div', null, h('small', null, T('Code')), h('div', null, chip(d.codeVerified ? T('code verified') : T('code not verified'), d.codeVerified ? 'ok' : 'ln', d.codeVerified ? 'okc' : 'circ')), h('p', null, t1)),
      h('div', null, h('small', null, T('Handover')), h('div', null, d.deliveryReady ? chip(T('ready for handover'), 'ok', 'okc') : chip(T('not ready for handover'), 'wa', 'warn')), h('p', null, t2)),
      h('p', { class: 'mc-why fa-ready-n' }, T('Code verified is not the same as ready for handover: handover also needs the package, your check of the real app and your release approval.') + ' ' + checked));
  }
  function blockersBlock(d) {
    const bs = sortB(d.allBlockers || d.blockers); const hardList = bs.filter(hard), soft = bs.filter((b) => !hard(b));
    return h('section', { class: 'mc-panel fa-sec', 'aria-labelledby': 'fa-bl-h' }, h('div', { class: 'fa-ph' }, h('h3', { id: 'fa-bl-h' }, T('Blockers'), hardList.length ? h('span', { class: 'fa-cnt' }, String(hardList.length)) : null)),
      h('div', { class: 'fa-cols' },
        h('div', null, h('h4', null, T('Stops the handover')), listOf(hardList.map(gl), T('Nothing is blocking.'))),
        h('div', null, h('h4', null, T('Still missing')), listOf(soft.map(gl), T('Nothing is missing.')))));
  }
  function doneBlock(d) {
    const done = (d.gates || []).filter((g) => g.state !== 'na' && g.status === 'PASS');
    return h('section', { class: 'mc-panel fa-sec', 'aria-labelledby': 'fa-dn-h' }, h('div', { class: 'fa-ph' }, h('h3', { id: 'fa-dn-h' }, T('Done'))), listOf(done.map((g) => [chip(gateName(g.gate), 'ok', 'okc')]), T('Nothing is verified yet.')));
  }
  function approvalsBlock(d) {
    const pend = d.pending || []; const all = d.approvals || [];
    return h('section', { class: 'mc-panel fa-sec', 'aria-labelledby': 'fa-ap-h' }, h('div', { class: 'fa-ph' }, h('h3', { id: 'fa-ap-h' }, T('Approvals'), pend.length ? h('span', { class: 'fa-cnt' }, String(pend.length)) : null),
      pend.length && window.AIH_NAVIGATE ? h('button', { type: 'button', class: 'mc-btn sm', onclick: () => window.AIH_NAVIGATE('schvalenia') }, ico('shield'), T('Open approvals')) : null),
      listOf(pend.map((a) => [chip(KIND[a.kind] || a.kind || NA, 'wa', 'okc'), ' ', a.title || a.id]), T('No approval is waiting.')),
      expert() && all.length ? h('details', { class: 'ag-det' }, h('summary', null, TF('History of approvals ({0})', all.length)), h('div', { class: 'ag-det-b' }, listOf(all.map((a) => [chip(a.status || NA, a.status === 'APPROVED' ? 'ok' : a.status === 'PENDING' ? 'wa' : 'ln'), ' ', (KIND[a.kind] || a.kind || '') + ': ' + (a.title || a.id) + (a.decidedVia ? ' · ' + a.decidedVia : '')]), ''))) : null);
  }
  function artifactsBlock(d) {
    const rows = (d.artifacts || []);
    return h('section', { class: 'mc-panel fa-sec', 'aria-labelledby': 'fa-ar-h' }, h('div', { class: 'fa-ph' }, h('h3', { id: 'fa-ar-h' }, T('Artifacts'))),
      rows.length ? h('div', { class: 'mc-tblwrap' }, h('table', { class: 'mc-tbl' }, h('caption', { class: 'mc-sr' }, T('Artifacts')), h('thead', null, h('tr', null, [T('File'), T('Type'), T('Size'), T('SHA-256'), T('Status')].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', null, rows.map((a) => h('tr', null, h('th', { scope: 'row', class: 'mono fa-file' }, a.path || NA), h('td', null, a.kind === 'package' ? T('Package') : a.kind === 'report' ? T('Report') : T('Build output')), h('td', { class: 'mono' }, fmtBytes(a.bytes)), h('td', { class: 'mono', title: a.sha256 || null }, shortSha(a.sha256)), h('td', null, a.status ? stChip(a.status) : NA)))))) : h('p', { class: 'mc-why fa-pad' }, T('No files recorded yet.')));
  }
  function tokensBlock(d) {
    const t = d.tokens || {}; const v = t.value;
    return h('section', { class: 'mc-panel fa-sec', 'aria-labelledby': 'fa-tk-h' }, h('div', { class: 'fa-ph' }, h('h3', { id: 'fa-tk-h' }, T('Tokens')), chip(T('MEASURED (per repository folder)'), 'ln')),
      h('div', { class: 'fa-kpi' }, h('span', { class: 'v' }, v != null ? fmtTok(v) : NA), v != null ? h('small', null, ' ' + T('in total')) : null),
      h('p', { class: 'mc-why' }, v == null ? T('No measured tokens for this product folder.') : TF('Last {0} days.', t.days || 90)),
      t.shared > 1 ? h('p', { class: 'mc-why' }, TP('shared by 1 product', 'shared by {0} products', t.shared)) : null);
  }
  function advanced(d) {
    if (!expert()) return null;
    const ev = (d.gates || []).filter((g) => g.state !== 'na');
    const evT = h('div', { class: 'mc-tblwrap' }, h('table', { class: 'mc-tbl' }, h('caption', { class: 'mc-sr' }, T('Evidence per gate')),
      h('thead', null, h('tr', null, [T('Gate'), T('Status'), T('Evidence type'), T('Written by'), T('Confirmed by agent'), T('Reason')].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', null, ev.map((g) => h('tr', null, h('th', { scope: 'row' }, gateName(g.gate)), h('td', null, stChip(g.status)), h('td', null, g.evidenceType || g.via || NA), h('td', { class: 'mono' }, g.writer || NA),
        h('td', null, g.attested ? g.attested.agentType + (g.attested.shadowed ? ' · ' + T('may be replaced by a project file') : '') : NA), h('td', null, (g.text || NA) + (g.hint ? ' (' + g.hint + ')' : '') + (g.missing && g.missing.length ? ' (' + g.missing.join(', ') + ')' : '')))))));
    const hist = d.history || [];
    const histL = hist.length ? h('div', { class: 'fa-hist' }, hist.map((r) => h('details', { class: 'ag-det' }, h('summary', null, fmtWhen(r.ts) + ' · ' + gateName(r.gate) + ' · ', stChip(r.verdict === 'PASS' ? 'PASS' : r.verdict === 'BLOCKED' ? 'BLOCKED' : 'FAIL'), ' · ' + fmtDur(r.durationMs)),
      h('div', { class: 'ag-det-b' }, h('p', { class: 'mc-why' }, [T('Exit code') + ': ' + (r.exitCode == null ? NA : r.exitCode), r.testCount != null ? TP('1 test', '{0} tests', r.testCount) : null, r.evidenceType, r.host, r.claimedBy].filter(Boolean).join(' · ')),
        r.argv && r.argv.length ? h('p', { class: 'mono fa-argv' }, r.argv.join(' ')) : null, r.reason ? h('p', { class: 'mc-why' }, r.reason) : null, r.logTail ? h('pre', { class: 'fa-log', tabindex: '0', 'aria-label': T('Last lines of the log') }, r.logTail) : null)))) : h('p', { class: 'mc-why' }, T('No build or test run recorded yet.'));
    const env = d.env;
    const envL = env ? h('div', null, h('p', null, chip(env.ok ? T('Environment is ready') : T('Environment is missing something'), env.ok ? 'ok' : 'er', env.ok ? 'okc' : 'xc'), ' ', env.host || ''),
      h('ul', { class: 'fa-list' }, (env.results || []).map((r) => h('li', null, chip(r.found ? T('found') : r.required ? T('missing') : T('absent'), r.found ? 'ok' : r.required ? 'er' : 'ln'), ' ', h('span', { class: 'mono' }, r.id + (r.version ? ' ' + r.version : '')))))) : h('p', { class: 'mc-why' }, T('The environment has not been checked yet.'));
    const team = d.team || [];
    const teamL = team.length ? h('ul', { class: 'fa-list' }, team.map((m) => h('li', null, h('b', null, m.agent), ' ', m.planned ? chip(T('in the plan'), 'ln') : null, ' ', (m.attestedOn || []).length ? T('confirmed for') + ' ' + m.attestedOn.map(gateName).join(', ') : null))) : h('p', { class: 'mc-why' }, T('No team recorded yet.'));
    return h('section', { class: 'mc-panel fa-sec fa-adv', 'aria-labelledby': 'fa-adv-h' }, h('div', { class: 'fa-ph' }, h('h3', { id: 'fa-adv-h' }, T('For advanced users'))),
      h('div', { class: 'fa-advb' }, h('details', { class: 'ag-det fa-ev' }, h('summary', null, T('Evidence per gate')), h('div', { class: 'ag-det-b' }, evT)), h('h4', null, T('Build and test history')), histL, h('div', { class: 'fa-cols' }, h('div', null, h('h4', null, T('Team')), teamL), h('div', null, h('h4', null, T('Environment')), envL))));
  }
  function renderDetail() {
    const a = document.activeElement; const k = a && detailBox.contains(a) ? a.getAttribute('data-gk') : null; // a tile that had focus keeps it through the re-render
    paintDetail(); renderDrawer(false);
    if (k) { const el = detailBox.querySelector('[data-gk="' + k + '"]'); if (el) el.focus({ preventScroll: true }); }
  }
  function paintDetail() {
    const d = S.detail; const c = ((S.list && S.list.products) || []).find((x) => x.id === S.sel);
    if (!c) { detailBox.replaceChildren(); return; }
    if (!d || d.id !== S.sel) { detailBox.replaceChildren(h('section', { class: 'mc-panel fa-sec' }, S.detailErr ? h('p', { class: 'ag-err', role: 'alert' }, S.detailErr) : h('p', { class: 'mc-why fa-pad', role: 'status' }, T('Loading…')))); return; }
    if (d.designOnly) { // registered only for design previews: no gates, no readiness; the way back is a plain command
      detailBox.replaceChildren(h('section', { class: 'mc-panel fa-detail', 'aria-labelledby': 'fa-det-h' },
        h('div', { class: 'mc-detail-h' }, h('span', { class: 'fa-ico' }, ico('layers')), h('div', { class: 'fa-dt' }, h('h2', { id: 'fa-det-h' }, d.name, ' ', h('span', { class: 'fa-sub' }, T('product detail'))), h('div', { class: 'fa-chips' }, chip(T('Design only'), 'ln', 'layers'), chip(platformOf(d), 'ln'), chip(d.version || NA, 'ln')))),
        h('div', { class: 'fa-pad' }, h('p', null, T('Not tracked by the Factory: registered only for design previews.')), h('p', { class: 'mc-why' }, d.previewCount ? TP('1 preview', '{0} previews', d.previewCount) : T('No preview yet.')),
          designBtn('pri'), h('p', { class: 'mc-why' }, T('Command'), ': ', h('code', { class: 'mono' }, 'house.mjs product set ' + d.id + ' designOnly=false')))));
      return;
    }
    const tiles = ['build', 'unit-tests', 'security'].concat((d.gates || []).some((g) => g.gate === 'design-review' && g.state !== 'na') ? ['design-review'] : ['visual-qa']).map((g) => tile(d, g)).filter(Boolean);
    detailBox.replaceChildren(...[h('section', { class: 'mc-panel fa-detail', 'aria-labelledby': 'fa-det-h' },
      h('div', { class: 'mc-detail-h' }, h('span', { class: 'fa-ico' }, ico('fact')), h('div', { class: 'fa-dt' }, h('h2', { id: 'fa-det-h' }, d.name, ' ', h('span', { class: 'fa-sub' }, T('product detail'))), h('div', { class: 'fa-chips' }, chip(platformOf(d), 'ln'), chip(d.version || NA, 'ln'), d.level ? chip(T('Level') + ' ' + d.level, 'ln') : null, d.score != null ? chip(TF('Readiness score {0} %', d.score), 'ln') : null)),
        h('button', { type: 'button', class: 'mc-btn sm', onclick: () => refresh(true) }, ico('refresh'), T('Refresh'))),
      d.designOnlyIgnored ? h('p', { class: 'mc-why fa-pad' }, T('Marked design only, but code results exist - shown with all gates.')) : null,
      steps(d), tiles.length ? h('div', { class: 'fa-tiles' }, tiles) : null, readinessBlock(d)),
    h('div', { class: 'fa-grid' }, h('div', { class: 'fa-col' }, blockersBlock(d), approvalsBlock(d), artifactsBlock(d)), h('div', { class: 'fa-col' }, doneBlock(d), tokensBlock(d))), advanced(d)].filter(Boolean));
  }

  // ---------------------------------------------------------------- gate detail drawer
  // Opened by a lifecycle stage cell (kind 's', key = stage id), a "Failed gates" row or a detail tile (kind 'g', key = gate). One drawer, one state S.gd.
  // Focus: into the drawer heading on open, back to the trigger on close / Esc. The periodic refresh rebuilds the drawer only when its content changed and keeps the focused control.
  const field = (label, ...body) => h('div', { class: 'fa-gd-f' }, h('small', null, label), h('p', null, ...body));
  let copyN = 0; // unique data-dk per copy button, so focus restore after a rebuild picks the right one
  const announce = (txt) => { live.textContent = ''; setTimeout(() => { live.textContent = txt; }, 50); }; // clear first: the same text twice is still announced
  function copyBtn(cmd) {
    if (typeof navigator === 'undefined' || !navigator.clipboard || !navigator.clipboard.writeText) return null;
    const label = T('Copy command'); const b = h('button', { type: 'button', class: 'mc-btn sm', 'data-dk': 'c' + copyN++ }, label);
    b.addEventListener('click', () => {
      navigator.clipboard.writeText(cmd).then(() => { announce(T('Copied')); b.textContent = T('Copied'); setTimeout(() => { b.textContent = label; }, 2000); }, () => announce(T('Copy failed')));
    });
    return b;
  }
  function gateBlock(g) {
    const grp = g.group === 'CODE' ? T('Code') : g.group === 'DELIVERY' ? T('Handover') : null; const nx = g.next || {};
    const miss = [(g.missing || []).join(', '), g.hint].filter(Boolean).join(' - ');
    return h('section', { class: 'fa-gd-g' },
      h('div', { class: 'fa-gd-t' }, h('b', null, gateName(g.gate)), stChip(g.status)),
      grp ? field(T('Group'), grp) : null,
      field(T('Why'), g.text || stOf(g.status)[0]),
      miss ? field(T('What is missing'), miss) : null,
      nx.text ? field(T('Next step'), nx.text) : null,
      nx.cmd ? h('div', { class: 'fa-gd-f' }, h('small', null, T('Command')), h('div', { class: 'fa-gd-c' }, h('code', { class: 'mono' }, nx.cmd), copyBtn(nx.cmd))) : null,
      expert() ? field(T('Evidence type'), [g.evidenceType || g.via || NA, g.writer, g.attested ? g.attested.agentType : null].filter(Boolean).join(' · ')) : null);
  }
  function drawerContent() {
    copyN = 0;
    const { pid, kind, key } = S.gd; const d = S.detail && S.detail.id === pid ? S.detail : null; const c = ((S.list && S.list.products) || []).find((x) => x.id === pid);
    const stage = kind === 's' ? STAGES.find((s) => s[0] === key) : null;
    const title = stage ? stage[1] : gateName(key);
    let body;
    if (!d) body = [h('p', { class: 'mc-why', role: 'status' }, S.detailErr || T('Loading…'))];
    else if (stage) {
      const gs = (d.gates || []).filter((g) => stage[2].includes(g.gate) && g.state !== 'na'); const locks = ((c && c.pending) || []).filter((a) => LOCK_STAGE[a.kind] === key);
      body = [...gs.map(gateBlock), ...locks.map((a) => h('section', { class: 'fa-gd-g' }, h('div', { class: 'fa-gd-t' }, h('b', null, KIND[a.kind] || a.kind || NA), chip(T('Waiting for approval'), 'wa', 'okc')), field(T('Why'), a.title || a.id), window.AIH_NAVIGATE ? h('button', { type: 'button', class: 'mc-btn sm', onclick: () => window.AIH_NAVIGATE('schvalenia') }, ico('shield'), T('Open approvals')) : null))];
      if (!body.length) body = [h('p', { class: 'mc-why' }, T('Not needed'))];
    } else { const g = (d.gates || []).find((x) => x.gate === key); body = [g ? gateBlock(g) : h('p', { class: 'mc-why' }, T('No data'))]; }
    const checked = d && d.checkedAt ? TF('Last checked {0}', fmtWhen(d.checkedAt)) : T('Not checked yet: the results below may look out of date until the check is run.');
    return { title, body, foot: h('p', { class: 'mc-why fa-gd-n' }, checked + ' · ' + T('Not run is never a pass.')), sig: JSON.stringify([S.gd, d, c && c.pending, S.detailErr]) };
  }
  // phone width: the drawer covers the page, so it is a modal dialog and the rest of the view is inert; wider: a complementary aside next to the page
  const narrow = () => !!(window.matchMedia && window.matchMedia('(max-width: 720px)').matches);
  function applyModal(on) {
    const m = on && narrow();
    if (m) { drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true'); } else if (drawer.removeAttribute) { drawer.removeAttribute('role'); drawer.removeAttribute('aria-modal'); }
    for (const k of [headBox, listBox, detailBox, live]) k.inert = m;
  }
  function renderDrawer(focusIt) {
    if (!S.gd) { if (!drawer.hidden) { drawer.hidden = true; drawer.replaceChildren(); } S.gdSig = ''; applyModal(false); return; }
    const c = drawerContent(); if (!focusIt && c.sig === S.gdSig && !drawer.hidden) return; S.gdSig = c.sig;
    const af = document.activeElement; const keep = !focusIt && af && drawer.contains(af) ? af.getAttribute('data-dk') : null;
    const head = h('h2', { id: 'fa-gd-h', tabindex: '-1', 'data-dk': 'h' }, (S.gd.kind === 's' ? T('Stage detail') : T('Gate detail')) + ': ' + c.title);
    drawer.setAttribute('aria-labelledby', 'fa-gd-h');
    drawer.replaceChildren(h('div', { class: 'mc-dh' }, head, h('button', { type: 'button', class: 'mc-ib', 'data-dk': 'x', 'aria-label': T('Close gate detail (Esc)'), title: T('Close gate detail (Esc)'), onclick: () => closeGate(true) }, ico('x'))), h('div', { class: 'fa-gd-b' }, c.body), c.foot);
    drawer.hidden = false; applyModal(true);
    if (focusIt) head.focus({ preventScroll: true });
    else if (keep) { const el = drawer.querySelector('[data-dk="' + keep + '"]'); if (el) el.focus({ preventScroll: true }); }
  }
  function syncExpanded() {
    if (!root.querySelectorAll) return;
    root.querySelectorAll('[data-gk]').forEach((el) => el.setAttribute('aria-expanded', String(isOpenGd(el.getAttribute('data-gk')))));
  }
  function openGate(pid, kind, key) {
    if (S.gd && S.gd.pid === pid && S.gd.kind === kind && S.gd.key === key) { closeGate(true); return; }
    S.gd = null; if (pid !== S.sel) select(pid);
    S.gd = { pid, kind, key }; renderDrawer(true); syncExpanded();
  }
  function closeGate(restore) {
    const k = S.gd ? gk(S.gd.pid, S.gd.kind, S.gd.key) : null; const pid = S.gd ? S.gd.pid : null;
    S.gd = null; renderDrawer(false); syncExpanded();
    if (restore && k) { const el = root.querySelector('[data-gk="' + k + '"]') || root.querySelector('[data-fid="' + pid + '"]'); if (el) el.focus({ preventScroll: true }); }
  }
  if (document.addEventListener) document.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || !S.gd || !root.isConnected || e.defaultPrevented) return; const a = document.activeElement; closeGate(!a || a === document.body || drawer.contains(a)); });

  // ---------------------------------------------------------------- data
  function pickDefault() {
    const l = (S.list && S.list.products) || []; if (!l.length) { S.sel = null; return; }
    if (!l.some((x) => x.id === S.sel)) S.sel = l[0].id; // the most recently changed product
  }
  async function loadDetail(quiet) {
    const id = S.sel; if (!id) return;
    try { const j = await api('factory-product?id=' + encodeURIComponent(id)); if (S.sel !== id) return; const changed = JSON.stringify(j) !== JSON.stringify(S.detail); S.detail = j; S.detailErr = ''; if (changed || !quiet) renderDetail(); }
    catch (e) { if (S.sel === id) { S.detailErr = errText(e); if (!quiet || !S.detail) renderDetail(); } }
  }
  function select(id) { if (S.gd && S.gd.pid !== id) S.gd = null; S.sel = id; S.detail = S.detail && S.detail.id === id ? S.detail : null; S.detailErr = ''; renderList(); renderDetail(); loadDetail(false); live.textContent = ''; }
  // always registered at load: the sidebar item (nav-model needs:'factory') exists even with no product - the page shows an honest empty state
  function register() {
    if (S.registered || !window.AIH_VIEWS) return;
    S.registered = true; window.AIH_VIEWS.tovaren = { show };
    try { if (window.AIH_HOST && window.AIH_HOST.refreshNav) window.AIH_HOST.refreshNav(); } catch { /* the shell is not mounted yet: it reads the registry when it mounts */ }
  }
  async function refresh(manual) {
    if (S.busy) return; S.busy = true; S.last = Date.now();
    try {
      const j = await api('factory'); const changed = JSON.stringify(j) !== JSON.stringify(S.list); S.list = j; S.err = '';
      pickDefault();
      if (root.isConnected) { if (changed || manual) { renderHead(); renderList(); } if (S.sel) loadDetail(!manual && !!S.detail && S.detail.id === S.sel); }
    } catch (e) { S.err = errText(e); if (root.isConnected) renderList(); }
    S.busy = false;
  }
  function tick() { if (document.hidden) return; if (S.registered && !root.isConnected) return; refresh(false); }
  function show() {
    if (!S.subscribed && window.AIH_AGENTI) { S.subscribed = true; window.AIH_AGENTI.subscribe(() => { if (root.isConnected) { renderHead(); renderList(); renderDetail(); } }); }
    renderHead(); renderList(); renderDetail();
    if (Date.now() - S.last > 4000) refresh(false); else if (S.sel && (!S.detail || S.detail.id !== S.sel)) loadDetail(false);
    return [root];
  }
  register();
  refresh(false);
  S.timer = setInterval(tick, 20000);
  window.AIH_FACTORY = { root, refresh: () => refresh(true), lifecycle, divOf, failedOf }; // lifecycle / divOf: pure helpers, also used by the tests
})();
