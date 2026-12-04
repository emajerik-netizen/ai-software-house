const T = (s) => { const d = window.AIH_I18N; return (d && Object.hasOwn(d, s) && d[s]) || s; };
const LOCALE = window.AIH_LANG === 'sk' ? 'sk-SK' : 'en-GB';
const TOKEN = () => (document.querySelector('meta[name="aih-token"]') || {}).content || '';
(function () {
  'use strict';
  const LS = 'aih.agenti.';
  const QS = new URLSearchParams(location.search); // deep links: ?sub=<tab>&sel=<agent id>
  const lsGet = (k) => { try { return localStorage.getItem(LS + k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(LS + k, v); } catch { /* no storage */ } };

  const SUBS = [['prehlad', T('Overview')], ['live', T('Live agents')], ['org', T('Organization')], ['ulohy', T('Tasks')], ['nahlad', T('App preview')], ['sessions', T('Sessions')], ['tokeny', T('Tokens and costs')], ['uspora', T('Time savings')], ['efektivita', T('Efficiency')], ['fable', T('Advisor')], ['graphify', 'Graphify'], ['kvalita', T('Quality')], ['schvalenia', T('Approvals')], ['nastavenia', T('Settings')]];
  const PERIODS = [1, 7, 30, 90];
  // simple mode (default): five tabs; "Advanced" reveals every detailed view (SUBS)
  const SIMPLE_SUBS = [['prehlad', T('Overview')], ['ulohy', T('Tasks')], ['nahlad', T('App preview')], ['org', T('Organization')], ['spotreba', T('Usage')], ['nastavenia', T('Settings')]];
  const EMPTY = T('No data yet - the activity log fills from new Claude Code sessions');
  const STATUS_SK = { IDLE: T('idle'), QUEUED: T('queued'), RUNNING: T('running'), WAITING: T('waiting'), BLOCKED: T('blocked'), REVIEWING: T('in review'), APPROVAL_REQUIRED: T('waiting for approval'), COMPLETED: T('completed'), FAILED: T('failed'), CANCELLED: T('cancelled'), UNKNOWN: T('unknown'), STALE: T('stale') };
  STATUS_SK.IN_PROGRESS = T('running'); STATUS_SK.DONE = T('done'); // task states shown on the Tasks board
  const STATUS_COLOR = { IN_PROGRESS: 'green', DONE: 'green', IDLE: 'slate', QUEUED: 'slate', RUNNING: 'green', WAITING: 'cyan', BLOCKED: 'rose', REVIEWING: 'violet', APPROVAL_REQUIRED: 'amber', COMPLETED: 'green', FAILED: 'rose', CANCELLED: 'slate', UNKNOWN: 'amber', STALE: 'amber' };
  const TELN = { OK: T('Running'), STALE: T('Outdated'), OFF: T('Off'), NO_DATA: T('No data') }; // readable names of the telemetry status codes
  const TEL_COLOR = { OK: 'green', STALE: 'amber', OFF: 'rose', NO_DATA: 'slate' };
  const COLS = ['Backlog', 'Ready', 'In Progress', 'Blocked', 'Review', 'Testing', 'Approval', 'Done', 'Failed', T('Unknown')];
  const TASK_COL = { IN_PROGRESS: 'In Progress', DONE: 'Done', FAILED: 'Failed', UNKNOWN: T('Unknown') };

  const st = {
    data: null, err: '', loading: false, days: PERIODS.includes(Number(lsGet('days'))) ? Number(lsGet('days')) : 30,
    sub: [...SUBS.map((x) => x[0]), 'spotreba'].includes(QS.get('sub') || lsGet('sub')) ? (QS.get('sub') || lsGet('sub')) : 'prehlad', expert: lsGet('expert') === '1' || QS.get('expert') === '1' || (!!QS.get('sub') && !SIMPLE_SUBS.some(([id]) => id === QS.get('sub'))), openDet: new Set(), orgMode: ['active', 'teams'].includes(QS.get('mode')) ? QS.get('mode') : 'tree', orgSel: null, pendSel: QS.get('node') || QS.get('sel') || null, gView: lsGet('gview') === 'graph' || lsGet('gview') === 'list' ? lsGet('gview') : (window.matchMedia && window.matchMedia('(max-width: 720px)').matches ? 'list' : 'graph'), gFilter: 'all', gAll: false, gCollapsed: new Set(), G: { org: null, live: null }, gExpanded: new Set(), gF: { org: { state: 'all', project: 'all', model: 'all', tier: 'all' }, live: { state: 'all', project: 'all', model: 'all', tier: 'all' } }, gQ: '', liveTab: 'runs', drTab: 'ov', rail: false, prevTs: undefined, feedPaused: false, feedFrozen: null, feedSeen: null, feedPend: [], feedTimer: 0, announcer: null,
    fSess: { project: '', family: '', q: '' }, fTask: { project: '', agent: '', q: '', status: '' }, tv: lsGet('tv') === 'list' ? 'list' : 'board', showEmpty: lsGet('showEmpty') === '1', openTask: new Set(), colMore: {}, listMore: 0,
    zoom: (() => { const z = lsGet('zoom'); const n = Number(z); return z && z !== 'fit' && n >= 80 && n <= 200 ? n : 'fit'; })(), fitPct: 100, lastKey: '', seq: 0, timer: 0, root: null, head: null, body: null, tabs: null,
    draft: {}, blSha: {}, busy: new Set(), toast: null, toastEl: null, editItem: null, openEff: new Set(), modal: null, modalEl: null,
  };

  function h(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'type' || k === 'id' || k === 'title' || k === 'placeholder') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  }
  const NA = '–';
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const fmtN = (v) => (num(v) == null ? NA : v.toLocaleString(LOCALE));
  // simple mode: rounded numbers and "≈" for money; advanced mode: exact values
  // numbers follow the UI language (Intl): Slovak uses a decimal comma, "mil." / "tis." and "1,23 $"
  const SKL = window.AIH_LANG === 'sk';
  const nf = (v, min, max) => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: min, maximumFractionDigits: max == null ? min : max }).format(v);
  const fmtTok = (v) => {
    if (num(v) == null) return NA;
    const d = st.expert ? [2, 1] : [1, 0]; // fraction digits for millions / thousands
    if (v >= 1e6) return nf(v / 1e6, d[0]) + (SKL ? ' mil.' : ' M');
    if (v >= 1e3) return nf(v / 1e3, d[1]) + (SKL ? ' tis.' : ' k');
    return String(v);
  };
  const fmtUsd = (v, known = true) => {
    if (known === false || num(v) == null) return NA;
    const digits = st.expert && v < 1 ? 3 : 2, s = nf(v, digits);
    return (st.expert ? '' : '≈ ') + (SKL ? s + ' $' : '$' + s);
  };
  // plural forms: TP('one', 'many', n) - Slovak keeps "one|2-4|5+" in the dictionary entry of the English plural text; {0} is n
  const TP = (one, many, n, ...a) => {
    const fill = (s) => s.replace(/\{(\d)\}/g, (_, i) => [n, ...a][Number(i)]);
    const d = window.AIH_I18N;
    if (SKL && d && typeof d[many] === 'string' && d[many].includes('|')) { const [f1, f2, f5] = d[many].split('|'); return fill(n === 1 ? f1 : n >= 2 && n <= 4 ? f2 : f5); }
    return fill(n === 1 ? one : many);
  };
  const relT = (iso) => {
    const t = Date.parse(iso); if (isNaN(t)) return NA;
    const m = Math.floor(Math.max(0, Date.now() - t) / 60000);
    if (m < 1) return T('just now'); if (m < 60) return TF('{0} min ago', m); if (m < 360) return TF('{0} h ago', Math.floor(m / 60));
    const day0 = (x) => { const dd = new Date(x); dd.setHours(0, 0, 0, 0); return dd.getTime(); };
    const dd = Math.round((day0(Date.now()) - day0(t)) / 864e5);
    return dd <= 0 ? T('today') : dd === 1 ? T('yesterday') : TF('{0} d ago', dd);
  };
  const fmtDay = (key) => { const t = Date.parse(key); return /^\d{4}-\d{2}-\d{2}$/.test(String(key)) && !isNaN(t) ? new Date(t).toLocaleDateString(LOCALE, { timeZone: 'UTC' }) : String(key); };
  // a failed request: never show raw browser / HTTP text
  const errText = (e) => { const m = String((e && e.message) || e); const h2 = /^HTTP (\d+)/.exec(m); return h2 ? T('The Control Center answered with an error') + ' (HTTP ' + h2[1] + ')' : T('Could not reach the Control Center'); };
  const fmtT = (iso) => { const t = Date.parse(iso); return isNaN(t) ? NA : new Date(t).toLocaleString(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const fmtFull = (iso) => { const t = Date.parse(iso); return isNaN(t) ? NA : new Date(t).toLocaleString(LOCALE); };
  const fmtDur = (ms) => { if (num(ms) == null || ms < 0) return NA; const s = Math.round(ms / 1000); if (s < 60) return s + ' s'; const m = Math.floor(s / 60); if (m < 60) return m + ' min ' + (s % 60) + ' s'; const hh = Math.floor(m / 60); return hh + ' h ' + (m % 60) + ' min'; };
  const shortDur = (iso) => { const t = Date.parse(iso); if (isNaN(t)) return NA; const m = Math.floor(Math.max(0, Date.now() - t) / 60000); return m < 1 ? '< 1 min' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
  const liveDur = (startIso) => { const t = Date.parse(startIso); return isNaN(t) ? NA : fmtDur(Math.max(0, Date.now() - t)); };
  const durCell = (r) => (r.status === 'RUNNING' && r.started ? h('span', { 'data-live-start': r.started }, liveDur(r.started)) : fmtDur(r.duration_ms));
  const etaText = (startIso, typ) => {
    const t = Date.parse(startIso); if (isNaN(t) || num(typ) == null) return T('estimate unavailable');
    const rem = typ - (Date.now() - t);
    if (rem > 0) { const m = Math.ceil(rem / 60000); return m < 1 || rem < 60000 ? T('estimate: < 1 min left') : T('estimate: ~') + m + ' min'; }
    return T('running longer than usual (+') + Math.max(1, Math.floor(-rem / 60000)) + ' min)';
  };
  const ETA_TIP = (n) => T('median of ') + n + T(' completed runs - Claude Code does not report agent progress, this is not a percentage of finished work');
  const etaOk = (r) => r && r.status === 'RUNNING' && r.started && r.eta;
  const etaEl = (r, opts = {}) => {
    const e = r.eta;
    if (!etaOk(r)) return opts.dash ? NA : null;
    if (e.quality === 'ESTIMATED' && num(e.typical_ms) != null) {
      return h('span', { class: 'ag-eta', title: ETA_TIP(e.n) }, h('span', { 'data-eta-start': r.started, 'data-eta-typ': String(e.typical_ms) }, etaText(r.started, e.typical_ms)), ' ', q('ESTIMATED'));
    }
    return h('span', { class: 'ag-eta ag-eta-na', title: e.reason || T('estimate unavailable') }, T('estimate unavailable'), opts.reason === false ? null : h('small', null, e.reason || ''));
  };
  // ---- agent self-reports ("step n/m - text"): the agent's own estimate, not a measurement and not a percentage ----
  const TF = (key, ...a) => T(key).replace(/\{(\d)\}/g, (_, i) => a[Number(i)]);
  const STALE_REP_MS = 10 * 60000;
  const REP_TIP = T('self-report of the agent, not a measurement');
  const ageText = (iso) => {
    const t = Date.parse(iso); if (isNaN(t)) return NA;
    const m = Math.floor(Math.max(0, Date.now() - t) / 60000);
    return m < 1 ? T('< 1 min ago') : m < 60 ? TF('{0} min ago', m) : TF('{0} h {1} min ago', Math.floor(m / 60), m % 60);
  };
  const repStale = (iso) => { const t = Date.parse(iso); return !isNaN(t) && Date.now() - t > STALE_REP_MS; };
  const stepOf = (p) => (num(p.done) != null && num(p.total) != null ? p.done + '/' + p.total : num(p.done) != null ? String(p.done) : '');
  const repLine = (p) => { const n = stepOf(p); return (n ? T('step ') + n + (p.text ? ' - ' : '') : '') + (p.text || (n ? '' : T('no text'))); };
  const repShort = (p) => { const n = stepOf(p); return (n ? n + ' · ' : '') + (p.text || ''); };
  const latestRep = (r) => (r && r.progress && r.progress.at ? r.progress : null);
  const ageEl = (p, stale) => h('span', { class: 'ag-rep-age', 'data-rep-at': p.at }, ageText(p.at), stale === false ? null : h('span', { class: 'ag-rep-stale ag-chip ag-c-amber', hidden: !repStale(p.at) }, T('no report for a long time')));
  const repQ = () => h('span', { class: 'ag-q ag-q-estimated', title: REP_TIP }, st.expert ? qLabel('ESTIMATED') : T('estimate'));
  const repBlock = (p) => h('div', { class: 'ag-rep', title: REP_TIP }, h('span', { class: 'ag-rep-t' }, repLine(p)), h('span', { class: 'ag-rep-m' }, ageEl(p), ' ', repQ()));
  const repCell = (r) => {
    if (r.status !== 'RUNNING') return NA;
    const p = latestRep(r);
    return p ? repBlock(p) : h('span', { class: 'ag-faint' }, T('no report'));
  };
  const openRep = new Set();
  const repHist = (r) => {
    const list = (r.reports || []).slice().reverse();
    if (list.length < 2) return null;
    const key = (r.agent_id || r.session_id || '') + '|' + (r.started || '');
    return h('details', { class: 'ag-rephist', open: openRep.has(key), ontoggle: (e) => { if (e.target.open) openRep.add(key); else openRep.delete(key); } },
      h('summary', null, TF('Report history ({0})', list.length)),
      h('ul', null, list.map((x) => h('li', null, h('span', { class: 'ag-rep-t' }, repLine(x)), h('span', { class: 'ag-faint' }, ' · ' + fmtT(x.at) + ' · '), h('span', { class: 'ag-faint', 'data-rep-at': x.at }, ageText(x.at))))));
  };
  // running subordinates (reportsTo, recursive) and their latest report
  const reportsToOf = (a) => [].concat(a.reportsTo || []).flatMap((x) => String(x).split(/[,\s]+/)).filter(Boolean);
  function subsOf(id, d) {
    const all = (d.org && d.org.agents) || [], seen = new Set([id]), out = [], queue = [id];
    while (queue.length) { const cur = queue.shift(); for (const a of all) if (!seen.has(a.id) && reportsToOf(a).includes(cur)) { seen.add(a.id); queue.push(a.id); for (const r of runningOf(a, d)) out.push({ a, r, p: latestRep(r) }); } }
    return out.sort((x, y) => (Date.parse(y.p ? y.p.at : 0) || 0) - (Date.parse(x.p ? x.p.at : 0) || 0));
  }
  const tickDur = () => {
    if (!st.body) return;
    st.body.querySelectorAll('[data-rep-at]').forEach((n) => {
      const iso = n.getAttribute('data-rep-at'), v = ageText(iso), tn = n.firstChild;
      if (tn && tn.nodeType === 3) { if (tn.nodeValue !== v) tn.nodeValue = v; } else if (!n.firstChild) n.textContent = v;
      const sx = n.querySelector('.ag-rep-stale'); if (sx) sx.hidden = !repStale(iso);
    });
    st.body.querySelectorAll('[data-live-start]').forEach((n) => { const v = liveDur(n.getAttribute('data-live-start')); if (n.textContent !== v) n.textContent = v; });
    st.body.querySelectorAll('[data-eta-start]').forEach((n) => { const v = etaText(n.getAttribute('data-eta-start'), Number(n.getAttribute('data-eta-typ'))); if (n.textContent !== v) n.textContent = v; });
  };
  const epochOrIso = (v) => (typeof v === 'number' ? new Date(v * 1000).toISOString() : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? new Date(Number(v) * 1000).toISOString() : v);
  const fmtAge = (hours) => (num(hours) == null ? NA : hours < 48 ? hours + ' h' : Math.round(hours / 24) + ' d');
  const pct = (v) => (num(v) == null ? NA : nf(v * 100, 1) + ' %');
  const family = (m) => { const s = String(m || '').toLowerCase(); return s.includes('fable') ? T('Advisor') : s.includes('opus') ? 'Opus' : s.includes('sonnet') ? 'Sonnet' : s.includes('haiku') ? 'Haiku' : m ? T('Other') : NA; };
  const median = (a) => { const s = a.filter((x) => typeof x === 'number').sort((x, y) => x - y); if (!s.length) return null; const i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };

  const QUAL = { MEASURED: T('measured'), DERIVED: T('derived'), ESTIMATED: T('estimated'), MANUAL: T('entered manually'), UNAVAILABLE: T('unavailable') };
  // simple mode shows only the "estimate" marker; advanced mode shows the full quality label (MEASURED / DERIVED / ...)
  const qLabel = (k) => (SKL ? String(QUAL[k] || k).toUpperCase() : k); // the badge follows the UI language (sk: MERANÉ, ODHAD, ...)
  const q = (k) => (!st.expert ? (k === 'ESTIMATED' ? h('span', { class: 'ag-q ag-q-estimated', title: T('Data quality: ') + QUAL.ESTIMATED }, T('estimate')) : null) : h('span', { class: 'ag-q ag-q-' + k.toLowerCase(), title: T('Data quality: ') + (QUAL[k] || k) }, qLabel(k)));
  const what = () => null; // E5 M9: the single context line lives in the PageHeader (SUBLINE)
  const det = (key, summary, ...kids) => h('details', { class: 'ag-det', open: st.openDet.has(key), ontoggle: (e) => { if (e.target.open) st.openDet.add(key); else st.openDet.delete(key); } }, h('summary', null, summary), h('div', { class: 'ag-det-b' }, ...kids));
  const noh = (c) => { const x = c && c.querySelector && c.querySelector(':scope > h3'); if (x) x.remove(); return c; };
  const STATUS_ICON = { IN_PROGRESS: 'act', RUNNING: 'act', DONE: 'okc', COMPLETED: 'okc', IDLE: 'pause', QUEUED: 'clock', WAITING: 'clock', BLOCKED: 'xc', REVIEWING: 'search', APPROVAL_REQUIRED: 'warn', FAILED: 'xc', CANCELLED: 'pause', UNKNOWN: 'info', STALE: 'warn' };
  // E5 r4 M2: Slovak labels for the default organization (departments and role lines come from ai-house/defaults/org.json, English); unknown/custom text passes through unchanged
  const ORG_SK = { Board: 'Vedenie', Management: 'Riadenie', 'Business and processes': 'Biznis a procesy', Design: 'Dizajn', Engineering: 'Vývoj', Quality: 'Kvalita', Security: 'Bezpečnosť', 'Operations and release': 'Prevádzka a vydania', 'Knowledge and documentation': 'Znalosti a dokumentácia',
    Requester: 'Zadávateľ', 'Product owner': 'Vlastník produktu', 'Final decisions': 'Finálne rozhodnutia', Orchestration: 'Orchestrácia', 'Routing L0–L4': 'Smerovanie L0–L4', 'Product/Project Manager': 'Produktový/projektový manažér', Consolidation: 'Konsolidácia', 'Human Owner': 'Ľudský vlastník',
    'Chairman/CTO': 'Predseda/CTO', 'Critical Problem Solver': 'Riešiteľ kritických problémov', 'Senior Code Reviewer': 'Senior revízor kódu', 'Solution Architect': 'Architekt riešení', 'Business/Process Analyst': 'Biznis/procesný analytik', Requirements: 'Požiadavky', BPMN: 'BPMN',
    'Chief Design Officer': 'Hlavný dizajnér', 'UX/UI Designer': 'UX/UI dizajnér', 'Design Critic': 'Dizajnový kritik', 'Design review': 'Revízia dizajnu', 'Mockups and design tokens': 'Návrhy a dizajnové tokeny', 'Screenshot and Consistency Reviewer': 'Revízia snímok a konzistencie', 'Design Quality Gate recommendation': 'Odporúčanie brány kvality dizajnu',
    'Engineering Lead': 'Vedúci vývoja', Backend: 'Backend', Frontend: 'Frontend', 'Data/Performance': 'Dáta/výkon', 'Android Developer': 'Android vývojár', 'Windows Developer': 'Windows vývojár', 'iOS & macOS Developer': 'iOS a macOS vývojár', 'SharePoint/SPFx Developer': 'SharePoint/SPFx vývojár', 'SharePoint Architect': 'SharePoint architekt',
    'Power Platform': 'Power Platform', 'Power Automate': 'Power Automate', Integration: 'Integrácia', 'Data Architect': 'Dátový architekt', 'Security Architect': 'Bezpečnostný architekt', 'Security Engineer': 'Bezpečnostný inžinier', 'Compliance/GDPR': 'Súlad/GDPR', 'Red Team': 'Red Team', 'Secret check before commit': 'Kontrola tajomstiev pred commitom',
    QA: 'QA', 'Unit/Integration/E2E/Regression': 'Unit/integračné/E2E/regresné', 'End User Simulator': 'Simulátor koncového používateľa', 'Performance review': 'Revízia výkonu', DevOps: 'DevOps', 'Git & version control': 'Git a verzovanie', 'Commits/branches/PRs': 'Commity/vetvy/PR', 'Cost & Licensing': 'Náklady a licencie',
    'Technical Writer': 'Technický pisateľ', 'User Docs': 'Používateľské dokumenty', 'Knowledge Manager': 'Správca znalostí', 'Graphify Knowledge Manager': 'Správca znalostí Graphify', Graph: 'Graf', 'Impact analysis': 'Analýza dopadu', 'Graphify setup & install (after owner approval)': 'Nastavenie a inštalácia Graphify (po schválení vlastníkom)', 'Project graph setup': 'Nastavenie grafu projektu',
    'Strategic Advisor': 'Strategický poradca', 'Product Owner support': 'Podpora vlastníka produktu', 'Requester view': 'Pohľad zadávateľa', '.NET/WinUI/WPF': '.NET/WinUI/WPF', 'Electron/Tauri': 'Electron/Tauri', 'MSIX/installers': 'MSIX/inštalátory', 'Kotlin/Jetpack': 'Kotlin/Jetpack', 'adb testing': 'Testovanie cez adb', 'WebView/hybrid': 'WebView/hybrid', 'WKWebView': 'WKWebView', 'Swift/SwiftUI/AppKit': 'Swift/SwiftUI/AppKit', 'Menu-bar apps': 'Aplikácie v lište' };
  // one translation path for every org label that reaches the graph (departments, divisions, roles): own Slovak table first, then the dictionary
  const OLT = (x) => (SKL && typeof x === 'string' && Object.hasOwn(ORG_SK, x) ? ORG_SK[x] : T(x));
  const OL = (x) => (SKL && typeof x === 'string' && Object.hasOwn(ORG_SK, x) ? ORG_SK[x] : x), OLS = (list, sep) => (list || []).map(OL).join(sep);
  const ico = (name) => (window.AIH_ICON ? window.AIH_ICON(name, 'sm') : h('i', { 'aria-hidden': 'true' }));
  const chip = (status) => h('span', { class: 'ag-chip ag-c-' + (STATUS_COLOR[status] || 'slate') }, ico(STATUS_ICON[status] || 'circ'), STATUS_SK[status] || status || T('unknown'));
  const badge = (text, color) => h('span', { class: 'ag-chip ag-c-' + color }, text);
  const empty = (t) => h('p', { class: 'ag-empty' }, t || EMPTY);
  const card = (title, quality, ...kids) => h('section', { class: 'glass ag-card' }, title ? h('h3', null, title, quality ? q(quality) : null) : null, ...kids);
  function table(cols, rows, label) {
    if (!rows.length) return empty();
    return h('div', { class: 'tablewrap ag-table mc-tblwrap', tabindex: '0', role: 'region', 'aria-label': label || T('Table') },
      h('table', null, h('caption', { class: 'mc-sr' }, label || T('Table')), h('thead', null, h('tr', null, cols.map((c) => h('th', { scope: 'col', class: c.num ? 'ag-num' : c.nw ? 'mc-nw' : null }, h('span', { class: 'ag-th' }, c.h))))),
        h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: cols[i] && cols[i].num ? 'ag-num' : cols[i] && cols[i].nw ? 'mc-nw' : null }, c)))))));
  }
  const kpi = (label, value, note, quality, opts = {}) => h('div', { class: 'glass ag-kpi' + (opts.warn ? ' ag-warn' : '') }, h('div', { class: 'ag-kpi-l' }, label, quality ? q(quality) : null), h('div', { class: 'ag-kpi-v' }, value), note ? h('div', { class: 'ag-kpi-n' }, note) : null);

  async function load(fresh) {
    const my = ++st.seq; st.loading = !st.data; if (st.loading) paint();
    try {
      const r = await fetch('/api/agents?days=' + st.days + (fresh ? '&fresh' : '') + '&lang=' + (window.AIH_LANG === 'sk' ? 'sk' : 'en'), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (my !== st.seq) return;
      st.data = d; st.err = '';
    } catch (e) { if (my !== st.seq) return; st.err = errText(e); }
    st.loading = false;
    const key = st.data ? JSON.stringify(st.data, (k, v) => (k === 'generated' ? undefined : v)) + '|' + st.err : st.err;
    if (key !== st.lastKey) { st.lastKey = key; paint(); } else { paintHead(); paintTitle(); tickDur(); }
    notify();
  }
  function active() { return st.root && st.root.isConnected && !document.hidden; }
  function ensureTimer() {
    if (st.timer) return;
    st.timer = setInterval(() => { if (active()) load(false); else if (!st.root || !st.root.isConnected) { clearInterval(st.timer); st.timer = 0; } }, 5000);
  }
  document.addEventListener('visibilitychange', () => { if (active()) load(false); });
  document.addEventListener('keydown', (e) => {
    if (!st.modal || !st.root || !st.root.isConnected) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeModal(); }
    else if (e.key === 'Tab' && st.modalEl) { const f = [...st.modalEl.querySelectorAll('button:not([disabled])')]; if (!f.length) return; const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || st.modal || !st.root || !st.root.isConnected) return; if (st.orgSel) closeDetail(); else if (st.rail && railOverlay()) openRail(false); });

  function paintHead() {
    const d = st.data, tel = d && d.telemetry;
    const status = tel ? tel.status : st.err ? 'OFF' : 'NO_DATA';
    // E5 M9: the telemetry strip is folded into the status pill of the PageHeader; only a stale log keeps a banner
    st.head.replaceChildren(...[status === 'STALE' ? h('p', { class: 'ag-banner ag-b-amber', role: 'alert' }, T('The activity log is outdated: ') + ((tel && tel.reason) || T('the data may be outdated.'))) : null].filter(Boolean));
  }
  const pillState = () => {
    const d = st.data, tel = d && d.telemetry, status = tel ? tel.status : st.err ? 'OFF' : 'NO_DATA';
    const secs = d && d.generated ? Math.max(0, Math.round((Date.now() - Date.parse(d.generated)) / 1000)) : null;
    const txt = !tel ? (st.err ? T('Monitoring unavailable') : T('Loading…')) : status === 'OK' ? T('Monitoring is running') : (tel.reason || (status === 'STALE' ? T('Monitoring is outdated') : T('Monitoring problem')));
    const tip = [tel ? T('Activity log') + ': ' + (TELN[status] || status) : null, tel && tel.lastEvent ? T('last event ') + fmtFull(tel.lastEvent) : null, d && d.config ? T('Mode') + ': ' + d.config.mode : null, secs != null && secs >= 60 ? T('updated ') + relT(d.generated) : null].filter(Boolean).join(' · ');
    return { cls: status === 'OK' ? 'ok' : status === 'STALE' || status === 'NO_DATA' ? 'wa' : 'er', txt, tip };
  };
  // page title of the current view (the sidebar / breadcrumbs of the shell show where we are; the h1 names the view)
  const ALL_SUBS = [...SUBS.map((x) => x[0]), 'spotreba'];
  const viewTitle = () => (st.sub === 'prehlad' ? T('AI overview') : st.sub === 'nahlad' ? T('Design Studio') : st.sub === 'spotreba' ? T('Usage') : st.sub === 'org' && !st.expert ? T('Organization') : (SUBS.find(([id]) => id === st.sub) || [0, T('Overview')])[1]);
  // E5 M9: ONE PageHeader on every view: title, one context line, actions on the right (status pill + refresh)
  const SUBLINE = { ulohy: T('The tasks the agents received and their state.'), sessions: T('Claude Code sessions and what ran in them.'), schvalenia: T('Requests from agents that need your consent.'), spotreba: T('How many tokens the agents used and what that would cost.'), nastavenia: T('Mode, switches and agents - changes are written locally and audited.'),
    tokeny: T('How many tokens the agents used, by day, model and project, and the API-equivalent cost.'), uspora: T('How much working time the agents saved against your own estimate of the work without AI.'), efektivita: T('How well each agent performs: success, quality, tokens and speed combined into one score.'), fable: T('When the advisor model was called and how the advice turned out.'), graphify: T('How often the project knowledge graphs are queried and how fresh they are.'), kvalita: T('Tests, escalations and skills the agents used.') };
  // 02 / 03 / 04 use the concept's section header (title - rule - meta); every other view keeps the PageHeader (title, one context line, actions)
  const SEC_SUBS = ['prehlad', 'live', 'org'];
  const secTitle = () => (st.sub === 'live' ? T('Live agents · delegation topology') : st.sub === 'org' ? T('Organization') : T('What the agents are doing right now'));
  function secMeta(ps) {
    const d = st.data, day = new Date().toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
    if (d && d.org && engineOk() && st.sub === 'org') { const sp = window.AIH_GRAPH_MODEL.orgModel(d, { t: T, filters: {}, expanded: new Set() }); return [TP('1 agent', '{0} agents', d.org.agents.length), TP('1 division', '{0} divisions', sp.nodes.filter((n) => n.kind === 'division').length), TP('1 project team', '{0} project teams', sp.nodes.filter((n) => n.kind === 'team').length)].join(' · ') + ' · ' + T('grey = structure, purple = advisor, light = selection'); }
    const secs = d && d.generated ? Math.max(0, Math.round((Date.now() - Date.parse(d.generated)) / 1000)) : null;
    if (d && st.sub === 'live' && engineOk()) { const sp = (st.G.live && st.G.live.spec) || specFor('live', d, null); return [day, hhmm(new Date().toISOString()), TP('1 team', '{0} teams', sp.nodes.filter((n) => n.kind === 'team').length) + ' · ' + TP('1 node', '{0} nodes', sp.nodes.length)].join(' · '); }
    return [day, secs != null && secs >= 60 ? T('updated ') + relT(d.generated) : null].filter(Boolean).join(' · ');
  }
  // the title is rebuilt only when its structure changes; a poll that changes only the meta text updates that text node in place (keeps focus, no needless re-announce)
  function paintTitle() {
    const ps = pillState(), line = SUBLINE[st.sub] || null, sec = SEC_SUBS.includes(st.sub), meta = sec ? secMeta(ps) : '';
    const struct = [st.sub, sec ? secTitle() : viewTitle(), line || '', ps.txt + '|' + ps.cls, ps.tip || ''].join('~');
    if (st.titleStruct === struct && st.titleMeta) { const mm = meta ? ' · ' + meta : ''; if (st.titleMeta.textContent !== mm && sec) st.titleMeta.textContent = mm; return; }
    const had = !!(document.activeElement && st.titleEl.contains && st.titleEl.contains(document.activeElement)); st.titleStruct = struct; st.titleMeta = null;
    if (sec) {
      st.titleEl.className = 'ag-titlebar'; const mt = h('span', null, meta ? ' · ' + meta : ''); st.titleMeta = mt;
      st.titleEl.replaceChildren(h('div', { class: 'mc-sec ag-sech' }, h('h1', null, secTitle()), h('i', { 'aria-hidden': 'true' }), h('small', { title: ps.tip }, h('span', { class: 'ag-pd ' + ps.cls, 'aria-hidden': 'true' }), h('span', { role: 'status' }, ps.txt), mt),
        h('button', { type: 'button', class: 'mc-ib', 'data-fk': 'refresh', 'aria-label': T('Refresh agent data'), title: T('Refresh'), onclick: () => load(true) }, ico('refresh'))));
    } else {
      st.titleEl.className = 'mc-page-h'; st.titleMeta = st.titleEl;
      st.titleEl.replaceChildren(h('div', { class: 'mc-ph-main' }, h('h1', null, viewTitle()), line ? h('p', { class: 'mc-sub' }, line) : null),
        h('div', { class: 'mc-ph-acts' }, h('span', { class: 'mc-pill ' + ps.cls, role: 'status', title: ps.tip }, h('i', { 'aria-hidden': 'true' }), ps.txt),
          h('button', { type: 'button', class: 'btn', 'data-fk': 'refresh', 'aria-label': T('Refresh agent data'), onclick: () => load(true) }, ico('refresh'), T('Refresh'))));
    }
    if (had) { const b = st.titleEl.querySelector('[data-fk="refresh"]'); if (b) b.focus(); }
  }
  const pendingN = () => (st.data && st.data.approvals && st.data.approvals.pending) || 0;
  

  function paint() {
    if (!st.root) return;
    const fk = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-fk');
    const selR = fk ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const sy = window.scrollY;
    const scrolls = [...st.body.querySelectorAll('.ag-table')].map((n) => n.scrollLeft);
    const ae = document.activeElement, inBody = ae && st.body.contains(ae);
    const fNode = inBody ? ae.getAttribute('data-node') : null, fClose = inBody && ae.id === 'ag-close', fGraph = inBody && ae.closest && ae.closest('.mc-node') ? ae.closest('.mc-node').getAttribute('data-id') : null;
    const box = (sel) => { const n = st.body.querySelector(sel); return n ? [n.scrollLeft, n.scrollTop] : null; };
    const colSc = [...st.body.querySelectorAll('.ag-colbody')].map((n) => [n.getAttribute('data-col'), n.scrollTop]);
    const bx = { k: box('.ag-kanban'), o: box('.ag-org'), d: box('.ag-detail'), g: box('.ag-g') };
    if (!ALL_SUBS.includes(st.sub)) st.sub = 'prehlad';
    paintHead(); paintTitle(); paintToast();
    const d = st.data; let out;
    if (st.err && !d) out = [h('div', { class: 'glass ag-card ag-err', role: 'alert' }, h('h3', null, T('Could not load agent data')), h('p', null, st.err), h('button', { type: 'button', class: 'btn', onclick: () => load(true) }, T('Try again')))];
    else if (!d) out = [h('div', { class: 'glass ag-card' }, h('p', { class: 'ag-empty', role: 'status' }, T('Loading…')))];
    else if (d.available === false) out = [h('div', { class: 'glass ag-card ag-warn' }, h('h3', null, T('AI Agent Control Center is not available')), h('p', null, d.reason || T('No data available.')))];
    else {
      out = (VIEWS[st.sub] || VIEWS.prehlad)(d).flat(Infinity).filter((x) => x != null && x !== false);
    }
    if (st.err && d) out.unshift(h('p', { class: 'ag-banner ag-b-rose', role: 'alert' }, T('The last refresh failed (') + st.err + T('). Showing the previous data.')));
    // the live preview (an iframe with a one-time ticket) must never be detached and re-attached: that would reload it. Keep its root in place.
    const pvRoot = st.sub === 'nahlad' && window.AIH_PREVIEW ? window.AIH_PREVIEW.root : null;
    if (pvRoot && pvRoot.parentNode === st.body && out.includes(pvRoot)) { [...st.body.childNodes].forEach((n) => { if (n !== pvRoot) n.remove(); }); out.slice(0, out.indexOf(pvRoot)).forEach((n) => st.body.insertBefore(n, pvRoot)); }
    else st.body.replaceChildren(...out);
    [...st.body.querySelectorAll('.ag-table')].forEach((n, i) => { if (scrolls[i]) n.scrollLeft = scrolls[i]; });
    window.scrollTo(0, sy);
    const setBox = (sel, v) => { const n = v && st.body.querySelector(sel); if (n) { n.scrollLeft = v[0]; n.scrollTop = v[1]; } };
    if (st.sub === 'org') applyOrgZoom();
    if (st.sub === 'live') layoutGraph();
    for (const [c, t] of colSc) { const n = st.body.querySelector('.ag-colbody[data-col="' + CSS.escape(c) + '"]'); if (n && t) n.scrollTop = t; }
    setBox('.ag-kanban', bx.k); setBox('.ag-org', bx.o); setBox('.ag-detail', bx.d); setBox('.ag-g', bx.g);
    if (bx.g) layoutGraph();
    if (fNode) { const n = st.body.querySelector('[data-node="' + CSS.escape(fNode) + '"]'); if (n) n.focus({ preventScroll: true }); }
    else if (fClose) { const n = st.body.querySelector('#ag-close'); if (n) n.focus({ preventScroll: true }); }
    if (fk) { const n = st.body.querySelector('[data-fk="' + CSS.escape(fk) + '"]'); if (n) { n.focus(); try { n.setSelectionRange(selR[0], selR[1]); } catch { /* */ } } }
    graphAfterPaint(fGraph);
    titleTruncated();
    if (window.AIH_HOST && window.AIH_HOST.afterPaint) window.AIH_HOST.afterPaint();
  }
  // E5 r2 #12: every truncated text (ellipsis / line clamp) gets the full text as a tooltip
  function titleTruncated() {
    for (const n of st.body.querySelectorAll('.ag-node-task, .ag-meta1, .ag-ti-t, .ag-ti-p, .ag-gn-t, .ag-gn-p, .ag-gn-m, .ag-trunc, .ag-table td, .ag-kpi-n')) {
      if (n.title || !n.offsetParent) continue;
      if (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1) n.title = (n.textContent || '').trim().slice(0, 400);
    }
  }

  // the graph host is persistent (viewport, zoom and focus survive a repaint): after every paint it gets the current spec; leaving the screens destroys it
  function graphAfterPaint(focusId) {
    const kind = st.sub === 'live' || st.sub === 'org' ? st.sub : null;
    for (const k of ['live', 'org']) if (st.G[k] && (k !== kind || st.gView !== 'graph' || !engineOk())) destroyGraph(k);
    if (!kind || st.gView !== 'graph' || !engineOk() || !st.G[kind]) return;
    updateGraph(kind);
    if (focusId) st.G[kind].g.focusNode(focusId);
  }
  const dr = (k, def) => (k in st.draft ? st.draft[k] : def == null ? '' : def);
  const dropDraft = (prefix) => { for (const k of Object.keys(st.draft)) if (k.startsWith(prefix)) delete st.draft[k]; };
  const inp = (k, def, attrs) => h('input', { ...attrs, 'data-fk': k, value: dr(k, def), oninput: (e) => { st.draft[k] = e.target.value; } });
  const sel = (k, def, opts, attrs) => h('select', { ...attrs, 'data-fk': k, onchange: (e) => { st.draft[k] = e.target.value; } }, opts.map(([v, l]) => h('option', { value: v, selected: String(dr(k, def)) === String(v) }, l)));
  const chk = (k, def, label, tip) => h('label', { class: 'ag-tog', title: tip || null }, h('input', { type: 'checkbox', 'data-fk': k, checked: dr(k, def) === true || dr(k, def) === 'true', onchange: (e) => { st.draft[k] = e.target.checked; } }), h('span', null, label));
  const lab = (text, ...kids) => h('label', { class: 'ag-f' }, h('span', null, text), ...kids);
  const labT = (text, tip, ...kids) => h('label', { class: 'ag-f', title: st.expert ? null : tip }, h('span', null, text), ...kids); // human label, the technical key is in the tooltip (E5 m8)
  const RESTART = T('Applies from a new Claude Code session - running sessions do not pick up the change.');
  function paintToast() {
    if (!st.toastEl) return;
    const t = st.toast;
    st.toastEl.replaceChildren(...(t ? [h('div', { class: 'ag-toast ag-t-' + t.kind, role: t.kind === 'err' ? 'alert' : 'status' },
      h('span', null, t.text, t.restart ? h('b', { class: 'ag-restart' }, ' ' + RESTART) : null),
      h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Hide notice'), onclick: () => { st.toast = null; paintToast(); } }, T('Hide')))] : []));
  }
  async function act(path, body, o = {}) {
    const key = o.key || path;
    if (st.busy.has(key)) return;
    st.busy.add(key); st.toast = { kind: 'info', text: T('Saving…') }; paint();
    try {
      const r = await fetch('/api/agents/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIH-Token': TOKEN() }, body: JSON.stringify(body) });
      let j = {}; try { j = await r.json(); } catch { /* empty response */ }
      if (!r.ok || j.ok === false) throw new Error(j.error || 'HTTP ' + r.status);
      st.toast = { kind: 'ok', text: o.ok || T('Saved.'), restart: !!o.restart };
      if (o.draft) dropDraft(o.draft);
      if (o.done) o.done(j);
    } catch (e) { st.toast = { kind: 'err', text: T('Failed: ') + (e instanceof TypeError || /^HTTP \d+/.test(String(e && e.message)) ? errText(e) : String((e && e.message) || e)) }; }
    st.busy.delete(key);
    st.lastKey = ''; await load(true); paint();
  }
  // one button component: every action button carries an icon (default by label), the same 32 px height comes from the shared .btn / .mc-btn rule
  const BTN_ICON = { [T('Acknowledge')]: 'check', [T('Acknowledge all')]: 'checklist', [T('Add task')]: 'plus', [T('Approve')]: 'okc', [T('Change')]: 'set', [T('Disable')]: 'pause', [T('Enable')]: 'play', [T('Export configuration')]: 'dl', [T('Other')]: 'dots', [T('Rate')]: 'check', [T('Record')]: 'plus', [T('Refresh')]: 'refresh', [T('Reject')]: 'xc', [T('Save settings')]: 'check', [T('Save weights')]: 'check', [T('Save')]: 'check' };
  const btn = (label, key, onclick, cls, extra) => { const { icon, ...rest } = extra || {}; const ic = icon || BTN_ICON[label]; return h('button', { type: 'button', class: 'btn ' + (cls || 'sm'), disabled: st.busy.has(key), 'data-fk': 'b:' + key, onclick, ...rest }, st.busy.has(key) ? T('Working…') : [ic ? ico(ic) : null, label]); };

  let modalReturn = null;
  function closeModal() { st.modal = null; if (st.modalEl) { st.modalEl.remove(); st.modalEl = null; } if (modalReturn && modalReturn.isConnected) modalReturn.focus(); modalReturn = null; }
  function openModal({ title, body, actions }) {
    if (st.modalEl) st.modalEl.remove();
    modalReturn = document.activeElement;
    st.modal = { title };
    const dlg = h('div', { class: 'glass ag-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'ag-detail-h' }, h('h3', null, title), h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Close (Esc)'), onclick: closeModal }, T('Close'))),
      body, actions && actions.length ? h('div', { class: 'ag-actions' }, actions.map((a) => h('button', { type: 'button', class: 'btn ' + (a.cls || 'sm'), onclick: () => { closeModal(); a.run(); } }, a.label))) : null);
    st.modalEl = h('div', { class: 'ag-overlay', onclick: (e) => { if (e.target === st.modalEl) closeModal(); } }, dlg);
    st.root.append(st.modalEl);
    const f = dlg.querySelector('.ag-actions button') || dlg.querySelector('button'); if (f) f.focus();
  }
  const confirmBox = (title, text, label, run) => openModal({ title, body: h('p', null, text), actions: [{ label, run }, { label: T('Cancel'), run: () => {} }] });

  const VIEWS = {};

  const sumTok = (rows) => (rows || []).reduce((x, r) => x + ((r.usage && r.usage.total) || 0), 0);
  const sumUsd = (rows) => { const ok = (rows || []).filter((r) => r.usdKnown !== false && num(r.usd) != null); return ok.length ? ok.reduce((x, r) => x + r.usd, 0) : null; };
  const goSub = (id) => { st.orgSel = null; if (window.AIH_NAVIGATE) window.AIH_NAVIGATE(id); else { st.sub = id; lsSet('sub', id); if (st.pendSel && (id === 'live' || id === 'org')) { st.orgSel = st.pendSel; st.pendSel = null; st.drTab = 'ov'; } paint(); } };
  const decideApproval = (r, decision) => act('approval/decide', { id: r.id, decision, note: (st.draft['ap:' + r.id] || '').trim() || undefined }, { key: 'ap:' + r.id, ok: decision === 'APPROVED' ? T('Request approved.') : T('Request rejected.'), draft: 'ap:' + r.id });
  // Time saved is NOT a measurement: baseline (the CEO's own estimate or your manual one) minus the human time with AI
  const savedTile = (d) => { const Tt = (d.timeSavings && d.timeSavings.totals) || {}; return Tt.withData > 0 ? fmtDur(Tt.saved_ms) : T('not measured yet'); };
  const savedNote = (d) => {
    const Tt = (d.timeSavings && d.timeSavings.totals) || {};
    return h('span', null, T("estimate - based on the CEO's own baseline estimates; edit baselines in Time savings"),
      Tt.withData > 0 ? h('span', { class: 'ag-faint' }, ' · ' + TP('1 item with your own baseline (MANUAL)', '{0} items with your own baseline (MANUAL)', Tt.manualBaselines || 0) + ', ' + TP('1 with the CEO estimate (ESTIMATED)', '{0} with the CEO estimate (ESTIMATED)', Tt.estimatedBaselines || 0)) : null,
      ' ', h('button', { type: 'button', class: 'btn sm', onclick: () => goSub('uspora') }, T('Time savings')));
  };
  // E5 M6: a one-line summary in the tile, the method (baselines, counts) in an info tooltip
  const infoTip = (id, text) => { const tip = h('span', { class: 'ag-info-t', id, role: 'tooltip', hidden: true }, text); const b = h('button', { type: 'button', 'aria-label': T('How this is estimated'), 'aria-describedby': id, onclick: () => { tip.hidden = !tip.hidden; }, onblur: () => { tip.hidden = true; }, onkeydown: (e) => { if (e.key === 'Escape') tip.hidden = true; }, onmouseenter: () => { tip.hidden = false; }, onmouseleave: () => { tip.hidden = true; } }, 'i'); return h('span', { class: 'ag-info' }, b, tip); };
  const savedBrief = (d) => {
    const Tt = (d.timeSavings && d.timeSavings.totals) || {};
    const how = T("estimate - based on the CEO's own baseline estimates; edit baselines in Time savings") + (Tt.withData > 0 ? ' · ' + TP('1 item with your own baseline (MANUAL)', '{0} items with your own baseline (MANUAL)', Tt.manualBaselines || 0) + ', ' + TP('1 with the CEO estimate (ESTIMATED)', '{0} with the CEO estimate (ESTIMATED)', Tt.estimatedBaselines || 0) : '');
    return h('span', null, T('estimate from baselines'), infoTip('ag-saved-tip', how), ' ', h('button', { type: 'button', class: 'btn sm ghost', onclick: () => goSub('uspora') }, T('Time savings')));
  };
  // ---- live activity feed (overview, right column; A11Y F5): newest runs first; the list itself is aria-live="off" and a separate polite announcer
  // gets at most ONE batched message per ~5 s; "Pause" freezes both the list and the announcements (WCAG 2.2.2) ----
  const feedEvents = (d) => {
    const L = d.live || {}, out = [];
    for (const r of L.agents || []) out.push({ key: 'a:' + r.agent_id + ':' + r.status, at: r.started, st: r.status, who: r.agent_type || 'agent', text: r.description || '', sub: r.project || '' });
    for (const r of L.recent || []) out.push({ key: 'r:' + r.agent_id + ':' + r.status, at: r.finished || r.started, st: r.status, who: r.agent_type || 'agent', text: r.description || '', sub: r.project || '' });
    return out.filter((e) => !isNaN(Date.parse(e.at))).sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  };
  // internal Claude Code helper runs (not delegations) stay out of the feed by default (E5 M6, like F6 on the Prehľad home)
  const isInternalRun = (e) => /^internal|^unknown$/.test(String(e.who));
  const FEED_MAX = 12;
  const feedLine = (e) => e.who + ' - ' + (STATUS_SK[e.st] || e.st);
  function feedAnnounce(list) {
    const ids = list.map((e) => e.key);
    if (!st.feedSeen) { st.feedSeen = new Set(ids); return; }
    const fresh = list.filter((e) => !st.feedSeen.has(e.key)); fresh.forEach((e) => st.feedSeen.add(e.key));
    if (st.feedPaused || !fresh.length) return;
    st.feedPend.push(...fresh);
    if (!st.feedTimer) st.feedTimer = setTimeout(() => {
      st.feedTimer = 0; const p = st.feedPend.splice(0); if (!p.length || st.feedPaused || !st.announcer) return;
      st.announcer.textContent = TP('1 new event', '{0} new events', p.length) + ': ' + feedLine(p[0]);
    }, 5000);
  }
  function feedPanel(d) {
    const all = st.feedPaused && st.feedFrozen ? st.feedFrozen : feedEvents(d);
    const internalN = all.filter(isInternalRun).length, list = (st.feedInternal ? all : all.filter((e) => !isInternalRun(e))).slice(0, FEED_MAX);
    if (!st.feedPaused) feedAnnounce(list);
    const tm = (iso) => { const t = new Date(iso), td = new Date(); return (t.toDateString() === td.toDateString() ? '' : t.toLocaleDateString(LOCALE, { day: 'numeric', month: 'numeric' }) + ' ') + t.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: st.feedPaused ? '2-digit' : undefined }); };
    const tone = { COMPLETED: 'ok', RUNNING: 'ac', FAILED: 'er', BLOCKED: 'er', WAITING: 'wa', STALE: 'wa', APPROVAL_REQUIRED: 'wa' };
    return h('aside', { class: 'mc-panel ag-feed', 'aria-labelledby': 'ag-feed-h' },
      h('div', { class: 'mc-ph' }, h('h2', { id: 'ag-feed-h' }, T('Live activity')), st.feedPaused ? h('span', { class: 'mc-why' }, T('Paused')) : h('span', { class: 'mc-live' }, h('i', { 'aria-hidden': 'true' }), T('Live')),
        h('div', { class: 'r' }, h('button', { type: 'button', class: 'btn sm', 'data-fk': 'feedpause', 'aria-pressed': String(st.feedPaused), onclick: () => { st.feedPaused = !st.feedPaused; st.feedFrozen = st.feedPaused ? all : null; st.feedPend = []; paint(); } }, T('Pause')))),
      list.length ? h('ul', { class: 'mc-feed', role: 'log', 'aria-live': 'off', 'aria-label': T('Live activity') }, list.map((e) => h('li', { 'data-q': '1' },
        h('span', { class: 'mono ag-feed-t' }, tm(e.at)), h('span', { class: 'ag-feed-b' }, h('span', { class: 'ag-feed-who' }, e.who), h('span', { class: 'ag-st ag-feed-st ' + (tone[e.st] || 'id') }, ico(STATUS_ICON[e.st] || 'circ'), STATUS_SK[e.st] || e.st), e.text ? h('span', { class: 'ag-feed-x' }, e.text) : null, e.sub ? h('span', { class: 'mono ag-feed-x' }, e.sub) : null))))
        : h('p', { class: 'ag-empty' }, EMPTY),
      internalN ? h('div', { class: 'ag-feed-more' }, h('button', { type: 'button', class: 'btn sm ghost', 'aria-pressed': String(!!st.feedInternal), onclick: () => { st.feedInternal = !st.feedInternal; paint(); } }, st.feedInternal ? T('Hide internal sessions') : TP('+1 internal session', '+{0} internal sessions', internalN))) : null);
  }
  // ---- Mission Control v2 helpers (screens 02-05): model comparison, attention items, token numbers, small SVG charts (no inline styles anywhere) ----
  const famLow = (m) => { const s = String(m || '').toLowerCase(); return s.includes('fable') ? 'fable' : s.includes('opus') ? 'opus' : s.includes('sonnet') ? 'sonnet' : s.includes('haiku') ? 'haiku' : ''; };
  const famLabel = (low) => (low === 'fable' ? T('Advisor') : low ? cap(low) : NA);
  const orgAgent = (d, id) => (((d.org || {}).agents) || []).find((a) => a.id === id) || null;
  const runsAll = (d) => ((d.live || {}).agents) || [];
  const cfgFam = (a) => (a && a.model && a.model !== 'inherit' ? famLow(a.model) : '');
  // the API carries no project display names, so the folder slug is Title Cased (names come only from data, never from a hard-coded list)
  const slugOf = (p) => String(p || '').split('/').filter(Boolean).pop() || '';
  const projName = (p) => { const b = slugOf(p); return b.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' '); };
  const projectNamesOf = (d) => { const o = {}, add = (p) => { if (p) o[p] = projName(p); }; for (const r of runsAll(d)) add(r.project); for (const a of ((d.org || {}).agents) || []) Object.keys((a.stats && a.stats.projects) || {}).forEach(add); for (const x of [...(d.sessions || []), ...(d.tasks || [])]) add(x.project); for (const r of ((d.live || {}).sessions) || []) add(r.project); return o; };
  // configured (agent file) vs recorded (token usage of the run): a mismatch is shown, the cause is never guessed
  function modelCmp(r, d) {
    const a = orgAgent(d, r.agent_type), cfg = cfgFam(a), used = famLow(r.model), rec = famLow(r.modelRecorded);
    return { cfg, used, recorded: rec, src: r.modelSource || '', mismatch: !!(cfg && used && cfg !== used), changed: !!(rec && used && rec !== used) };
  }
  const freshOf = (u) => (u ? (num(u.fresh) != null ? u.fresh : (u.input || 0) + (u.output || 0) + (u.cache_creation || 0)) : null);
  function runLabel(r, d) { const g = instGroup(r.agent_type, d), i = g.runs.findIndex((x) => x.agent_id === r.agent_id); return (r.agent_type || 'agent') + (g.total > 1 && i >= 0 ? ' #' + (i + 1) : ''); }
  // the duration is formatted here from lastEventAt (one format everywhere); the server's staleLabel is only the fallback
  const staleText = (r) => (r.lastEventAt && !isNaN(Date.parse(r.lastEventAt)) ? TF('stale · {0}', shortDur(r.lastEventAt)) : r.staleLabel || T('Possibly stale run'));
  const staleSub = (r) => [staleText(r), projName(r.project), r.lastEventAt ? T('last event ') + fmtT(r.lastEventAt) : null].filter(Boolean).join(' · ');
  // what needs the owner: failed tasks, blocked / stale runs, model mismatches (AI things only - approvals are one line, decided elsewhere)
  function attentionOf(d) {
    const out = [], A = d.attention || {};
    for (const t of A.failed || []) out.push({ kind: 'failed', tone: 'r', icon: 'xc', title: T('Task failed: ') + (t.description || T('(no description)')), sub: [t.agent, projName(t.project), shortDur(t.finished || t.created)].filter((x) => x && x !== NA).join(' · '), at: t.finished || t.created, node: 'fail:' + t.task_id, task: t.task_id });
    for (const r of runsAll(d)) {
      const rl = runLabel(r, d), mc = modelCmp(r, d);
      if (r.status === 'BLOCKED') out.push({ kind: 'blocked', tone: 'a', icon: 'clock', title: TF('Blocked run: {0}', rl), sub: [r.description, projName(r.project), liveDur(r.started)].filter(Boolean).join(' · '), at: r.started, node: 'run:' + r.agent_id });
      else if (r.status === 'STALE' || r.stale) out.push({ kind: 'stale', tone: r.staleLevel === 'lost' ? 'r' : 'a', icon: 'clock', title: TF('Possibly stale run: {0}', rl), sub: staleSub(r), at: r.lastEventAt || r.started, node: 'run:' + r.agent_id });
      if (mc.mismatch && r.status === 'RUNNING') out.push({ kind: 'mismatch', tone: 'a', icon: 'warn', title: TF('Model mismatch: {0}', rl), sub: TF('Configured {0}, recorded {1}', famLabel(mc.cfg), famLabel(mc.used)), at: r.started, node: 'run:' + r.agent_id });
    }
    const rank = { r: 0, a: 1 };
    const sorted = out.sort((x, y) => rank[x.tone] - rank[y.tone] || (Date.parse(y.at) || 0) - (Date.parse(x.at) || 0));
    const CAP = 5, fl = sorted.filter((x) => x.kind === 'failed');
    if (fl.length <= CAP) return sorted;
    const drop = new Set(fl.slice(CAP)), rest = sorted.filter((x) => !drop.has(x));
    rest.push({ kind: 'more', tone: 'a', icon: 'xc', title: TP('+1 more failed task', '+{0} more failed tasks', fl.length - CAP), sub: '', more: fl.length - CAP, node: null });
    return rest;
  }
  const attN = (att) => att.reduce((n, a) => n + (a.more || 1), 0);
  const pendingOf = (d) => (((d.approvals || {}).requests) || []).filter((r) => r.status === 'PENDING').sort((x, y) => (Date.parse(y.created) || 0) - (Date.parse(x.created) || 0));
  // tokens: value = NEW tokens (input + output + cache writes); cache reads and the processed total are separate; backfilled history is not "today"
  function tokInfo(d) {
    const o = d.overview || {}, t = o.tokensToday || {}, w = o.tokens7d || {}, bf = t.backfill || {};
    return { fresh: num(t.fresh) != null ? t.fresh : t.value, cache: t.cacheRead, processed: t.processed, bf: bf.value || 0, bfProc: bf.processed || 0, bfN: bf.events || 0, week: num(w.fresh) != null ? w.fresh : w.value, corrected: !!t.corrected, legacy: num(t.fresh) == null && !t.corrected };
  }
  const tokParts = (v) => { const s = fmtTok(v), i = s.lastIndexOf(' '); return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : [s, '']; };
  const dayShort = (key) => { const t = Date.parse(key); return /^\d{4}-\d{2}-\d{2}$/.test(String(key)) && !isNaN(t) ? new Date(t).toLocaleDateString(LOCALE, { day: 'numeric', timeZone: 'UTC' }) : String(key); };
  // horizontal share bar as SVG (width = attribute, not an inline style)
  const pbar = (pct, cls) => svgEl('svg', { class: 'ag-pb', viewBox: '0 0 100 8', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' }, [svgEl('rect', { class: 'ag-pb-bg', x: 0, y: 0, width: 100, height: 8, rx: 3 }), svgEl('rect', { class: 'ag-pb-i' + (cls ? ' ' + cls : ''), x: 0, y: 0, width: Math.max(0, Math.min(100, pct)), height: 8, rx: 3 })]);
  // day columns: rows = [{ key, v }]; the unit (mil. / tis.) is chosen from the maximum
  function dayChart(rows, label) {
    const W = 552, H = 114, L = 34, R = 548, base = 96, top = 8, max = Math.max(1, ...rows.map((r) => r.v)), unit = max >= 1e6 ? 1e6 : 1e3, step = Math.pow(10, Math.floor(Math.log10(max / unit))), nice = Math.ceil(max / unit / step) * step, ticks = 4;
    const kids = [], bw = Math.min(26, (R - L - 8) / rows.length - 6), gap = (R - L - 8) / rows.length;
    for (let i = 0; i <= ticks; i++) { const y = base - (base - top) * i / ticks; kids.push(svgEl('line', { class: 'ag-gl', x1: L, x2: R, y1: y, y2: y })); const tv = nice * i / ticks, tx = svgEl('text', { x: L - 8, y: y + 4, 'text-anchor': 'end' }); tx.textContent = nf(tv, tv < 10 && tv % 1 ? 1 : 0); kids.push(tx); }
    rows.forEach((r, i) => {
      const hgt = Math.max(r.v > 0 ? 2 : 0, (base - top) * r.v / unit / nice), x = L + 6 + i * gap + (gap - bw) / 2;
      kids.push(svgEl('rect', { class: 'ag-bar-d', x: x.toFixed(1), y: (base - hgt).toFixed(1), width: bw.toFixed(1), height: hgt.toFixed(1), rx: 2 }));
      const tx = svgEl('text', { x: (x + bw / 2).toFixed(1), y: 111, 'text-anchor': 'middle' }); tx.textContent = dayShort(r.key); kids.push(tx);
    });
    return svgEl('svg', { class: 'ag-chart', viewBox: '0 0 ' + W + ' ' + H, width: '100%', height: String(H), role: 'img', 'aria-label': label }, kids);
  }
  const unitLabel = (rows) => (Math.max(0, ...rows.map((r) => r.v)) >= 1e6 ? T('Million tokens / day') : T('Thousand tokens / day'));
  const tag = (text, cls) => h('span', { class: 'mc-tag' + (cls ? ' ' + cls : '') }, text);
  const estTag = () => tag(qLabel('ESTIMATED'), 'o');
  const kpiCard = (cls, label, big, unit, rows) => h('div', { class: 'mc-kpi' + (cls ? ' ' + cls : '') }, h('div', { class: 'mc-kpi-t' + (String(label).length > 14 ? ' ag-long' : '') }, h('span', null, label), h('b', { class: 'num' }, big, unit ? h('small', null, unit) : null)), rows.filter(Boolean).map(([k, v, tn]) => h('div', { class: 'mc-kr' }, h('span', null, k), h('b', { class: tn || null }, v))));
  const secHead = (title, ...kids) => h('div', { class: 'mc-sec' }, h('span', null, title), h('i', { 'aria-hidden': 'true' }), ...kids);
  const alRow = (a, acts) => h('div', { class: 'mc-al ln ' + a.tone, 'data-q': '1' }, h('span', { class: 'mc-al-i' }, ico(a.icon)), h('div', null, h('b', null, a.title), a.sub ? h('small', null, a.sub) : null), h('div', { class: 'ag-al-acts' }, acts));
  const openNode = (id, sub) => { st.pendSel = id; goSub(sub || 'live'); };

  // ---- 02 Overview of the AI team: KPI strip (5 cards), what needs you (AI only + one approvals line), usage, models, who works now, live feed ----
  VIEWS.prehlad = (d) => {
    const o = d.overview || {}, tel = d.telemetry || {}, tc = d.telemetryCorrections || null;
    const org = (d.org && d.org.agents) || [], runs = runsAll(d), working = runs.filter((r) => r.status === 'RUNNING');
    const att = attentionOf(d), pend = pendingOf(d), tk = tokInfo(d), TS = (d.timeSavings && d.timeSavings.totals) || {};
    const failedN = ((d.attention && d.attention.failed) || []).length, blockedN = runs.filter((r) => r.status === 'BLOCKED').length, staleN = runs.filter((r) => r.status === 'STALE' || r.stale).length;
    const concurrent = (((d.live || {}).groups) || []).filter((g) => g.total > 1).reduce((x, g) => x + g.total, 0), projectsN = new Set(working.map((r) => r.project).filter(Boolean)).size;
    const mism = runs.filter((r) => r.status === 'RUNNING' && modelCmp(r, d).mismatch), m0 = mism[0] ? modelCmp(mism[0], d) : null;
    const problems = failedN + blockedN + staleN;
    const [tn, tu] = tokParts(tk.fresh), saved = num(TS.saved_ms) != null && TS.withData > 0 ? TS.saved_ms : null, sh = saved == null ? null : saved >= 36e5 ? [nf(saved / 36e5, saved >= 36e6 ? 0 : 1), 'h'] : [String(Math.round(saved / 6e4)), 'min'];
    const kpis = h('section', { class: 'mc-kpis c5', 'aria-label': T('Key figures') },
      kpiCard('', T('Working now'), fmtN(working.length), '/ ' + org.length, [[T('Concurrent runs'), fmtN(concurrent)], [T('Active projects'), fmtN(projectsN)]]),
      kpiCard(problems ? 'bad' : '', T('Problems'), fmtN(problems), '', [[T('Failed'), fmtN(failedN), failedN ? 'r' : ''], [T('Blocked'), fmtN(blockedN), blockedN ? 'a' : ''], staleN ? [T('No signal'), fmtN(staleN), 'a'] : null]),
      kpiCard('', tk.legacy ? T('Tokens today (processed)') : T('New tokens today'), tn, tu, [[T('Cache reads'), fmtTok(tk.cache)], [T('Processed'), fmtTok(tk.processed)], tk.bf > 0 ? [T('Backfilled history'), fmtTok(tk.bf)] : null]),
      kpiCard('', T('Time saved'), sh ? sh[0] : NA, sh ? sh[1] : '', [[T('Estimate'), estTag()], [T('Tasks done'), fmtN(o.tasksDone)]]),
      kpiCard(mism.length ? 'bad' : '', T('Model mismatch'), fmtN(mism.length), '', [[T('Configured'), m0 ? famLabel(m0.cfg) : NA], [T('Recorded'), m0 ? famLabel(m0.used) : NA, m0 ? 'a' : '']]));
    const notes = [];
    if (tk.bf > 0 || tc) notes.push(h('p', { class: 'ag-note1' }, ico('info'), tk.bf > 0 ? tag('BACKFILL') : null, tc ? tag(T('recalculated')) : null,
      infoTip('ag-corr-tip', [tk.bf > 0 ? TF('Backfilled history ({0} new tokens, {1} events) is not counted as today: those tokens come from older sessions.', fmtTok(tk.bf), fmtN(tk.bfN)) : null, tc ? T('Recalculated when read: cumulative agent events are counted once, model comes from real usage.') + ' ' + TF('{0} superseded events, {1} models corrected, {2} backfilled events. The activity log itself is never rewritten.', fmtN(tc.superseded), fmtN(tc.modelFixed), fmtN(tc.backfillEvents)) : null].filter(Boolean).join(' '))));
    const alarms = [...att.map((a) => a.kind === 'more' ? alRow(a, [h('button', { type: 'button', class: 'btn', onclick: () => showFailed() }, T('Show failed tasks'))]) : alRow(a, [h('button', { type: 'button', class: 'btn', onclick: () => openNode(a.node) }, a.kind === 'stale' ? T('Check') : T('Detail')), a.task ? btn(T('Acknowledge'), 'ack:' + a.task, () => act('ack', { ids: [a.task] }, { key: 'ack:' + a.task, ok: T('Task acknowledged.') }), 'sm') : null])),
      tel.status && tel.status !== 'OK' ? alRow({ tone: 'r', icon: 'warn', title: T('The activity log is not healthy'), sub: tel.reason || T('the data may be outdated.') }, null) : null].filter(Boolean);
    const hiddenN = (d.attention && d.attention.hiddenFailed) || 0, showFailed = () => { st.fTask.status = 'FAILED'; st.colMore = {}; st.listMore = 0; goSub('ulohy'); };
    const need = h('section', { class: 'mc-card', id: 'ag-todo', tabindex: '-1', 'aria-label': T('Waiting for you') }, secHead(T('Needs your attention · AI only'), h('small', null, String(attN(att)))),
      alarms.length ? h('div', { class: 'mc-alarms' }, alarms) : h('p', { class: 'ag-empty', role: 'status' }, T('All fine - nothing is waiting for you')),
      hiddenN > 0 ? h('p', { class: 'ag-faint ag-hid' }, TP('1 failed task hidden (retried, acknowledged or older than 7 days)', '{0} failed tasks hidden (retried, acknowledged or older than 7 days)', hiddenN) + ' ', h('button', { type: 'button', class: 'btn sm', onclick: showFailed }, T('Show failed tasks'))) : null,
      pend.length ? h('div', { class: 'mc-al ln ag-al-apr' }, h('span', { class: 'mc-al-i ag-mute' }, ico('okc')), h('div', null, h('b', null, TP('1 approval is waiting for you', '{0} approvals are waiting for you', pend.length)), h('small', null, T('Approvals are decided in their own view, not duplicated here'))), h('button', { type: 'button', class: 'btn', onclick: () => goSub('schvalenia') }, T('Open approvals'))) : null);
    // usage: new tokens per day (14 days, cache reads excluded) and the model split of the period
    const days = ((d.usage && d.usage.byDay) || []).slice(-14).map((r) => ({ key: r.key, v: freshOf(r.usage ? { ...r.usage, fresh: r.fresh } : null) || 0 }));
    const fam = ((d.usage && d.usage.byFamily) || []).map((r) => ({ key: famLow(r.key), v: num(r.fresh) != null ? r.fresh : freshOf(r.usage) || 0 })).filter((r) => r.v > 0), famSum = fam.reduce((x, r) => x + r.v, 0);
    const usage = h('div', { class: 'ag-row2' },
      h('section', { class: 'mc-card' }, secHead(TP('Token usage · 1 day', 'Token usage · {0} days', days.length)),
        days.length >= 2 ? [h('div', { class: 'ag-chartw' }, dayChart(days, TF('New tokens per day over the last {0} days', days.length))), h('small', { class: 'ag-faint' }, unitLabel(days) + ' · ' + T('new tokens, cache reads excluded') + (tk.week != null ? ' · ' + T('week') + ' ' + fmtTok(tk.week) : ''))] : empty()),
      h('section', { class: 'mc-card' }, secHead(T('Models')),
        fam.length ? fam.sort((x, y) => y.v - x.v).map((r) => h('div', { class: 'ag-mrow' }, h('span', null, famLabel(r.key)), h('span', { class: 'ag-bar-o', role: 'img', 'aria-label': Math.round(r.v / famSum * 100) + T(' % of the usage') }, pbar(Math.round(r.v / famSum * 100), 'ag-m-' + r.key)), h('b', { class: 'mono' }, Math.round(r.v / famSum * 100) + ' %'))) : empty(),
        mism.length ? h('div', { class: 'mc-al ag-mal' }, h('span', { class: 'mc-al-i' }, ico('warn')), h('div', null, h('b', null, TP('1 model mismatch', '{0} model mismatches', mism.length)), h('small', null, runLabel(mism[0], d) + ' · ' + famLabel(m0.cfg) + ' ≠ ' + famLabel(m0.used)))) : null));
    const now = h('section', { 'aria-label': T('Working now') }, secHead(T('Working now') + ' · ' + working.length, h('small', null, h('button', { type: 'button', class: 'ag-lnk', onclick: () => goSub('live') }, T('Open Live agents') + ' →'))),
      working.length ? h('div', { class: 'mc-working' }, working.slice(0, 12).map((r) => h('div', { class: 'mc-wk', 'data-q': '1' }, h('b', null, runLabel(r, d), ' ', h('time', { class: 'mono' }, '· ', durCell(r))), h('small', null, [r.description, projName(r.project)].filter(Boolean).join(' · '))))) : h('p', { class: 'ag-faint' }, T('No agent is working right now.')));
    const recs = (d.improvements || []).filter((i) => i.kind !== 'unused').slice(0, 3);
    const left = [need, usage, now, recs.length && !st.expert ? card(T('Recommendations'), null, h('ul', { class: 'ag-list' }, recs.map((i) => h('li', null, i.text)))) : null, ...(st.expert ? VIEWS.prehladExpert(d) : [])];
    return [kpis, ...notes, h('div', { class: 'ag-ov' }, h('div', { class: 'ag-ov-l' }, left), feedPanel(d))];
  };
  VIEWS.spotreba = (d) => {
    const U = d.usage || {}, fa = d.fable || {};
    const tot = sumTok(U.byFamily);
    if (!tot) return [what(T('how many tokens and how much money the agents used.')), empty()];
    const bars = (rows, top, label, keyFn) => {
      rows = (rows || []).filter((r) => r.usage && r.usage.total > 0).map((r) => ({ key: keyFn ? keyFn(r.key) : r.key, t: r.usage.total })).sort((x, y) => y.t - x.t);
      if (!rows.length) return null;
      const sum = rows.reduce((x, r) => x + r.t, 0), shown = rows.slice(0, top), rest = rows.slice(top);
      if (rest.length) shown.push({ key: T('others') + ' (' + rest.length + ')', t: rest.reduce((x, r) => x + r.t, 0) });
      const max = Math.max(...shown.map((r) => r.t));
      return h('ul', { class: 'ag-hbars', 'aria-label': label }, shown.map((r) => h('li', null, h('span', { class: 'ag-hb-k', title: String(r.key) }, String(r.key)),
        h('span', { class: 'ag-bar-o', role: 'img', 'aria-label': Math.round(r.t / sum * 100) + T(' % of the usage') }, pbar(Math.max(2, Math.round(r.t / max * 100)))),
        h('span', { class: 'ag-hb-v' }, fmtTok(r.t) + ' · ' + Math.round(r.t / sum * 100) + ' %'))));
    };
    const fam = (U.byFamily || []).filter((r) => r.usage && r.usage.total > 0);
    const opus = fam.find((r) => family(r.key) === 'Opus');
    const days = (U.byDay || []).slice(-30), dmax = Math.max(1, ...days.map((r) => (r.usage && r.usage.total) || 0));
    const block = (title, node) => (node ? card(title, null, node) : null);
    return [
      what(T('how much work the agents did in tokens (the pieces of text an AI processes) and what it would cost on pay-per-use API pricing. This is not an invoice.')),
      h('div', { class: 'ag-grid' },
        kpi(T('Tokens'), fmtTok(tot), null),
        kpi(T('Cost'), fmtUsd(sumUsd(U.byFamily), true), T('API equivalent, not an invoice')),
        kpi(T('Advisor share'), num(fa.share) == null ? NA : Math.round(fa.share * 100) + ' %', [num(fa.activations) ? T('activations: ') + fa.activations : null, fa.unplanned > 0 ? h('span', { class: 'ag-kpi-flag' }, ' · ' + T('unplanned: ') + fa.unplanned) : null]),
        kpi(T('Time saved'), savedTile(d), savedBrief(d), 'ESTIMATED')),
      block(T('Who used how much'), bars(U.byAgent, 8, T('Usage by agent'))),
      block(T('By project'), bars(U.byProject, 6, T('Usage by project'))),
      block(T('By model'), fam.length ? h('div', null, bars(fam, 8, T('Usage by model'), (k) => family(k)), opus ? h('p', { class: 'ag-faint' }, T('Opus is the most expensive - it should only do planning and review.')) : null) : null),
      days.length >= 2 ? card(T('Daily trend'), null, dayChart(days.map((r) => ({ key: r.key, v: (r.usage && r.usage.total) || 0 })), TP('Daily token usage over the last day', 'Daily token usage over the last {0} days', days.length))) : null,
      det('spotr', T('Detailed table'), [usageTable(T('By model family'), U.byFamily), usageTable(T('By model'), U.byModel), usageTable(T('By agent'), U.byAgent), usageTable(T('By project'), U.byProject), usageTable(T('By day'), U.byDay)]),
    ];
  };
  // advanced mode: extra cards below the v2 overview (subscription limits, recommendations, what Claude Code does not provide) + the numbers of the old overview
  VIEWS.prehladExpert = (d) => {
    const o = d.overview || {}, sub = d.subscription || {}, fa = d.fable || {}, tk = tokInfo(d);
    const dis = (o.tasksOpen || 0) + (o.tasksDone || 0) === 0;
    return [
      h('div', { class: 'ag-grid' },
        kpi(T('Active sessions'), fmtN(o.activeSessions), T('RUNNING or WAITING'), 'MEASURED'),
        kpi(T('Running agents'), fmtN(o.runningAgents), T('subagents in state RUNNING'), 'MEASURED'),
        kpi(tk.legacy ? T('Tokens today (processed)') : T('New tokens today'), fmtTok(tk.fresh), T('input + output + cache writes; cache reads: ') + fmtTok(tk.cache) + T(' · processed: ') + fmtTok(tk.processed), 'MEASURED'),
        (o.tokens7d && o.tokens7d.value == null) ? kpi(T('New tokens 7 days'), NA, (o.tokens7d.reason || T('The value is not available.')), o.tokens7d.quality || 'UNAVAILABLE') : kpi(T('New tokens 7 days'), fmtTok(tk.week), null, 'MEASURED'),
        kpi(T('Tasks done / open'), fmtN(o.tasksDone) + ' / ' + fmtN(o.tasksOpen), dis ? T('no tasks yet') : null, 'MEASURED'),
        kpi(T('Advisor activations'), fmtN(fa.activations), T('token share ') + pct(fa.share), 'DERIVED', { warn: fa.unplanned > 0 }),
        kpi(T('Approvals (guard)'), fmtN(o.approvals), T('escalations: ') + fmtN(o.escalations), 'MEASURED'),
        kpi(T('Stale graphs'), fmtN(o.graphs && o.graphs.stale), TP('of 1 graph (> 72 h)', 'of {0} graphs (> 72 h)', (o.graphs && o.graphs.count) || 0), 'MEASURED', { warn: o.graphs && o.graphs.stale > 0 })),
      h('div', { class: 'ag-cols' },
        card(T('Subscription (limits)'), sub.quality === 'MEASURED' ? 'MEASURED' : 'UNAVAILABLE',
          sub.quality === 'MEASURED'
            ? h('div', null, h('p', null, h('b', null, T('5 h: ')), num(sub.five_hour_pct) == null ? NA : sub.five_hour_pct + ' %', sub.five_hour_resets ? h('span', { class: 'ag-faint' }, T(' · refresh ') + fmtFull(epochOrIso(sub.five_hour_resets))) : null),
              h('p', null, h('b', null, T('7 days: ')), num(sub.seven_day_pct) == null ? NA : sub.seven_day_pct + ' %', sub.seven_day_resets ? h('span', { class: 'ag-faint' }, T(' · refresh ') + fmtFull(epochOrIso(sub.seven_day_resets))) : null),
              h('p', { class: 'ag-faint' }, T('State at ') + fmtFull(sub.at) + T(' · source: ') + (sub.source || NA)))
            : h('div', null, h('p', null, h('b', null, T('unavailable'))), h('p', { class: 'ag-faint' }, sub.reason || T('The value is not available.')))),
        card(T('Recommendations for improvement'), 'DERIVED',
          (d.improvements || []).length ? h('ul', { class: 'ag-list' }, d.improvements.map((i) => h('li', null, h('span', { class: 'ag-kind' }, i.kind), ' ', i.text))) : empty(T('No recommendations.')))),
      card(T('What Claude Code does not provide'), 'UNAVAILABLE',
        (d.unavailable || []).length ? h('ul', { class: 'ag-list' }, d.unavailable.map((u) => h('li', null, h('b', null, u.metric), h('span', { class: 'ag-faint' }, ' – ' + u.why)))) : empty(T('Nothing.'))),
    ];
  };

  function rateForm(r) {
    if (!r.agent_id) return NA;
    const k = 'rt:' + r.agent_id;
    // E5 r4 N9: ONE inline control - five score buttons, a click records the rating (no select + extra button)
    return h('span', { class: 'ag-inl ag-rate', role: 'group', 'aria-label': T('Rate') + ' ' + r.agent_id }, [1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Run rating ') + r.agent_id + ': ' + n, onclick: () => act('rating', { run: r.agent_id, score: n }, { key: k, ok: T('Rating recorded (MANUAL).'), draft: k }) }, String(n))));
  }
  // ---- live agent graph (PLAN 4.5, prototype 02): tiers as rows, state indicator + word, current task, duration (MEASURED), delegation edges ----
  // Accessible alternative (A11Y F2): "List" = a real tree (role="tree", aria-level / posinset / setsize) with the same data; both support the keyboard,
  // every node is one control with a full name ("Developer A, Standard, Running, Task: ..., delegated by: Architect"); edges are aria-hidden, the delegation is in the name.
  const TIER_ORDER = ['top', 'senior', 'standard', 'light'];
  const TIER_CLS = { top: 'pr', senior: 'da', standard: 'te', light: 'ln' };
  const tierName = (t) => (t === 'top' ? T('Top tier') : t === 'senior' ? T('Senior tier') : t === 'standard' ? T('Standard tier') : t === 'light' ? T('Light tier') : T('No tier'));
  const G_STATE = { RUNNING: [T('running'), 'ok', 'act'], WAITING: [T('waiting'), 'wa', 'clock'], FAILED: [T('failed'), 'er', 'xc'], IDLE: [T('idle'), 'id', 'pause'], NEVER: [T('not used yet'), 'id', 'circ'] };
  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const WAIT_ST = ['WAITING', 'QUEUED', 'APPROVAL_REQUIRED', 'BLOCKED', 'REVIEWING', 'STALE'];
  function gModel(d) {
    const O = d.org || { people: [], agents: [] }, L = d.live || { agents: [], recent: [], sessions: [] };
    const ceo = (O.people || []).find((p) => p.id === 'ceo');
    const ids = new Set((O.agents || []).map((a) => a.id));
    const failedAg = new Set(((d.attention && d.attention.failed) || []).map((t) => t.agent)); // unacknowledged failed tasks of the agent (server side: retried / old ones are already left out)
    const nodes = [], reps = new Map();
    const sessRun = (L.sessions || []).some((s) => s.status === 'RUNNING');
    nodes.push({ id: 'ceo', name: ceo ? ceo.name : T('CEO / Chief Orchestrator'), tier: 'top', role: OL((ceo && ceo.roles && ceo.roles[0]) || ''), state: sessRun ? 'RUNNING' : 'IDLE', task: '', start: null, model: '', parent: null, root: true, a: { id: 'ceo', name: ceo ? ceo.name : T('CEO / Chief Orchestrator'), roles: ceo ? ceo.roles : [], pseudo: true } });
    for (const a of O.agents || []) {
      const runs = (L.agents || []).filter((r) => r.agent_type === a.id);
      const run = runs.filter((r) => r.status === 'RUNNING').sort((x, y) => Date.parse(x.started) - Date.parse(y.started))[0];
      const last = (L.recent || []).filter((r) => r.agent_type === a.id).sort((x, y) => (Date.parse(y.finished || y.started) || 0) - (Date.parse(x.finished || x.started) || 0))[0];
      const state = run ? 'RUNNING' : runs.some((r) => WAIT_ST.includes(r.status)) ? 'WAITING' : failedAg.has(a.id) ? 'FAILED' : a.stats && a.stats.runs > 0 ? 'IDLE' : 'NEVER';
      const p = run ? latestRep(run) : null, wr = run || runs[0] || last;
      const par = reportsToOf(a).find((x) => x !== a.id && ids.has(x)) || 'ceo';
      const grp = instGroup(a.id, d), base = a.name && a.name !== a.id ? a.name : a.id, tier = TIER_ORDER.includes(a.tier) ? a.tier : null;
      if (grp.total >= 2) {
        grp.runs.forEach((r, i) => { const rp = latestRep(r); nodes.push({ id: instId(a.id, r), name: base + ' ' + (i + 1) + '/' + grp.total, tier, role: OL((a.roles || [])[0] || ''), state: 'RUNNING', task: (rp && rp.text) || r.description || '', start: r.started, model: r.model || (a.model && a.model !== 'inherit' ? a.model : ''), project: r.project || '', parent: par, a, inst: { run: r, i: i + 1, n: grp.total } }); });
        if (grp.more) nodes.push({ id: a.id + '#more', name: base, tier, role: OL((a.roles || [])[0] || ''), state: 'RUNNING', task: MORE_TXT(grp.more), start: null, model: '', parent: par, a, more: grp.more });
        reps.set(a.id, instId(a.id, grp.runs[0])); continue;
      }
      nodes.push({ id: a.id, name: a.name && a.name !== a.id ? a.name : a.id, tier: TIER_ORDER.includes(a.tier) ? a.tier : null, role: OL((a.roles || [])[0] || ''), state, task: (p && p.text) || (wr && wr.description) || '', start: run ? run.started : null, model: (run && run.model) || (a.model && a.model !== 'inherit' ? a.model : ''), parent: par, a });
    }
    for (const n of nodes) if (reps.has(n.parent)) n.parent = reps.get(n.parent); // the reporting line of an agent with several instances ends at its first instance
    const byId = new Map(nodes.map((n) => [n.id, n]));
    // depth in the reporting hierarchy (cycle-safe) and "active + their parents" (E5 M4 default view)
    for (const n of nodes) { let dpt = 0, c = n, guard = 0; while (c && c.parent && byId.has(c.parent) && guard++ < 20) { c = byId.get(c.parent); dpt++; } n.depth = dpt; }
    for (const n of nodes) if (n.root || ['RUNNING', 'WAITING', 'FAILED'].includes(n.state)) { let c = n, guard = 0; while (c && guard++ < 20) { c.act = true; c = c.parent ? byId.get(c.parent) : null; } }
    return { nodes, byId, hiddenN: nodes.filter((n) => !n.act).length };
  }
  const gVis = (n) => (st.gFilter === 'all' ? st.gAll || !!n.act : n.state === st.gFilter);
  function gLabel(n, byId) {
    const p = n.parent && byId.get(n.parent);
    return [n.name, tierName(n.tier), cap(G_STATE[n.state][0]), n.task ? T('Task: ') + n.task : null, n.project ? T('Project: ') + n.project : null, p ? (n.state === 'RUNNING' ? T('delegated by') : T('reports to')) + ': ' + p.name : null].filter(Boolean).join(', ');
  }
  const nodeKey = (n) => (n.more ? n.a.id : n.id);
  function pickNode(id) { st.orgSel = st.orgSel === id ? null : id; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); }
  const gState = (n) => { const [w, c, i] = G_STATE[n.state]; return h('span', { class: 'ag-st ' + c }, ico(i), cap(w)); };
  const gDur = (n) => (n.state === 'RUNNING' && n.start ? h('span', { class: 'mono', 'data-live-start': n.start }, liveDur(n.start)) : null);
  function gNodeEl(n, byId, tab) {
    return h('button', { type: 'button', class: 'ag-gn ag-tier-' + (n.tier || 'none') + (st.orgSel === nodeKey(n) ? ' on' : ''), 'data-node': n.id, 'data-parent': n.parent, 'data-q': '1', 'data-inst': n.inst ? '1' : null, 'aria-pressed': String(st.orgSel === nodeKey(n)), 'aria-label': gLabel(n, byId), tabindex: tab ? '0' : '-1', hidden: !gVis(n), onclick: () => pickNode(nodeKey(n)) },
      h('span', { class: 'ag-gn-n' }, n.name),
      n.tier || n.role ? h('span', { class: 'mc-chip ' + (TIER_CLS[n.tier] || 'ln') }, (n.tier ? tierName(n.tier) : '') + (n.tier && n.role ? ' · ' : '') + (n.role || '')) : null,
      h('span', { class: 'ag-gn-s' }, gState(n), gDur(n)),
      n.model ? h('span', { class: 'mono ag-gn-m' }, n.model) : null,
      n.project ? h('span', { class: 'ag-gn-p' }, n.project) : null,
      h('span', { class: 'ag-gn-t' }, n.task || T('No current task')));
  }
  function svgEl(tag, attrs, kids) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); for (const c of kids || []) if (c) e.appendChild(c); return e; }
  function gGraph(m) {
    // levels top-down (depth in the reporting tree), siblings side by side in tree order, so a parent's children stay together
    const kids = new Map(); for (const n of m.nodes) if (!n.root) (kids.get(n.parent) || kids.set(n.parent, []).get(n.parent)).push(n);
    const order = [], seenN = new Set(), dfs = (n) => { if (seenN.has(n.id)) return; seenN.add(n.id); order.push(n); (kids.get(n.id) || []).forEach(dfs); }; dfs(m.nodes[0]); m.nodes.forEach(dfs);
    const byDepth = new Map(); for (const n of order) (byDepth.get(n.depth) || byDepth.set(n.depth, []).get(n.depth)).push(n);
    const rows = [...byDepth.entries()].sort((x, y) => x[0] - y[0]).map(([dp, l]) => [dp, l]).filter(([, l]) => l.length);
    const first = (m.nodes.find((n) => nodeKey(n) === st.orgSel && gVis(n)) || m.nodes.find(gVis) || {}).id;
    const host = h('div', { class: 'ag-g', role: 'region', tabindex: '0', 'aria-label': T('Organization chart') + ' - ' + T('scrollable'), },
      svgEl('svg', { class: 'ag-g-edges', 'aria-hidden': 'true', focusable: 'false' }),
      // E5 r2 #2: inactive nodes are NOT rendered (a `hidden` attribute would be reset by the search filter, which toggles every [data-q] element)
      rows.filter(([, l]) => l.some(gVis)).map(([dp, l]) => h('div', { class: 'ag-g-row', role: 'group', 'aria-label': dp === 0 ? T('Orchestrator') : T('Level ') + dp }, l.filter(gVis).map((n) => gNodeEl(n, m.byId, n.id === first)))));
    host.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      const b = e.target.closest && e.target.closest('.ag-gn'); if (!b) return;
      const all = [...host.querySelectorAll('.ag-gn')].filter((x) => !x.hidden), box = (x) => x.getBoundingClientRect(), c = box(b), mid = (r) => r.left + r.width / 2;
      let to = null;
      if (e.key === 'Home') to = all[0]; else if (e.key === 'End') to = all[all.length - 1];
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const row = all.filter((x) => Math.abs(box(x).top - c.top) < 8).sort((x, y) => box(x).left - box(y).left), i = row.indexOf(b);
        to = row[i + (e.key === 'ArrowRight' ? 1 : -1)];
      } else {
        const dir = e.key === 'ArrowDown' ? 1 : -1, cand = all.filter((x) => (box(x).top - c.top) * dir > 8);
        if (cand.length) { const rowTop = cand.reduce((a, x) => (Math.abs(box(x).top - c.top) < Math.abs(a - c.top) ? box(x).top : a), box(cand[0]).top); to = cand.filter((x) => Math.abs(box(x).top - rowTop) < 8).sort((x, y) => Math.abs(mid(box(x)) - mid(c)) - Math.abs(mid(box(y)) - mid(c)))[0]; }
      }
      if (to) { e.preventDefault(); all.forEach((x) => { x.tabIndex = -1; }); to.tabIndex = 0; to.focus(); }
    });
    return host;
  }
  // edges are measured from the laid-out nodes (so wrapping / zoom never breaks them); a dashed, moving edge = an open delegation (the child has a RUNNING run)
  function layoutGraph() {
    const host = st.body && st.body.querySelector('.ag-g'); if (!host) return;
    const svg = host.querySelector('svg.ag-g-edges'); if (!svg) return;
    svg.replaceChildren(); svg.setAttribute('width', String(host.scrollWidth)); svg.setAttribute('height', String(host.scrollHeight));
    const hb = host.getBoundingClientRect();
    host.querySelectorAll('.ag-gn[data-parent]').forEach((el) => {
      if (el.hidden) return; const par = host.querySelector('.ag-gn[data-node="' + CSS.escape(el.getAttribute('data-parent')) + '"]'); if (!par || par.hidden) return;
      const pr = par.getBoundingClientRect(), cr = el.getBoundingClientRect(); if (cr.top <= pr.bottom) return;
      const x1 = pr.left + pr.width / 2 - hb.left + host.scrollLeft, y1 = pr.bottom - hb.top + host.scrollTop, x2 = cr.left + cr.width / 2 - hb.left + host.scrollLeft, y2 = cr.top - hb.top + host.scrollTop, ym = Math.max(y1 + 6, y2 - 14);
      svg.append(svgEl('path', { class: 'ag-edge' + (el.getAttribute('aria-label').includes(T('delegated by')) ? ' open' : ''), d: 'M' + x1 + ' ' + y1 + 'V' + ym + 'H' + x2 + 'V' + y2 }));
    });
  }
  // List mode: the search box keeps the matching nodes and their reporting chain
  function listFilter(m) {
    const q = (st.gQ || '').trim().toLowerCase(); if (!q) return m;
    const keep = new Set(), hit = (n) => [n.name, n.id, n.role, n.task, n.model].some((x) => String(x || '').toLowerCase().includes(q));
    for (const n of m.nodes) if (hit(n)) { let c = n, g = 0; while (c && g++ < 20) { keep.add(c.id); c = c.parent ? m.byId.get(c.parent) : null; } }
    keep.add(m.nodes[0].id); return { ...m, nodes: m.nodes.filter((n) => keep.has(n.id)) };
  }
  function gTree(m) {
    const kids = new Map(); for (const n of m.nodes) if (!n.root) { (kids.get(n.parent) || kids.set(n.parent, []).get(n.parent)).push(n); }
    const flat = [];
    const walk = (n, level, pos, size, trail) => {
      const ch = (kids.get(n.id) || []).filter((x) => !trail.has(x.id));
      flat.push({ n, level, pos, size, ch: ch.length });
      if (ch.length && !st.gCollapsed.has(n.id)) ch.forEach((c, i) => walk(c, level + 1, i + 1, ch.length, new Set([...trail, c.id])));
    };
    walk(m.nodes[0], 1, 1, 1, new Set(['ceo']));
    const treeHidden = (x) => (st.gFilter === 'all' ? !gVis(x.n) : !gVis(x.n) && !x.ch);
    const vis = flat.filter((x) => !treeHidden(x));
    const first = (vis.find((x) => nodeKey(x.n) === st.orgSel) || vis[0] || flat[0]).n.id;
    const li = (x) => {
      const { n } = x, open = !st.gCollapsed.has(n.id);
      return h('li', { role: 'treeitem', class: 'ag-ti ag-lv' + Math.min(8, x.level - 1) + ' ag-tier-' + (n.tier || 'none') + (st.orgSel === nodeKey(n) ? ' on' : ''), 'data-node': n.id, 'data-q': '1', 'data-lv': String(Math.min(8, x.level - 1)), tabindex: n.id === first ? '0' : '-1', hidden: st.gFilter === 'all' ? !gVis(n) : !gVis(n) && !x.ch,
        'aria-level': String(x.level), 'aria-posinset': String(x.pos), 'aria-setsize': String(x.size), 'aria-selected': String(st.orgSel === nodeKey(n)), 'aria-expanded': x.ch ? String(open) : null, 'aria-label': gLabel(n, m.byId),
        onclick: () => pickNode(nodeKey(n)) },
        x.ch ? ico(open ? 'down' : 'right') : h('span', { class: 'ag-ti-sp' }), h('b', null, n.name.replace(/ (\d+)\/\d+$/, ' #$1')), n.tier ? h('span', { class: 'mc-chip ' + TIER_CLS[n.tier] }, tierName(n.tier)) : null, gState(n), gDur(n), n.project ? h('span', { class: 'ag-ti-p mono' }, n.project) : null, n.task ? h('span', { class: 'ag-ti-t' }, n.task) : null);
    };
    const tree = h('ul', { class: 'ag-tree', role: 'tree', 'aria-label': T('Organization chart') }, vis.map(li));
    tree.addEventListener('keydown', (e) => {
      const it = e.target.closest && e.target.closest('[role="treeitem"]'); if (!it) return;
      const all = [...tree.querySelectorAll('[role="treeitem"]')].filter((x) => !x.hidden), i = all.indexOf(it), id = it.getAttribute('data-node'), lv = Number(it.getAttribute('aria-level'));
      const go = (x) => { if (x) { e.preventDefault(); all.forEach((y) => { y.tabIndex = -1; }); x.tabIndex = 0; x.focus(); } };
      const exp = it.getAttribute('aria-expanded');
      if (e.key === 'ArrowDown') go(all[i + 1]); else if (e.key === 'ArrowUp') go(all[i - 1]); else if (e.key === 'Home') go(all[0]); else if (e.key === 'End') go(all[all.length - 1]);
      else if (e.key === 'ArrowRight') { if (exp === 'false') { e.preventDefault(); st.gCollapsed.delete(id); paint(); } else if (exp === 'true') go(all[i + 1]); }
      else if (e.key === 'ArrowLeft') { if (exp === 'true') { e.preventDefault(); st.gCollapsed.add(id); paint(); } else { let j = i - 1; while (j >= 0 && Number(all[j].getAttribute('aria-level')) >= lv) j--; go(all[j]); } }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickNode(id); }
    });
    return tree;
  }
  function liveGraph(d) {
    const m = gModel(d), nodes = m.nodes, shown = nodes.filter(gVis).length;
    const selN = st.orgSel ? (nodes.find((n) => n.id === st.orgSel) || nodes.find((n) => n.a && n.a.id === st.orgSel)) : null, sel = selN ? selN.a : null;
    const seg = (label, opts, val, pick) => h('div', { class: 'mc-seg', role: 'group', 'aria-label': label }, opts.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(val === v), onclick: () => pick(v) }, l)));
    const head = h('div', { class: 'mc-ph' }, h('h2', null, T('Organization and delegation')), h('span', { class: 'mc-live' }, h('i', { 'aria-hidden': 'true' }), T('Live')),
      h('div', { class: 'r' }, TIER_ORDER.map((t) => h('span', { class: 'mc-chip ' + TIER_CLS[t] }, tierName(t))), h('span', { class: 'mc-why' }, T('A dashed line = an open delegation'))));
    const ctl = h('div', { class: 'mc-acts ag-gctl' },
      seg(T('State filter'), [['all', T('All')], ['RUNNING', cap(T('running'))], ['WAITING', cap(T('waiting'))], ['FAILED', cap(T('failed'))]], st.gFilter, (v) => { st.gFilter = v; paint(); }),
      seg(T('Organization view'), [['graph', T('Graph')], ['list', T('List')]], st.gView, (v) => { st.gView = v; lsSet('gview', v); paint(); }),
      h('span', { class: 'mc-why', role: 'status' }, shown + T(' of ') + nodes.length),
      st.gFilter === 'all' && m.hiddenN ? h('button', { type: 'button', class: 'btn sm ghost', 'aria-pressed': String(st.gAll), onclick: () => { st.gAll = !st.gAll; paint(); } }, st.gAll ? T('Hide inactive') : TP('+1 hidden', '+{0} hidden', m.hiddenN)) : null);
    const body = st.gView === 'list' ? gTree(listFilter(m)) : gGraph(m);
    return h('div', { class: 'mc-has-detail' + (sel ? ' open' : '') }, h('section', { class: 'mc-panel', 'aria-label': T('Organization and delegation') }, head, h('div', { class: 'mc-pb' }, ctl), body), sel ? detail(sel, d, selN.inst) : null);
  }

  // ================= Mission Control v2: graph screens 03 (Organization) and 04 (Live agents) + drawer 05 =================
  // The graph engine (mc/graph.js + mc/graph-model.js) draws one persistent SVG per screen; this file only feeds it a spec on every poll and keeps the drawer / filters.
  // Without the engine (script missing) the previous DOM graph / org chart (liveLegacy / orgLegacy) is shown, so the page never goes blank.
  const engineOk = () => !!(window.AIH_GRAPH && window.AIH_GRAPH_MODEL && typeof window.AIH_GRAPH.create === 'function');
  const graphIdOf = (id) => (id && String(id).includes('#') ? 'run:' + String(id).split('#')[1] : id);
  function delegToday(d) {
    const M = window.AIH_GRAPH_MODEL; let n = 0;
    if (M && M.delegations) { for (const x of M.delegations(d).values()) n += x.today || 0; return n; }
    return (((d.live || {}).delegations) || []).reduce((x, y) => x + (y.today || 0), 0);
  }
  // live.delegations carries toRun (the run that received the delegation): the "N×" pill belongs to that run, not to the first run of the same type
  function pillsPerRun(spec, d) {
    const L = d.live || {}; if (!Array.isArray(L.delegations)) return spec;
    const nodeOfRun = new Map(spec.nodes.filter((n) => n.kind === 'run').map((n) => [n.runId, n]));
    for (const x of L.delegations) {
      const n = x.toRun && nodeOfRun.get(x.toRun); if (!n) continue;
      const key = x.from + '>' + x.to, edges = spec.edges.filter((e) => e.kind === 'recorded' && e.pair === key); if (!edges.length) continue;
      const anyNew = edges.some((e) => e.isNew);
      for (const e of edges) { if (e.to === n.id) { e.today = x.today || 0; e.lastTs = Date.parse(x.lastTs) || e.lastTs; e.isNew = anyNew; } else { e.today = 0; e.isNew = false; } }
    }
    for (const e of spec.edges) if (e.kind === 'recorded') e.count = e.today || 0; // one window everywhere: today (the KPI, the pill and the drawer agree)
    return spec;
  }
  function specFor(kind, d, selected) {
    const M = window.AIH_GRAPH_MODEL, o = { t: OLT, projectNames: projectNamesOf(d), filters: st.gF[kind], expanded: st.gExpanded, selected: selected || null, prevMaxDelegationTs: st.prevTs };
    return kind === 'org' ? M.orgModel(d, o) : pillsPerRun(M.liveModel(d, o), d);
  }
  function ensureGraph(kind) {
    if (st.G[kind]) return st.G[kind];
    const host = h('div', { class: 'ag-ghost ag-ghost-' + kind }), G = { host, g: null, spec: null, busy: false, again: false };
    G.g = window.AIH_GRAPH.create(host, { t: T, kind, label: kind === 'org' ? T('Organization chart') : T('Delegation topology'),
      onSelect: (id) => { if (id == null) { if (st.orgSel) { st.orgSel = null; paint(); } } else pickGraph(id); },
      onToggle: (id) => toggleBucket(id), onEscape: () => { if (st.orgSel) closeDetail(); } });
    return (st.G[kind] = G);
  }
  function destroyGraph(kind) { const G = st.G[kind]; if (!G) return; try { G.g.destroy(); } catch { /* already gone */ } if (G.host.parentNode) G.host.remove(); st.G[kind] = null; }
  const effQuery = () => st.gQ || ((document.querySelector && document.querySelector('#mc-search-in')) || {}).value || '';
  // every poll: same topology = no re-layout (only states / numbers change), the viewport stays where the user left it
  async function updateGraph(kind) {
    const G = st.G[kind]; if (!G || !st.data) return;
    if (G.busy) { G.again = true; return; }
    G.busy = true;
    try {
      do {
        G.again = false; const sel = graphIdOf(st.orgSel), spec = specFor(kind, st.data, sel); G.spec = spec;
        await G.g.setData(spec);
        if (kind === 'live') st.prevTs = spec.stats.maxDelegationTs;
        G.g.select(sel && spec.nodes.some((n) => n.id === sel) ? sel : null); G.g.highlight(effQuery().trim());
      } while (G.again);
    } catch { /* the previous picture stays; the list view is always available */ }
    G.busy = false;
  }
  function pickGraph(id) { st.orgSel = id; st.drTab = 'ov'; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); }
  function toggleBucket(id) { if (st.gExpanded.has(id)) st.gExpanded.delete(id); else st.gExpanded.add(id); updateGraph('org'); }
  function focusAfterClose(id) {
    const kind = st.sub === 'org' ? 'org' : 'live', G = engineOk() && st.gView === 'graph' ? st.G[kind] : null;
    if (G) {
      G.g.select(null); const gid = graphIdOf(id), sp = G.spec; let t = sp ? null : gid;
      if (sp) t = sp.nodes.some((n) => n.id === gid) ? gid : (sp.nodes.find((n) => n.members && n.members.includes(gid)) || {}).id || null; // an agent inside a collapsed department: its department
      if (t) G.g.focusNode(t); return;
    }
    const n = id && st.body.querySelector('[data-node="' + CSS.escape(id) + '"]'); if (n) n.focus();
  }

  // ---- selection -> what the drawer shows ----
  const WAIT_RUN = ['WAITING', 'QUEUED', 'REVIEWING', 'APPROVAL_REQUIRED'];
  function agentState(id, d) {
    const a = orgAgent(d, id), runs = runsAll(d).filter((r) => r.agent_type === id), failed = new Set((((d.attention || {}).failed) || []).map((t) => t.agent));
    return runs.some((r) => r.status === 'RUNNING') ? 'RUNNING' : runs.some((r) => WAIT_RUN.includes(r.status)) ? 'WAITING' : runs.some((r) => r.status === 'BLOCKED') ? 'BLOCKED' : failed.has(id) ? 'FAILED' : a && a.stats && a.stats.runs > 0 ? 'IDLE' : 'NEVER';
  }
  const curSpec = (kind, d) => { const G = st.G[kind]; return (G && G.spec) || (engineOk() ? specFor(kind, d, null) : null); };
  function resolveSel(id, d) {
    if (!id) return null;
    if (id === 'ceo') return { kind: 'ceo' }; if (id === 'owner') return { kind: 'owner' };
    if (id.startsWith('adv:')) { // fixed advisor under the CEO; while it works it carries its run (copies: adv:<id>@<runId>)
      const [aid, rid0] = id.slice(4).split('@'), a = orgAgent(d, aid); if (!a) return null;
      const lsp = rid0 ? null : st.G.live && st.G.live.spec, rid = rid0 || ((lsp && (lsp.nodes.find((n) => n.id === id) || {}).runId) || '');
      const r = rid ? (runsAll(d).find((x) => x.agent_id === rid) || (((d.live || {}).recent) || []).find((x) => x.agent_id === rid)) : null;
      return r ? { kind: 'agent', a, r, type: r.agent_type, advisor: true } : { kind: 'agent', a, advisor: true }; }
    const runId = id.startsWith('run:') ? id.slice(4) : id.includes('#') ? id.split('#')[1] : null;
    if (runId) { const r = runsAll(d).find((x) => x.agent_id === runId) || (((d.live || {}).recent) || []).find((x) => x.agent_id === runId); return r ? { kind: 'agent', a: orgAgent(d, r.agent_type), r, type: r.agent_type } : null; }
    if (id.startsWith('fail:')) { const f = (((d.attention || {}).failed) || []).find((t) => t.task_id === id.slice(5)); return f ? { kind: 'agent', a: orgAgent(d, f.agent), f, type: f.agent } : null; }
    if (id.startsWith('more:')) { const a = orgAgent(d, id.slice(5)); return a ? { kind: 'agent', a } : null; }
    if (id.startsWith('dept:') || id.startsWith('div:') || id.startsWith('team:')) {
      const sp = curSpec('org', d), node = sp && sp.nodes.find((n) => n.id === id); return node ? { kind: id.startsWith('team:') ? 'team' : 'bucket', node, spec: sp } : null;
    }
    const a = orgAgent(d, id.split('#')[0]); return a ? { kind: 'agent', a } : null;
  }
  const hhmm = (iso) => { const t = Date.parse(iso); return isNaN(t) ? NA : new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }); };
  const kvRows = (pairs) => h('div', { class: 'mc-kv' }, pairs.filter(Boolean).flatMap(([k, v]) => [h('span', null, k), h('b', null, v == null || v === '' ? NA : v)]));
  const dsec = (title, ...kids) => h('div', { class: 'mc-dsec' }, title, ...kids);
  const chipList = (list) => h('div', { class: 'mc-chips ag-chips-sm' }, list.map((x) => h('span', { class: 'mc-chip pill' }, x)));
  const dHead = (icon, title, sub) => h('div', { class: 'mc-dh' }, h('span', { class: 'mc-hi' }, ico(icon)), h('div', null, h('b', null, ...[].concat(title)), sub ? h('small', null, sub) : null), h('button', { type: 'button', class: 'mc-ib', id: 'ag-close', 'aria-label': T('Close detail (Esc)'), onclick: closeDetail }, ico('x')));
  const STATE_TAG = { RUNNING: ['running', 'g'], FAILED: ['failed', 'r'], BLOCKED: ['blocked', 'a'], WAITING: ['waiting', 'a'], STALE: ['stale', 'a'], IDLE: ['idle', ''], NEVER: ['not used yet', ''] };
  const stateTag = (s) => { const [k, c] = STATE_TAG[s] || STATE_TAG.IDLE; return tag(cap(T(k)), c); };
  const stateChip = (s, txt) => h('span', { class: 'mc-chip pill' }, h('i', { class: s === 'RUNNING' ? 'g' : s === 'FAILED' ? 'r' : s === 'IDLE' || s === 'NEVER' ? 'n' : 'a', 'aria-hidden': 'true' }), txt);
  const parentOfRun = (r, d) => { const t = (d.tasks || []).find((x) => x.task_id === r.task_id); return (t && t.parent_agent) || 'ceo'; };
  const sessOf = (sid, d) => [...(((d.live || {}).sessions) || []), ...(d.sessions || [])].find((s) => s.session_id === sid) || null;
  const sid4 = (sid) => (sid ? 's-' + String(sid).slice(-4) : NA);

  // one timeline from what is recorded: run start, the agent's own self-reports (ESTIMATE), a stale signal, finished runs - nothing is invented
  function timelineOf(sel, d) {
    const ev = [], { a, r } = sel, id = (a && a.id) || sel.type;
    if (r) {
      ev.push({ at: r.started, tone: 'o', text: T('Took over the task') + (parentOfRun(r, d) !== 'ceo' ? ' · ' + parentOfRun(r, d) : '') });
      for (const x of r.reports || []) ev.push({ at: x.at, tone: '', text: repLine(x), est: true });
      if (r.status === 'STALE' || r.stale) ev.push({ at: r.lastEventAt || r.started, tone: 'a', text: staleText(r) });
      if (r.finished) ev.push({ at: r.finished, tone: r.status === 'FAILED' ? 'a' : '', text: STATUS_SK[r.status] || r.status });
    } else {
      for (const x of (((d.live || {}).recent) || []).filter((y) => y.agent_type === id).slice(0, 6)) ev.push({ at: x.finished || x.started, tone: x.status === 'FAILED' ? 'a' : '', text: (STATUS_SK[x.status] || x.status) + (x.description ? ': ' + x.description : '') });
    }
    return ev.filter((e) => !isNaN(Date.parse(e.at))).sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  }
  const tlList = (ev, n) => (ev.length ? h('ul', { class: 'mc-tl' }, ev.slice(0, n).map((e) => h('li', null, h('time', { class: 'mono' }, hhmm(e.at)), h('i', { class: e.tone || null, 'aria-hidden': 'true' }), h('span', null, e.text, e.est ? [' ', estTag()] : null)))) : h('p', { class: 'ag-faint' }, T('No events recorded yet.')));

  function agentDrawer(sel, d) {
    const { a, r, f } = sel, id = (a && a.id) || sel.type || '?', s = (a && a.stats) || {}, mc = r ? modelCmp(r, d) : null, cfg = cfgFam(a), sess = r ? sessOf(r.session_id, d) : null;
    const state = r ? (r.status === 'RUNNING' ? 'RUNNING' : r.status === 'BLOCKED' ? 'BLOCKED' : r.status === 'STALE' ? 'STALE' : r.status === 'FAILED' ? 'FAILED' : 'IDLE') : f ? 'FAILED' : agentState(id, d);
    const label = r ? runLabel(r, d) : id, nm = a && a.name && a.name !== a.id ? a.name : id;
    const mism = !!(mc && mc.mismatch), p = r ? latestRep(r) : null, tasks = d.tasks || [];
    const stTxt = r && r.status === 'RUNNING' ? cap(T('running')) + ' · ' + liveDur(r.started) : r && (r.staleLabel || r.lastEventAt) && r.status === 'STALE' ? staleText(r) : f ? cap(T('failed')) + ' · ' + shortDur(f.finished || f.created) : (STATE_TAG[state] ? cap(T(STATE_TAG[state][0])) : '');
    const head = dHead('bot', [nm, r && label.includes('#') ? h('span', { class: 'mono ag-mute' }, ' #' + label.split('#')[1]) : null], [OL(a && a.department ? (((d.org || {}).departments || []).find((x) => x.id === a.department) || {}).name || a.department : ''), r ? projName(r.project) : null, r ? T('session') + ' ' + sid4(r.session_id) : null].filter(Boolean).join(' · '));
    const chips = h('div', { class: 'mc-chips ag-dchips' }, stateChip(state, stTxt), mism ? tag(T('MODEL MISMATCH'), 'a') : null, r && r.stale ? tag(r.staleLevel === 'lost' ? T('LOST') : T('NO SIGNAL'), r.staleLevel === 'lost' ? 'r' : 'a') : null, r ? h('button', { type: 'button', class: 'btn ag-xs', onclick: () => goSub('sessions') }, T('Open session')) : null);
    const modelBox = () => [dsec(T('Model')), h('div', { class: 'mc-mcmp' }, h('div', null, h('small', null, T('Configured')), h('b', null, a && a.model && a.model !== 'inherit' ? famLabel(cfg) : T('inherits from the session'))),
      h('div', { class: mism ? 'bad' : null }, h('small', null, T('Recorded in the run')), h('b', null, mc && mc.used ? famLabel(mc.used) : NA), mism ? [h('br'), tag(T('MISMATCH') + ' · ' + famLabel(mc.cfg) + ' ≠ ' + famLabel(mc.used), 'a')] : null)),
      h('p', { class: 'ag-faint' }, mc && mc.changed ? TF('The agent event says {0}, the token usage says {1} ({2}). We show the recorded usage and never guess the cause.', famLabel(mc.recorded), famLabel(mc.used), mc.src || T('usage')) : T('The recorded model comes from the run\'s token usage. We show both values and never guess the cause.'))];
    const taskBox = () => [dsec(T('Current task')), h('b', { class: 'ag-task' }, (r && r.description) || (f && f.description) || (r && r.status !== 'RUNNING' ? NA : T('No current task'))),
      p ? h('p', { class: 'ag-rep1' }, T('Agent report: '), (num(p.done) != null && num(p.total) != null ? TF('Step {0} of {1}', p.done, p.total) + (p.text ? ' - ' + p.text : '') : repLine(p)), ' ', repQ(), ' ', ageEl(p, false)) : null,
      kvRows([[T('Project'), r ? projName(r.project) : f ? projName(f.project) : NA], r ? [T('Session'), sid4(r.session_id) + (sess ? ' · ' + T('runs ') + liveDur(sess.started) : '')] : null, r ? [T('Run start'), hhmm(r.started) + ' · ' + (r.status === 'RUNNING' ? liveDur(r.started) : fmtDur(r.duration_ms))] : null,
        r ? [T('Delegated by'), parentOfRun(r, d) === 'ceo' ? 'CEO' + (delegCount(d, 'ceo', id) ? ' (' + TF('recorded {0}× today', delegCount(d, 'ceo', id)) + ')' : '') : parentOfRun(r, d)] : null])];
    const comp = () => [dsec(T('Competencies')), (a && a.roles && a.roles.length) ? chipList(a.roles.map(OL)) : h('p', { class: 'ag-faint' }, (a && a.description) || NA)];
    const sessBox = () => (sess ? [dsec(T('Session') + ' ' + sid4(sess.session_id)), kvRows([[T('Led by'), 'CEO · ' + famLabel(famLow(sess.model))], [T('Agents in session'), fmtN(sess.agents)], [T('New tokens of the session'), fmtTok(freshOf(sess.usage))], [T('Escalations'), fmtN(s.escalations)]])] : []);
    const panes = {
      ov: () => [...taskBox(), ...modelBox(), ...comp(), dsec(T('Latest events')), tlList(timelineOf(sel, d), 4), ...sessBox(), sel.advisor ? [dsec(T('Advisor')), kvRows([[T('Activations'), fmtN((d.fable || {}).activations)], [T('Token share'), pct((d.fable || {}).share)], [T('Unplanned'), fmtN((d.fable || {}).unplanned)]])] : null],
      pr: () => [dsec(T('Latest events')), tlList(timelineOf(sel, d), 12), r && r.eta && etaOk(r) ? [dsec(T('Remaining time')), h('p', null, etaEl(r))] : null, r ? repHist(r) : null],
      tk: () => { const u = r && r.usage, su = s.usage; return [dsec(T('Tokens')), u ? kvRows([[T('New tokens of the run'), fmtTok(freshOf(u))], [T('Cache reads'), fmtTok(u.cache_read)], [T('Processed'), fmtTok(u.total)], [T('Requests'), fmtN(u.requests)], [T('API equivalent (estimate, not an invoice)'), fmtUsd(r.usd, r.usdKnown)]]) : h('p', { class: 'ag-faint' }, T('This agent has no run in progress.')),
        su ? [dsec(T('Agent in the period')), kvRows([[T('New tokens'), fmtTok(freshOf(su))], [T('Cache reads'), fmtTok(su.cache_read)], [T('Processed'), fmtTok(su.total)], [T('Tokens per completed task'), s.tokensPerDone == null ? NA : fmtTok(s.tokensPerDone)]])] : null,
        h('p', { class: 'ag-faint' }, T('New tokens = input + output + cache writes. Cache reads are shown separately and are not counted as new.'))]; },
      hs: () => { const recent = (((d.live || {}).recent) || []).filter((x) => x.agent_type === id).slice(0, 8); return [dsec(T('History')), kvRows([[T('Runs'), fmtN(s.runs)], [T('Completed'), fmtN(s.done)], [T('Failed'), fmtN(s.failed)], [T('Median duration'), fmtDur(s.median_ms)], [T('Last run'), s.lastRun ? relT(s.lastRun) : NA]]),
        recent.length ? [dsec(T('Recent runs')), h('ul', { class: 'ag-hist' }, recent.map((x) => h('li', null, chip(x.status), h('span', { class: 'ag-hist-t' }, x.description || NA), h('small', { class: 'ag-faint' }, [projName(x.project), fmtDur(x.duration_ms), relT(x.finished || x.started)].filter((v) => v && v !== NA).join(' · ')))))] : null]; },
      ql: () => {
        const e = ((d.effectiveness || {}).list || []).find((x) => x.agent === id), g = ((d.graph || {}).graphs || []).find((x) => r && x.project === r.project), gq = (((d.graph || {}).byAgent) || {})[id];
        const tests = (((d.quality || {}).tests) || []).filter((x) => !r || x.project === r.project).slice(0, 3), esc = (((d.quality || {}).escalations) || []).filter((x) => x.agent_type === id).slice(0, 3);
        return [dsec(T('Quality')), tests.length ? kvRows(tests.map((x) => [fmtT(x.ts), (x.status ? T(String(x.status)) : NA) + ' · ' + (((x.meta || {}).runner) || NA)])) : h('p', { class: 'ag-faint' }, T('No tests recorded for this project.')),
          dsec(T('Efficiency')), e ? kvRows([[T('Score'), e.score == null ? T('insufficient data') : e.score + ' / 100'], [T('Coverage'), pct(e.coverage)], [T('Runs'), fmtN(e.runs)]]) : h('p', { class: 'ag-faint' }, T('No agents to evaluate yet.')),
          dsec('Graphify ', estTag()), h('p', { class: 'ag-faint' }, [g ? TF('Graph {0}: {1} nodes.', projName(g.project), fmtN(g.nodes)) : T('No graph for this project.'), gq != null ? ' ' + TF('{0} queries by this agent.', fmtN(gq)) : '', ' ', T('Saved file reading is an estimate.')]),
          dsec(T('Escalations')), kvRows([[T('In the period'), fmtN(s.escalations)], ...esc.map((x) => [fmtT(x.ts), ((x.meta || {}).reason) || ((x.meta || {}).condition) || NA])])]; },
      cf: () => (a ? [dsec(T('Configuration')), kvRows([[T('Model'), a.model || 'inherit'], [T('Role tier'), a.tier ? tierName(a.tier) : NA], [T('Roles'), OLS(a.roles, ', ')], [T('Effort'), a.effort], [T('Tools'), a.tools], [T('Disallowed tools'), a.disallowedTools], [T('Department'), a.department], [T('Reports to'), a.reportsTo],
        [T('Source'), sourceText(a) || T('your agents (~/.claude/agents)')], [T('Graphify-first'), a.graphify ? T('yes') : T('no')], [T('AI House protocol'), a.protocol ? T('yes') : T('no')], [T('Requires approval'), a.approval ? T('yes') : T('no')], [T('File'), a.file], [T('Modified'), fmtFull(a.modified)]]),
        h('p', { class: 'ag-faint' }, T('Read only. Changes are made in Settings.'), ' ', h('button', { type: 'button', class: 'btn sm', onclick: () => goSub('nastavenia') }, T('Settings')))] : h('p', { class: 'ag-faint' }, T('This type is not a named agent - there is no configuration.'))) };
    const DT = [['ov', T('Overview')], ['pr', T('Progress')], ['tk', T('Tokens')], ['hs', T('History')], ['ql', T('Quality')], ['cf', T('Settings')]], cur = panes[st.drTab] ? st.drTab : 'ov';
    const tabs = h('div', { class: 'mc-tabs', role: 'tablist', 'aria-label': T('Agent detail ') + id }, DT.map(([k, l]) => h('button', { type: 'button', role: 'tab', id: 'ag-tab-' + k, 'data-fk': 'dt:' + k, 'aria-selected': String(cur === k), 'aria-controls': 'ag-pane-' + k, tabindex: cur === k ? '0' : '-1', class: cur === k ? 'on' : null, onclick: () => { st.drTab = k; paint(); } }, l)));
    tabs.addEventListener('keydown', (e) => { const i = DT.findIndex(([k]) => k === cur), j = e.key === 'ArrowRight' ? (i + 1) % DT.length : e.key === 'ArrowLeft' ? (i + DT.length - 1) % DT.length : e.key === 'Home' ? 0 : e.key === 'End' ? DT.length - 1 : -1; if (j < 0) return; e.preventDefault(); st.drTab = DT[j][0]; paint(); const n = st.body && st.body.querySelector('#ag-tab-' + DT[j][0]); if (n) n.focus(); });
    const pane = h('div', { class: 'mc-tp on', role: 'tabpanel', id: 'ag-pane-' + cur, 'aria-labelledby': 'ag-tab-' + cur, tabindex: '0' }, panes[cur]());
    return h('aside', { class: 'mc-drawer ag-drawer', role: 'complementary', 'aria-label': T('Agent detail ') + label }, head, chips, tabs, pane);
  }
  const delegCount = (d, from, to) => { const x = (((d.live || {}).delegations) || []).find((y) => y.from === from && y.to === to); return x ? x.today || 0 : 0; };
  function bucketDrawer(sel, d) {
    const n = sel.node, ids = n.members || [], states = ids.map((i) => agentState(i, d)), cnt = (s) => states.filter((x) => x === s).length, isTeam = sel.kind === 'team';
    const day0 = new Date(); day0.setHours(0, 0, 0, 0); const todayRuns = [...runsAll(d), ...(((d.live || {}).recent) || [])].filter((r) => ids.includes(r.agent_type) && Date.parse(r.started) >= day0.getTime());
    const par = sel.spec.edges.find((e) => e.kind === 'structure' && e.to === n.id), parN = par && sel.spec.nodes.find((x) => x.id === par.from);
    const projects = isTeam ? [n.project] : n.projects || [...new Set(ids.flatMap((i) => Object.keys(((orgAgent(d, i) || {}).stats || {}).projects || {})))].slice(0, 8);
    const sub = isTeam ? plural1(n.count) : (n.kind === 'division' ? T('Division') : T('Shared department')) + ' · ' + plural1(n.count);
    const tasks = isTeam ? (d.tasks || []).filter((t) => t.project === n.project) : [];
    const escToday = (((d.quality || {}).escalations) || []).filter((x) => ids.includes(x.agent_type) && Date.parse(x.ts) >= day0.getTime()).length;
    const chips = h('div', { class: 'mc-chips ag-dchips' }, [['RUNNING', 'g'], ['FAILED', 'r'], ['BLOCKED', 'a'], ['WAITING', 'a']].filter(([s]) => cnt(s)).map(([s]) => stateChip(s, cnt(s) + ' ' + T(STATE_TAG[s][0]))), !states.some((x) => ['RUNNING', 'FAILED', 'BLOCKED', 'WAITING'].includes(x)) ? stateChip('IDLE', cap(T('idle'))) : null);
    const list = ids.map((i) => { const a = orgAgent(d, i), s = agentState(i, d), r = runsAll(d).find((x) => x.agent_type === i && x.status === 'RUNNING'); return h('button', { type: 'button', class: 'ag-agrow s-' + s, 'data-q': '1', onclick: () => { st.orgSel = i; st.drTab = 'ov'; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); } },
      h('span', { class: 'ag-hi2', 'aria-hidden': 'true' }, ico('bot')), h('span', { class: 'ag-agt' }, h('b', null, i), h('small', null, (r && r.description) || (a && a.tier ? tierName(a.tier) : '') + (r ? ' · ' + projName(r.project) : ''))), stateTag(s)); });
    const body = [dsec(isTeam ? T('Agents on this project') : T('Agents')), ids.length ? h('div', { class: 'ag-agrows' }, list) : h('p', { class: 'ag-faint' }, T('no agents')),
      !isTeam && projects.length ? [dsec(T('Serves teams')), chipList(projects.map(projName))] : null,
      isTeam ? [dsec(T('Tasks')), kvRows([[T('Done'), fmtN(tasks.filter((t) => t.status === 'DONE').length)], [T('Running'), fmtN(tasks.filter((t) => t.status === 'IN_PROGRESS').length)], [T('Failed'), fmtN(tasks.filter((t) => t.status === 'FAILED').length)]])] : null,
      dsec(T('Today')), kvRows([[T('Runs'), TF('{0} started, {1} running', fmtN(todayRuns.length), fmtN(cnt('RUNNING')))], [T('New tokens'), fmtTok(todayRuns.reduce((x, r) => x + (freshOf(r.usage) || 0), 0))], [T('Escalations'), fmtN(escToday)]]),
      !isTeam ? [dsec(T('Leadership')), kvRows([[T('Reports to'), parN ? parN.label : 'CEO'], (d.org.agents || []).some((x) => /fable|cto-advisor/.test(x.id)) ? [T('Advisor'), T('Brain')] : null])] : null,
      h('button', { type: 'button', class: 'btn wide', onclick: () => goSub('live') }, T('Open in Live agents'))];
    return h('aside', { class: 'mc-drawer ag-drawer', role: 'complementary', 'aria-label': T('Detail') + ' ' + n.label }, dHead(isTeam ? 'folder' : 'hex', n.label, sub), chips, h('div', { class: 'mc-tp on', tabindex: '0' }, body));
  }
  const plural1 = (n) => TP('1 agent', '{0} agents', n);
  function personDrawer(sel, d) {
    const ceo = sel.kind === 'ceo', O = d.org || {}, p = (O.people || []).find((x) => x.id === sel.kind), sessions = ((d.live || {}).sessions || []).filter((x) => x.status === 'RUNNING');
    const subs = subsOf('ceo', d);
    const body = ceo ? [dsec(T('Session')), kvRows([[T('Model'), sessions[0] ? famLabel(famLow(sessions[0].model)) : NA], [T('Running sessions'), fmtN(sessions.length)], [T('Delegations today'), fmtN(delegToday(d))]]),
      dsec(T('Reports from subordinates')), subs.length ? subsSection({ id: 'ceo' }, d) : h('p', { class: 'ag-faint' }, T('No subordinate agent is running right now.'))]
      : [dsec(T('Roles')), chipList((p && p.roles ? p.roles : []).map(OL)), dsec(T('Approvals')), kvRows([[T('Waiting'), fmtN(pendingOf(d).length)]]), h('button', { type: 'button', class: 'btn wide', onclick: () => goSub('schvalenia') }, T('Open approvals'))];
    return h('aside', { class: 'mc-drawer ag-drawer', role: 'complementary', 'aria-label': T('Detail') + ' ' + (ceo ? 'CEO' : T('Owner')) }, dHead(ceo ? 'cpu' : 'users', ceo ? 'CEO' : T('Owner'), p ? OLS(p.roles, ' · ') : ''), h('div', { class: 'mc-tp on', tabindex: '0' }, body));
  }
  function drawerFor(d) {
    const sel = resolveSel(st.orgSel, d); if (!sel) return null;
    return sel.kind === 'agent' ? agentDrawer(sel, d) : sel.kind === 'bucket' || sel.kind === 'team' ? bucketDrawer(sel, d) : personDrawer(sel, d);
  }

  // ---- 04 Live agents ----
  const runChip = (r) => (r.status === 'STALE' ? h('span', { class: 'ag-chip ag-c-' + (r.staleLevel === 'lost' ? 'rose' : 'amber'), title: r.lastEventAt ? T('last event ') + fmtFull(r.lastEventAt) : null }, ico('warn'), staleText(r)) : chip(r.status));
  function liveTables(d) {
    const L = d.live || { sessions: [], agents: [], recent: [] };
    const sCols = [{ h: T('Project') }, { h: T('Model') }, { h: T('State') }, { h: T('Start') }, { h: T('Last activity') }, { h: T('Duration') }, { h: T('Prompts'), num: 1 }, { h: T('Agents'), num: 1 }, { h: T('Tokens'), num: 1 }];
    const runCols = [{ h: T('Agent type'), nw: 1 }, { h: T('Project'), nw: 1 }, { h: T('Description') }, { h: T('Model'), nw: 1 }, { h: T('State'), nw: 1 }, { h: T('Start'), nw: 1 }, { h: T('Duration'), nw: 1 }];
    const liveCols = [...runCols, { h: T('Estimate') }, { h: T('Report') }], rateCols = [...runCols, { h: T('Rating 1-5') }];
    const modelCell = (r) => { const mc = modelCmp(r, d); return h('span', null, r.model || NA, mc.mismatch ? [' ', tag(T('MISMATCH'), 'a')] : null); };
    const runRow = (r) => [r.agent_type || T('(built-in / unknown)'), r.project || NA, r.description || NA, modelCell(r), runChip(r), fmtT(r.started || r.finished), durCell(r)];
    return {
      sessions: table(sCols, (L.sessions || []).map((s) => [s.project || NA, s.model || NA, chip(s.status), fmtT(s.started), fmtT(s.lastActivity), s.status === 'RUNNING' ? durCell(s) : fmtDur(Date.parse(s.lastActivity) - Date.parse(s.started)), fmtN(s.prompts), fmtN(s.agents), fmtTok(freshOf(s.usage))]), T('Active sessions')),
      runs: table(liveCols, (L.agents || []).map((r) => [...runRow(r), etaEl(r, { dash: true }), repCell(r)]), T('Agent runs')),
      done: table(rateCols, (L.recent || []).filter((r) => !/^internal/.test(String(r.agent_type || '')) && r.agent_id).map((r) => [...runRow(r), rateForm(r)]), T('Completed runs')),
    };
  }
  const liveNote = () => h('p', { class: 'ag-faint' }, T('Percentage progress is not shown - Claude Code does not report measurable agent steps, only state and duration. The remaining-time estimate is only the median of completed runs. The report column is the agent\'s own step (n/m), not a measurement.'));
  function liveLegacy(d) {
    const t = liveTables(d);
    return [liveGraph(d), card(T('Active sessions'), 'MEASURED', t.sessions), card(T('Agent runs (RUNNING, STALE, UNKNOWN)'), 'MEASURED', t.runs), card(T('Recently completed runs'), 'MEASURED', t.done), liveNote()];
  }
  const seg2 = (label, opts, val, pick) => h('div', { class: 'mc-seg', role: 'group', 'aria-label': label }, opts.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(val === v), onclick: () => pick(v) }, l)));
  const viewSeg = () => seg2(T('Organization view'), [['graph', T('Map')], ['list', T('List')]], st.gView, (v) => { st.gView = v; lsSet('gview', v); paint(); });
  const railOverlay = () => !!(window.matchMedia && window.matchMedia('(max-width: 1100px)').matches);
  if (window.matchMedia) { try { window.matchMedia('(max-width: 1100px)').addEventListener('change', () => { if (st.root && st.root.isConnected) { st.rail = false; paint(); } }); } catch { /* old engine */ } }
  function openRail(on) { st.rail = on; paint(); const t = on ? st.body.querySelector('#ag-rail button') || st.body.querySelector('#ag-rail') : st.body.querySelector('[data-rp="1"]'); if (t) t.focus(); }
  function railList(d) {
    const att = attentionOf(d), pend = pendingOf(d), feed = feedEvents(d).filter((e) => !isInternalRun(e)).slice(0, 4);
    const tone = { FAILED: 'r', BLOCKED: 'a', STALE: 'a', WAITING: 'a' };
    return h('div', { class: 'ag-rail' + (st.rail && railOverlay() ? ' open' : ''), id: 'ag-rail', tabindex: '-1', onfocusout: () => { setTimeout(() => { const r = st.body && st.body.querySelector('#ag-rail'), a = document.activeElement; if (st.rail && railOverlay() && r && a && a !== document.body && !r.contains(a) && !(a.getAttribute && a.getAttribute('data-rp') === '1')) { st.rail = false; paint(); } }, 0); }, role: 'region', 'aria-label': T('Needs your attention') },
      h('section', { class: 'mc-card ag-rc' }, h('div', { class: 'ag-rh' }, h('b', null, T('Needs your attention')), h('em', null, TP('1 active', '{0} active', attN(att)))),
        att.length ? att.map((a) => h('button', { type: 'button', class: 'mc-al ag-albtn ' + a.tone, 'data-q': '1', onclick: () => (a.kind === 'more' ? (st.fTask.status = 'FAILED', st.colMore = {}, st.listMore = 0, goSub('ulohy')) : pickGraph(a.node)) }, h('span', { class: 'mc-al-i' }, ico(a.icon)), h('span', null, h('b', null, a.title), h('small', null, a.sub)))) : h('p', { class: 'ag-faint', role: 'status' }, T('All fine - nothing is waiting for you'))),
      h('section', { class: 'mc-card ag-rc' }, h('div', { class: 'ag-rh' }, h('b', null, T('Pending approvals')), h('em', { class: 'n' }, String(pend.length))),
        pend.length ? pend.slice(0, 3).map((r) => h('div', { class: 'ag-ap', 'data-q': '1' }, h('span', null, r.title || r.id), h('time', { class: 'mono' }, shortDur(r.created)))) : h('p', { class: 'ag-faint' }, T('No requests are waiting for a decision.')),
        pend.length ? h('button', { type: 'button', class: 'ag-lnk ag-more', onclick: () => goSub('schvalenia') }, pend.length > 3 ? TF('+ {0} more in Approvals', pend.length - 3) : T('Open approvals')) : null),
      h('section', { class: 'mc-card ag-rc grow' }, h('div', { class: 'ag-rh' }, h('b', null, T('Activity')), h('em', { class: 'live' }, h('i', { 'aria-hidden': 'true' }), T('Live'))),
        feed.length ? h('ul', { class: 'ag-acts', role: 'log', 'aria-live': 'off', 'aria-label': T('Live activity') }, feed.map((e) => h('li', { 'data-q': '1' }, h('time', { class: 'mono' }, hhmm(e.at)), h('span', { class: tone[e.st] || null }, e.who + ' - ' + (STATUS_SK[e.st] || e.st) + (e.text ? ': ' + e.text : ''))))) : h('p', { class: 'ag-faint' }, EMPTY)));
  }
  function liveMap(d) {
    const L = d.live || {}, runs = runsAll(d), org = ((d.org || {}).agents) || [], att = attentionOf(d), pend = pendingOf(d), tk = tokInfo(d), failedN = (((d.attention || {}).failed) || []).length;
    const sel = st.orgSel ? resolveSel(st.orgSel, d) : null, graphMode = st.gView === 'graph';
    const mapSum = () => { const sp = (st.G.live && st.G.live.spec) || specFor('live', d, null); return sp.edges.filter((e) => e.kind === 'recorded').reduce((n, e) => n + (e.count || 0), 0); };
    const kcMap = () => { const all = delegToday(d), onMap = mapSum(), tip = TF('on the map {0} (running)', onMap); return h('span', { class: 'mc-kc hot', title: tip }, h('span', null, T('Delegations today')), h('b', { class: 'mono' }, fmtN(all)), all !== onMap ? h('small', { class: 'ag-kc-s' }, tip) : null); };
    const kc = (label, val, cls) => h('span', { class: 'mc-kc' + (cls ? ' ' + cls : '') }, h('span', null, label), h('b', { class: 'mono' }, val));
    const kcRow = h('div', { class: 'mc-kpi-row ag-kcs' }, kc(T('Agents'), runs.filter((r) => r.status === 'RUNNING').length + ' / ' + org.length), kcMap(), kc(tk.legacy ? T('Tokens today (processed)') : T('New tokens today'), fmtTok(tk.fresh)), kc(T('Approvals'), fmtN(pend.length)), kc(T('Failed'), fmtN(failedN), failedN ? 'bad' : ''), viewSeg(),
      (railOverlay() ? h('button', { type: 'button', class: 'mc-kc alarm', 'data-rp': '1', 'aria-expanded': String(st.rail), 'aria-controls': 'ag-rail', onclick: () => openRail(!st.rail) }, ico('warn'), h('b', null, TP('1 intervention', '{0} interventions', attN(att)) + ' · ' + TP('1 approval', '{0} approvals', pend.length))) : null));
    const noRuns = !runs.some((r) => ['RUNNING', 'WAITING', 'BLOCKED', 'STALE'].includes(r.status));
    const stage = graphMode ? ensureGraph('live').host : h('section', { class: 'mc-panel ag-listpanel', 'aria-label': T('Organization and delegation') }, gTree(listFilter(gModel(d))));
    const drawer = sel ? drawerFor(d) : null;
    const row = h('div', { class: 'ag-row ag-live-row' + (drawer ? ' with-dr' : '') }, h('div', { class: 'ag-stage' }, stage), drawer || railList(d));
    const tabs = [['sessions', T('Sessions'), (L.sessions || []).length], ['runs', T('Runs'), (L.agents || []).length], ['done', T('Completed'), (L.recent || []).filter((r) => !/^internal/.test(String(r.agent_type || '')) && r.agent_id).length]], tbl = liveTables(d);
    const tablist = h('div', { class: 'mc-tabs ag-ltabs', role: 'tablist', 'aria-label': T('Sessions, runs and completed runs') }, tabs.map(([k, l, n]) => h('button', { type: 'button', role: 'tab', id: 'ag-lt-' + k, 'data-fk': 'lt:' + k, 'aria-selected': String(st.liveTab === k), 'aria-controls': 'ag-lp-' + k, tabindex: st.liveTab === k ? '0' : '-1', class: st.liveTab === k ? 'on' : null, onclick: () => { st.liveTab = k; paint(); } }, l + ' ', h('span', { class: 'ag-count' }, String(n)))));
    tablist.addEventListener('keydown', (e) => { const i = tabs.findIndex(([k]) => k === st.liveTab), j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : -1; if (j < 0) return; e.preventDefault(); st.liveTab = tabs[j][0]; paint(); const n = st.body && st.body.querySelector('#ag-lt-' + tabs[j][0]); if (n) n.focus(); });
    return [h('div', { class: 'ag-live' }, kcRow,
      noRuns ? h('p', { class: 'ag-faint', role: 'status' }, T('No agent is working right now.')) : null, row,
      h('section', { class: 'mc-card ag-tabcard' }, tablist, h('div', { class: 'ag-tabbody', role: 'tabpanel', id: 'ag-lp-' + st.liveTab, 'aria-labelledby': 'ag-lt-' + st.liveTab }, tbl[st.liveTab]), liveNote()))];
  }
  VIEWS.live = (d) => (engineOk() ? liveMap(d) : liveLegacy(d));

  // parallel instances: one agent type with N RUNNING runs (other chats / sessions, parallel subagents) = N instance nodes; the list comes from live.groups (analytics.groupRunning), capped
  const INST_CAP = 12;
  const instId = (agentId, r) => agentId + '#' + r.agent_id;
  function instGroup(id, d) {
    const L = d.live || {}, all = (L.agents || []).filter((r) => r.agent_type === id && r.status === 'RUNNING');
    const g = (L.groups || []).find((x) => x.agent_type === id), byId = new Map(all.map((r) => [r.agent_id, r]));
    const runs = g ? g.ids.map((i) => byId.get(i)).filter(Boolean) : all.slice().sort((x, y) => (Date.parse(x.started) || 0) - (Date.parse(y.started) || 0)).slice(0, INST_CAP);
    return { runs, total: g ? g.total : all.length, more: g ? g.more : Math.max(0, all.length - INST_CAP) };
  }
  const instOf = (agentId, selId, d) => { const g = instGroup(agentId, d); const i = g.runs.findIndex((r) => instId(agentId, r) === selId); return i < 0 ? null : { run: g.runs[i], i: i + 1, n: g.total }; };
  const MORE_TXT = (n) => TP('+1 more instance', '+{0} more instances', n);
  const runningOf = (a, d) => ((d.live && d.live.agents) || []).filter((r) => r.agent_type === a.id && r.status === 'RUNNING');
  function agentStatus(a, d) {
    const live = ((d.live && d.live.agents) || []).some((r) => r.agent_type === a.id && r.status === 'RUNNING');
    if (live) return 'RUNNING';
    return a.stats && a.stats.runs > 0 ? 'IDLE' : 'NEVER';
  }
  // placement badges: "auto" (guessed by keywords, tooltip says why and how to change it) and the source of agents that do not come from ~/.claude/agents.
  // All texts come from untrusted agent files / logs -> only text nodes (h), never innerHTML.
  const reasonText = (a) => { const r = String(a.assignReason || ''); const i = r.indexOf(':'); const kw = i > 0 ? r.slice(i + 1) : ''; return r.startsWith('id:') ? TF('name contains "{0}"', kw) : r.startsWith('description:') ? TF('description contains "{0}"', kw) : T('no keyword matched - default department'); };
  const sourceText = (a) => (a.source === 'project' ? TF('project {0}', a.project || '?') : a.source === 'plugin' ? T('plugin') : a.source === 'telemetry' ? T('seen in runs only') : a.source === 'builtin' ? T('built-in') : null);
  const autoTip = (a) => TF('Assigned automatically: {0}. Change: house.mjs assign {1} <department>', reasonText(a), a.id);
  const nodeBadges = (a) => {
    const src = sourceText(a); if (!a.autoAssigned && !src) return null;
    return h('small', { class: 'ag-node-badges' }, a.autoAssigned ? h('em', { class: 'ag-tag ag-tag-auto', title: autoTip(a) }, T('auto')) : null, src ? h('em', { class: 'ag-tag', title: src }, src) : null);
  };
  function closeDetail() { const id = st.orgSel; if (!id) return; st.orgSel = null; paint(); if (id) focusAfterClose(id); }
  function subsSection(a, d) {
    const subs = subsOf(a.id, d); if (!subs.length) return null;
    return h('section', { class: 'ag-running ag-subs', 'aria-label': T('Reports from subordinates') }, h('h4', null, T('Reports from subordinates')),
      h('ul', null, subs.map(({ a: sa, r, p }) => h('li', null, h('div', null, h('b', null, sa.id), h('span', { class: 'ag-faint' }, ' · ' + (r.project || NA))),
        p ? repBlock(p) : h('div', { class: 'ag-faint' }, T('no report'))))));
  }
  function detail(a, d, inst) {
    const s = a.stats || {};
    if (a.pseudo) return h('aside', { class: 'mc-detail ag-detail', role: 'complementary', 'aria-label': T('Agent detail ') + a.id },
      h('div', { class: 'mc-detail-h ag-detail-h' }, h('div', null, h('h3', null, a.name || a.id), h('code', null, a.id)), h('button', { type: 'button', class: 'btn sm', id: 'ag-close', 'aria-label': T('Close detail (Esc)'), onclick: closeDetail }, T('Close'))),
      h('p', { class: 'ag-desc' }, OLS(a.roles, ' · ') || NA), subsSection(a, d) || h('p', { class: 'ag-faint' }, T('No subordinate agent is running right now.')));
    const row = (k, v, qq) => h('div', { class: 'ag-dr' }, h('dt', null, k, qq ? q(qq) : null), h('dd', null, v == null || v === '' ? NA : v));
    const shownRuns = inst ? [inst.run] : runningOf(a, d).slice(0, 50);
    return h('aside', { class: 'mc-detail ag-detail', role: 'complementary', 'aria-label': T('Agent detail ') + a.id },
      h('div', { class: 'mc-detail-h ag-detail-h' }, h('div', null, h('h3', null, (a.name || a.id) + (inst ? ' ' + inst.i + '/' + inst.n : '')), h('code', null, a.id)), h('button', { type: 'button', class: 'btn sm', id: 'ag-close', 'aria-label': T('Close detail (Esc)'), onclick: closeDetail }, T('Close'))),
      a.tier ? h('div', { class: 'ag-detail-chips' }, h('span', { class: 'mc-chip ' + (TIER_CLS[a.tier] || 'ln') }, tierName(a.tier))) : null,
      h('p', { class: 'ag-desc' }, a.description || NA),
      shownRuns.length ? h('section', { class: 'ag-running', 'aria-label': T('Running now') }, h('h4', null, T('Running now') + (inst ? ' - ' + T('instance ') + inst.i + '/' + inst.n : '')),
        h('ul', null, shownRuns.map((r) => h('li', null, h('div', null, h('b', null, r.project || NA), h('span', { class: 'ag-faint' }, ' · ' + (r.description || NA))),
          h('div', { class: 'ag-run-m' }, h('span', null, T('running '), durCell(r)), etaEl(r)),
          latestRep(r) ? repBlock(latestRep(r)) : h('div', { class: 'ag-faint' }, T('no report')),
          repHist(r))))) : null,
      subsSection(a, d),
      h('dl', null,
        row(T('State'), agentStatus(a, d) === 'NEVER' ? badge(T('not used yet'), 'faint') : chip(agentStatus(a, d))),
        row(T('Role tier'), a.tier), row(T('Model'), a.model), row(T('Effort'), a.effort), row(T('Tools'), a.tools), row(T('Disallowed tools'), a.disallowedTools),
        row(T('Docs-only'), a.docsOnly ? T('yes') : T('no')), row(T('Roles'), OLS(a.roles, ', ')), row(T('Reports to'), a.reportsTo), row(T('Department'), a.department),
        row(T('Source'), sourceText(a) || T('your agents (~/.claude/agents)')), row(T('Placement'), a.autoAssigned ? autoTip(a) : a.manualOverride ? T('set manually (org.local.json)') : T('configured in org.json')), a.alsoIn && a.alsoIn.length ? row(T('Also in'), a.alsoIn.join(', ')) : null,
        row(T('Graphify-first'), a.graphify ? T('yes') : T('no')), row(T('AI House protocol'), a.protocol ? T('yes') : T('no')), row(T('Requires approval'), a.approval ? T('yes') : T('no')),
        row(T('File'), a.file), row(T('Modified'), fmtFull(a.modified)),
        row(T('Runs'), fmtN(s.runs), 'MEASURED'), row(T('Completed'), fmtN(s.done), 'MEASURED'), row(T('Running'), fmtN(s.running), 'MEASURED'), row(T('Unknown result'), fmtN(s.unknown), 'MEASURED'),
        row(T('Median duration'), fmtDur(s.median_ms), 'DERIVED'), row(T('Tokens'), fmtTok(s.usage && s.usage.total), 'MEASURED'),
        row(T('Tokens per completed task'), s.tokensPerDone == null ? NA : fmtTok(s.tokensPerDone), 'DERIVED'),
        row(T('API equivalent (estimate, not an invoice)'), fmtUsd(s.usd, s.usdKnown), 'DERIVED')));
  }
  // ---- zoom of the organization chart (30-200 %, "fit to window" default, Ctrl/Cmd + wheel, drag to pan; CSSOM only, so CSP-safe) ----
  const ZMIN = 80, ZMAX = 200; // E5 M5: never smaller than 80 % - the chart scrolls instead
  const zoomPct = () => (st.zoom === 'fit' ? st.fitPct : st.zoom);
  function setZoom(v) { st.zoom = v; lsSet('zoom', String(v)); paint(); }
  function stepZoom(dir) { const c = Math.round(zoomPct() / 10) * 10; setZoom(Math.min(ZMAX, Math.max(ZMIN, c + dir * 10))); }
  function applyOrgZoom() {
    const org = st.body.querySelector('.ag-org'), cv = org && org.querySelector('.ag-canvas');
    if (!cv) return;
    const top = org.getBoundingClientRect().top + window.scrollY;
    const availH = Math.max(240, window.innerHeight - top - 24);
    org.style.maxHeight = availH + 'px';
    let z = st.zoom === 'fit' ? null : st.zoom / 100;
    if (z == null) {
      cv.style.zoom = '1';
      const cs = getComputedStyle(org), padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const nw = cv.offsetWidth || 1, nh = cv.offsetHeight || 1;
      z = Math.min(1, (org.clientWidth - padX) / nw, (availH - padY) / nh);
      const zlo = window.innerWidth <= 720 ? 0.3 : ZMIN / 100; // narrow screens: fit the whole chart first (zoom in with +)
      z = Math.min(ZMAX / 100, Math.max(zlo, Math.floor(z * 100) / 100));
      st.fitPct = Math.round(z * 100);
    }
    cv.style.zoom = String(z);
    // E5 r4 N2: a chart wider than the viewport opens centred on Owner/CEO (not on the empty left edge); the edge shadows (css) show that it scrolls
    requestAnimationFrame(() => { if (org.scrollWidth > org.clientWidth && !st.orgScrolled) org.scrollLeft = Math.round((org.scrollWidth - org.clientWidth) / 2); });
    org.addEventListener('scroll', () => { if (org.scrollLeft > 0) st.orgScrolled = true; }, { passive: true, once: true });
    const lbl = st.body.querySelector('[data-zoomlbl]'); if (lbl) lbl.textContent = zoomPct() + ' %';
    org.addEventListener('wheel', (e) => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); stepZoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });
    let drag = null;
    const move = (e) => { if (drag) { org.scrollLeft = drag.l - (e.clientX - drag.x); org.scrollTop = drag.t - (e.clientY - drag.y); } };
    const up = () => { drag = null; org.classList.remove('ag-panning'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    org.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button,a,input,select')) return;
      if (org.scrollWidth <= org.clientWidth && org.scrollHeight <= org.clientHeight) return;
      drag = { x: e.clientX, y: e.clientY, l: org.scrollLeft, t: org.scrollTop }; org.classList.add('ag-panning');
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    });
  }
  let rzT = 0;
  window.addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(() => { if (st.root && st.root.isConnected && (st.sub === 'org' || st.sub === 'live') && st.data && !(engineOk() && st.gView === 'graph')) paint(); }, 150); });

  // built-in agents seen in the log + Claude Code's internal helper runs (shared by both organization renderers)
  function techBlocks(d) {
    const O = d.org || { builtIn: [] };
    const isInt = (b) => b.internal === true || /^internal/.test(String(b.id));
    const internal = (O.builtIn || []).filter(isInt), builtOnly = (O.builtIn || []).filter((b) => !isInt(b));
    const biTable = (list, label) => table([{ h: 'Typ' }, { h: T('Runs'), num: 1 }, { h: T('Completed'), num: 1 }, { h: T('Tokens'), num: 1 }, { h: T('Projects') }, { h: T('Last run') }],
      list.map((b) => [h('span', { class: isInt(b) ? null : 'ag-warnname' }, b.id === 'unknown' ? T('unknown (no type)') : b.id), fmtN(b.runs), fmtN(b.done), fmtTok(b.usage && b.usage.total), Object.keys(b.projects || {}).join(', ') || NA, fmtT(b.lastRun)]), label);
    return [
      card(T('Built-in agents seen in the activity log'), 'MEASURED',
        builtOnly.length ? h('div', null, h('p', { class: 'ag-banner ag-b-amber' }, T('These are not named agents from ~/.claude/agents - they often inherit a more expensive model. Prefer named agents.')), biTable(builtOnly, T('Built-in agents'))) : empty(T('No built-in agents.'))),
      internal.length ? card(T('Internal Claude Code helper runs'), 'MEASURED', h('p', { class: 'ag-faint' }, T('Claude Code\'s own helpers (not delegations, not a warning) - informational only.')), biTable(internal, T('Internal Claude Code runs'))) : null];
  }
  function orgLegacy(d) {
    const O = d.org || { departments: [], people: [], agents: [], builtIn: [] };
    const owner = (O.people || []).find((p) => p.id === 'owner'), ceo = (O.people || []).find((p) => p.id === 'ceo');
    const ceoPseudo = { id: 'ceo', name: ceo ? ceo.name : T('CEO / Chief Orchestrator'), roles: ceo ? ceo.roles : [], pseudo: true };
    const nodeEta = (a, d2) => { const rs = runningOf(a, d2); if (!rs.length) return null; const r = rs.slice().sort((x, y) => Date.parse(x.started) - Date.parse(y.started))[0]; return h('small', { class: 'ag-node-eta' }, etaEl(r)); };
    // what the agent is doing right now: the short label of the delegation brief (DERIVED link task.assigned -> agent.started); several runs -> count, tooltip lists all
    const nodeTask = (a) => {
      const rs = runningOf(a, d).filter((r) => r.description); if (!rs.length) return null;
      const t = rs[rs.length - 1].description + (rs.length > 1 ? ' (+' + (rs.length - 1) + ')' : '');
      return h('small', { class: 'ag-node-task', title: T('Task: ') + rs.map((r) => r.description).join(' · ') + ' – ' + T("short label from the CEO's delegation brief") }, '▸ ' + t);
    };
    const nodeProg = (a) => {
      const ps = runningOf(a, d).map(latestRep).filter(Boolean).sort((x, y) => Date.parse(y.at) - Date.parse(x.at)); if (!ps.length) return null;
      return h('small', { class: 'ag-node-prog', title: repLine(ps[0]) + ' (' + REP_TIP + ')' }, repShort(ps[0]));
    };
    const subBadge = (a) => { const n = subsOf(a.id, d).filter((x) => x.p).length; return n ? h('em', { class: 'ag-subbadge', title: TP('{0} active subordinate is reporting progress', '{0} active subordinates are reporting progress', n), 'aria-label': TP('{0} active subordinate is reporting progress', '{0} active subordinates are reporting progress', n) }, '↳ ' + n) : null; };
    const node = (a) => {
      const sx = agentStatus(a, d);
      return h('button', { type: 'button', class: 'ag-node ag-n-' + sx.toLowerCase() + (st.orgSel === a.id ? ' on' : ''), 'data-node': a.id, 'aria-pressed': String(st.orgSel === a.id), 'aria-label': (a.name || a.id) + ' – ' + (sx === 'RUNNING' ? T('running') : sx === 'IDLE' ? T('idle') : T('not used yet')),
        onclick: () => { st.orgSel = st.orgSel === a.id ? null : a.id; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); } },
        h('i', { 'aria-hidden': 'true' }), st.expert
          ? h('span', null, h('b', null, a.id), h('small', null, a.name && a.name !== a.id ? a.name : ''), h('small', null, T('runs: ') + fmtN(a.stats && a.stats.runs)), a.tier ? h('small', null, T('tier') + ': ' + a.tier) : null, nodeBadges(a), nodeTask(a), nodeEta(a, d), nodeProg(a), subBadge(a))
          : h('span', null, h('b', null, a.name || a.id), h('small', null, OL((a.roles || [])[0] || '')), nodeBadges(a), nodeTask(a), nodeEta(a, d), nodeProg(a), subBadge(a)));
    };
    // an agent with N RUNNING runs = a group header ("Developer ×3") with N instance nodes (cap INST_CAP, then "+N more"); idle / single-run agents stay one node
    const instNode = (a, r, i, n) => {
      const rp = latestRep(r), id = instId(a.id, r), nm = (a.name || a.id) + ' ' + i + '/' + n;
      return h('button', { type: 'button', class: 'ag-node ag-n-running ag-inst' + (st.orgSel === id ? ' on' : ''), 'data-node': id, 'data-inst': '1', 'aria-pressed': String(st.orgSel === id), 'aria-label': [nm, T('running'), r.project ? T('Project: ') + r.project : null, r.description ? T('Task: ') + r.description : null].filter(Boolean).join(', '),
        onclick: () => { st.orgSel = st.orgSel === id ? null : id; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); } },
        h('i', { 'aria-hidden': 'true' }), h('span', null, h('b', null, nm), h('small', null, r.project || NA), h('small', { class: 'ag-node-task' }, '▸ ' + (r.description || T('No current task'))),
          h('small', null, durCell(r), r.model ? ' · ' + r.model : ''), rp ? h('small', { class: 'ag-node-prog', title: repLine(rp) + ' (' + REP_TIP + ')' }, repShort(rp)) : null, h('small', { class: 'ag-node-eta' }, etaEl(r))));
    };
    const nodes = (a) => {
      const g = instGroup(a.id, d); if (g.total < 2) return node(a);
      const nm = a.name || a.id;
      return h('div', { class: 'ag-inst-group ag-tier-' + (TIER_ORDER.includes(a.tier) ? a.tier : 'none'), role: 'group', 'aria-label': nm + ' ×' + g.total },
        h('div', { class: 'ag-inst-h' }, h('b', null, nm + ' ×' + g.total), h('small', null, OL((a.roles || [])[0] || ''))),
        g.runs.map((r, i) => instNode(a, r, i + 1, g.total)),
        g.more ? h('button', { type: 'button', class: 'ag-node ag-inst-more' + (st.orgSel === a.id ? ' on' : ''), 'aria-pressed': String(st.orgSel === a.id), 'aria-label': nm + ': ' + MORE_TXT(g.more), onclick: () => { st.orgSel = st.orgSel === a.id ? null : a.id; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); } }, h('span', null, h('b', null, MORE_TXT(g.more)))) : null);
    };
    const onlyActive = st.orgMode === 'active';
    const agents = (O.agents || []).filter((a) => !onlyActive || agentStatus(a, d) === 'RUNNING');
    const deps = (O.departments || []).map((dp) => ({ dp, list: agents.filter((a) => a.department === dp.id) })).filter((x) => !onlyActive || x.list.length);
    const known = new Set((O.departments || []).map((x) => x.id));
    const rest = agents.filter((a) => !known.has(a.department));
    if (rest.length) deps.push({ dp: { id: 'unassigned', name: T('Unassigned') }, list: rest });
    const selBase = String(st.orgSel || '').split('#')[0];
    const sel = st.orgSel === 'ceo' ? ceoPseudo : (O.agents || []).find((a) => a.id === selBase), selInst = sel && !sel.pseudo && st.orgSel !== sel.id ? instOf(sel.id, st.orgSel, d) : null;
    const person = (p, fallback) => h('div', { class: 'ag-person' }, h('b', null, p ? OL(p.name) : fallback), p && p.roles ? h('small', null, OLS(p.roles, ' · ')) : null);
    const ceoBtn = () => { const n = subsOf('ceo', d).filter((x) => x.p).length; return h('button', { type: 'button', class: 'ag-person ag-person-btn' + (st.orgSel === 'ceo' ? ' on' : ''), 'data-node': 'ceo', 'aria-pressed': String(st.orgSel === 'ceo'), 'aria-label': ceoPseudo.name + T(' - detail and reports from subordinates'),
      onclick: () => { st.orgSel = st.orgSel === 'ceo' ? null : 'ceo'; paint(); const c = st.body.querySelector('#ag-close'); if (c) c.focus(); } },
      h('b', null, ceoPseudo.name), ceo && ceo.roles ? h('small', null, OLS(ceo.roles, ' · ')) : null, n ? h('em', { class: 'ag-subbadge', title: TP('{0} active subordinate is reporting progress', '{0} active subordinates are reporting progress', n) }, '↳ ' + n) : null); };
    // Teams: tree by reportsTo (an unknown superior = the CEO), protected against cycles
    const teamsTree = () => {
      const all = O.agents || [], ids = new Set(all.map((a) => a.id)), kids = new Map();
      const parentOf = (a) => (a.reportsTo && a.reportsTo !== a.id && ids.has(a.reportsTo) ? a.reportsTo : 'ceo');
      for (const a of all) { const p = parentOf(a); if (!kids.has(p)) kids.set(p, []); kids.get(p).push(a); }
      const seen = new Set();
      const size = (a, trail) => (kids.get(a.id) || []).reduce((n, c) => (trail.has(c.id) ? n : n + 1 + size(c, new Set([...trail, c.id]))), 0);
      const team = (a, trail) => {
        seen.add(a.id);
        const ch = (kids.get(a.id) || []).filter((c) => !trail.has(c.id));
        if (!ch.length) return h('div', { class: 'ag-team-leaf' }, nodes(a));
        return h('div', { class: 'ag-team' }, nodes(a), h('small', { class: 'ag-team-n' }, T('team: ') + size(a, trail)), h('div', { class: 'ag-team-kids' }, ch.map((c) => team(c, new Set([...trail, c.id])))));
      };
      const roots = (kids.get('ceo') || []).map((a) => team(a, new Set([a.id])));
      const lost = all.filter((a) => !seen.has(a.id)).map((a) => h('div', { class: 'ag-team-leaf' }, nodes(a)));
      const every = [...roots, ...lost];
      return every.length ? h('div', { class: 'ag-team-kids ag-team-root' }, every) : empty(T('No agents in ~/.claude/agents.'));
    };
    const techCards = techBlocks(d);
    return [
      what(T('who is on the team, who reports to whom and who is working right now (green dot). Click an agent for details.')),
      h('div', { class: 'ag-bar' },
        h('div', { class: 'seg', role: 'group', 'aria-label': T('Organization view') }, [['tree', T('Hierarchy')], ['active', T('Active agents')], ['teams', T('Teams')]].map(([id, l]) => h('button', { type: 'button', 'aria-pressed': String(st.orgMode === id), onclick: () => { st.orgMode = id; paint(); } }, l))),
        h('div', { class: 'ag-zoom', role: 'group', 'aria-label': T('Chart zoom') },
          h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Zoom out'), title: T('Zoom out (Ctrl/Cmd + wheel)'), onclick: () => stepZoom(-1) }, '−'),
          h('button', { type: 'button', class: 'btn sm ag-zoomval', 'aria-label': T('Reset zoom to 100 %'), title: T('Reset to 100 %'), 'data-zoomlbl': '1', onclick: () => setZoom(100) }, zoomPct() + ' %'),
          h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Zoom in'), title: T('Zoom in (Ctrl/Cmd + wheel)'), onclick: () => stepZoom(1) }, '+'),
          h('button', { type: 'button', class: 'btn sm', 'aria-pressed': String(st.zoom === 'fit'), 'aria-label': T('Fit the chart to the window'), onclick: () => setZoom('fit') }, T('Fit to window'))),
        h('span', { class: 'ag-legend' }, h('span', { class: 'ag-chip ag-c-green' }, h('i'), T('running')), h('span', { class: 'ag-chip ag-c-slate' }, h('i'), T('idle (already ran)')), h('span', { class: 'ag-chip ag-c-faint' }, h('i'), T('not used yet')))),
      h('div', { class: 'ag-orgwrap' + (sel ? ' with-detail' : '') },
        h('div', { class: 'glass ag-org', 'aria-label': T('Organization chart') },
          h('div', { class: 'ag-canvas' },
            h('div', { class: 'ag-top' }, person(owner, T('Human Owner')), h('span', { class: 'ag-vline' }), ceoBtn()),
            h('span', { class: 'ag-vline' }),
            st.orgMode === 'teams' ? teamsTree() : deps.length ? h('div', { class: 'ag-deps' }, deps.map(({ dp, list }) => h('div', { class: 'ag-dep' }, h('h4', null, OL(dp.name) || dp.id), list.length ? list.map((a) => nodes(a)) : h('p', { class: 'ag-faint' }, T('no agents'))))) : empty(onlyActive ? T('No named agent is running right now.') : T('No agents in ~/.claude/agents.')))),
        sel ? detail(sel, d, selInst) : null),
      ...(st.expert ? techCards : (O.builtIn || []).length ? [det('techorg', T('Technical: built-in agents'), techCards)] : []),
    ];
  }

  // ---- 03 Organization: graph (columns CEO -> Management -> Shared departments -> Divisions -> Project teams) + filters + Map / List + drawer ----
  const ORG_STATES = ['RUNNING', 'WAITING', 'BLOCKED', 'FAILED', 'STALE', 'IDLE', 'NEVER'], ORG_TIERS = ['top', 'senior', 'standard', 'light'];
  function orgMap(d) {
    const O = d.org || {}, F = st.gF.org, graphMode = st.gView === 'graph';
    const sel = st.orgSel ? resolveSel(st.orgSel, d) : null, drawer = sel ? drawerFor(d) : null;
    const projects = [...new Set(((O.agents) || []).flatMap((a) => Object.keys((a.stats && a.stats.projects) || {})).concat(runsAll(d).map((r) => r.project)).filter(Boolean))].sort();
    const fsel = (key, label, opts) => h('label', { class: 'ag-fi' }, h('span', null, label), h('select', { 'data-fk': 'of:' + key, 'aria-label': label, onchange: (e) => { F[key] = e.target.value; paint(); } }, h('option', { value: 'all' }, T('All')), opts.map(([v, l]) => h('option', { value: v, selected: F[key] === v }, l))));
    const bar = h('div', { class: 'ag-tb' },
      h('label', { class: 'ag-fi ag-fi-s' }, ico('search'), h('input', { type: 'search', 'data-fk': 'ogq', value: st.gQ, placeholder: T('Search an agent or a team'), 'aria-label': T('Search an agent or a team'), oninput: (e) => { st.gQ = e.target.value; if (graphMode) { const G = st.G.org; if (G) G.g.highlight(effQuery().trim()); } else paint(); } })),
      graphMode ? [fsel('state', T('State'), ORG_STATES.map((s) => [s, cap(T(STATE_TAG[s][0]))])), fsel('project', T('Project'), projects.map((p) => [p, projName(p)])), fsel('model', T('Model'), ['opus', 'sonnet', 'haiku', 'fable'].map((m) => [m, famLabel(m)])), fsel('tier', T('Stage'), ORG_TIERS.map((t) => [t, tierName(t)]))] : null,
      h('span', { class: 'ag-tb-r' }, viewSeg()));
    const stage = graphMode ? ensureGraph('org').host : h('section', { class: 'mc-panel ag-listpanel', 'aria-label': T('Organization chart') }, gTree(listFilter(gModel(d))));
    const row = h('div', { class: 'ag-row ag-org-row' + (drawer ? ' with-dr' : '') }, h('div', { class: 'ag-stage' }, stage), drawer);
    return [h('div', { class: 'ag-orgv' }, bar, row), ...((O.builtIn || []).length ? (st.expert ? techBlocks(d) : [det('techorg', T('Technical: built-in agents'), techBlocks(d))]) : [])];
  }
  VIEWS.org = (d) => (engineOk() ? orgMap(d) : orgLegacy(d));

  VIEWS.ulohy = (d) => {
    const all = d.tasks || [], f = st.fTask, PAGE = 15, LPAGE = 100;
    const tkey = (t) => [t.created, t.agent, t.description].join('|');
    const projects = [...new Set(all.map((t) => t.project).filter(Boolean))].sort();
    const agents = [...new Set(all.map((t) => t.agent).filter(Boolean))].sort();
    const ql = f.q.toLowerCase();
    const tasks = all.filter((t) => (!f.status || t.status === f.status) && (!f.project || t.project === f.project) && (!f.agent || t.agent === f.agent) && (!ql || [t.description, t.agent, t.project, t.model, t.model_requested].join(' ').toLowerCase().includes(ql)))
      .sort((x, y) => (Date.parse(y.created) || 0) - (Date.parse(x.created) || 0));
    const by = Object.fromEntries(COLS.map((c) => [c, []]));
    for (const t of tasks) (by[TASK_COL[t.status] || T('Unknown')] ||= []).push(t);
    const fsel = (key, label, opts) => h('label', { class: 'ag-f' }, h('span', null, label), h('select', { 'data-fk': 'ft' + key, onchange: (e) => { f[key] = e.target.value; st.colMore = {}; st.listMore = 0; paint(); } }, h('option', { value: '' }, T('All')), opts.map((o) => h('option', { value: o, selected: f[key] === o }, o))));
    const SK = { IN_PROGRESS: [T('running'), 'green'], DONE: [T('done'), 'green'], FAILED: [T('failed'), 'rose'], UNKNOWN: [T('unknown'), 'amber'] };
    const counts = Object.keys(SK).map((k) => [k, tasks.filter((t) => t.status === k).length]).filter(([, n]) => n);
    const nv = (x) => (x === NA ? '—' : x);
    const toggleTask = (t) => { const k = tkey(t); if (st.openTask.has(k)) st.openTask.delete(k); else st.openTask.add(k); paint(); };
    // a compact card: description (2 lines), one meta line, state chip; click / Enter / Space expands the details
    const card1 = (t) => {
      const open = st.openTask.has(tkey(t));
      return h('article', { class: 'ag-tcard ag-tc' + (open ? ' open' : ''), tabindex: '0', role: 'button', 'aria-expanded': String(open), 'aria-label': (t.description || T('task')) + ' - ' + (open ? T('collapse') : T('expand')) + ' ' + T('details'), 'data-tk': tkey(t),
        onclick: () => toggleTask(t), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleTask(t); } } },
        h('p', { class: 'ag-tdesc ag-clamp', title: t.description || '' }, t.description || T('(no description)')),
        h('div', { class: 'ag-meta ag-meta1' }, [t.agent || NA, t.project || NA, fmtDur(t.duration_ms), fmtTok(t.usage && t.usage.total)].map(nv).join(' · ')),
        chip(t.status),
        open ? h('div', { class: 'ag-meta ag-tdet' }, h('span', null, 'model: ' + nv(t.model || t.model_requested || NA)), h('span', null, T('created ') + nv(fmtFull(t.created))), h('span', null, 'USD ' + nv(fmtUsd(t.usd, t.usdKnown)))) : null);
    };
    const visCols = COLS.filter((c) => st.showEmpty || by[c].length);
    const board = visCols.length ? h('div', { class: 'ag-kanban', role: 'list' }, visCols.map((c) => {
      const list = by[c], shown = PAGE + (st.colMore[c] || 0), rest = list.length - shown;
      return h('section', { class: 'glass ag-col', role: 'listitem', 'aria-label': T('Column ') + T(c) },
        h('h3', null, T(c), h('span', { class: 'ag-count' }, String(list.length))),
        h('div', { class: 'ag-colbody', 'data-col': c },
          list.length ? list.slice(0, shown).map(card1) : h('p', { class: 'ag-faint ag-colempty' }, T('no tasks')),
          rest > 0 ? h('button', { type: 'button', class: 'btn sm', onclick: () => { st.colMore[c] = (st.colMore[c] || 0) + PAGE; paint(); } }, TP('Show 1 more', 'Show {0} more', Math.min(rest, PAGE)) + (rest > PAGE ? ' (' + T('of') + ' ' + rest + ')' : '')) : null));
    })) : empty(all.length ? T('No task matches the filter.') : undefined);
    const lshown = LPAGE + st.listMore, lrest = tasks.length - lshown;
    const list = tasks.length ? [table([{ h: T('Description') }, { h: T('State') }, { h: T('Agent') }, { h: T('Project') }, { h: T('Created') }, { h: T('Duration'), num: 1 }, { h: T('Tokens'), num: 1 }, { h: 'USD', num: 1 }],
      tasks.slice(0, lshown).map((t) => [h('span', { class: 'ag-clamp', title: t.description || '' }, t.description || T('(no description)')), chip(t.status), ...[t.agent || NA, t.project || NA, st.expert ? fmtT(t.created) : relT(t.created), fmtDur(t.duration_ms), fmtTok(t.usage && t.usage.total), fmtUsd(t.usd, t.usdKnown)].map((x) => (st.expert ? x : nv(x)))]), T('Task list')),
      lrest > 0 ? h('button', { type: 'button', class: 'btn sm', onclick: () => { st.listMore += LPAGE; paint(); } }, T('Show more') + ' (' + lrest + ')') : null] : empty(all.length ? T('No task matches the filter.') : undefined);
    return [
      what(T('all the tasks the agents received - as a board by state, or as a list. Click a card for more.')),
      !all.length ? empty() : null,
      all.length ? h('div', { class: 'ag-bar ag-filters' },
        h('div', { class: 'seg', role: 'group', 'aria-label': T('Task view') }, [['board', T('Board')], ['list', T('List')]].map(([id, l]) => h('button', { type: 'button', 'aria-pressed': String(st.tv === id), onclick: () => { st.tv = id; lsSet('tv', id); paint(); } }, l))),
        h('label', { class: 'ag-f' }, h('span', null, T('State')), h('select', { 'data-fk': 'ftstatus', onchange: (e) => { f.status = e.target.value; st.colMore = {}; st.listMore = 0; paint(); } }, h('option', { value: '' }, T('All')), ['IN_PROGRESS', 'DONE', 'FAILED', 'UNKNOWN'].map((k) => h('option', { value: k, selected: f.status === k }, SK[k][0])))),
        fsel('project', T('Project'), projects), fsel('agent', T('Agent'), agents),
        h('label', { class: 'ag-f' }, h('span', null, T('Search')), h('input', { type: 'search', 'data-fk': 'ftq', value: f.q, placeholder: T('description, agent, project…'), oninput: (e) => { f.q = e.target.value; st.colMore = {}; st.listMore = 0; paint(); } })),
        st.tv === 'board' ? h('label', { class: 'ag-tog' }, h('input', { type: 'checkbox', 'data-fk': 'fte', checked: st.showEmpty, onchange: (e) => { st.showEmpty = e.target.checked; lsSet('showEmpty', st.showEmpty ? '1' : '0'); paint(); } }), h('span', null, T('Show empty columns'))) : null,
        h('span', { class: 'ag-faint' }, tasks.length + ' ' + T('of') + ' ' + all.length),
        counts.map(([k, n]) => h('span', { class: 'ag-chip ag-c-' + SK[k][1] }, h('i', { 'aria-hidden': 'true' }), SK[k][0] + ' ' + n))) : null,
      all.length ? (st.tv === 'board' ? board : list) : null,
    ];
  };

  VIEWS.sessions = (d) => {
    const all = d.sessions || [], f = st.fSess;
    const projects = [...new Set(all.map((s) => s.project).filter(Boolean))].sort();
    const fams = [...new Set(all.map((s) => family(s.model)))].sort();
    const rows = all.filter((s) => (!f.project || s.project === f.project) && (!f.family || family(s.model) === f.family) && (!f.q || [s.project, s.model, s.session_id, s.mode, s.status].join(' ').toLowerCase().includes(f.q.toLowerCase())));
    const sel = (key, label, opts) => h('label', { class: 'ag-f' }, h('span', null, label), h('select', { 'data-fk': 'f' + key, onchange: (e) => { f[key] = e.target.value; paint(); } }, h('option', { value: '' }, T('All')), opts.map((o) => h('option', { value: o, selected: f[key] === o }, o))));
    return [
      h('div', { class: 'ag-bar ag-filters' }, sel('project', T('Project'), projects), sel('family', T('Model'), fams),
        h('label', { class: 'ag-f' }, h('span', null, T('Search')), h('input', { type: 'search', 'data-fk': 'fq', value: f.q, placeholder: T('project, model, ID…'), oninput: (e) => { f.q = e.target.value; paint(); } })),
        h('span', { class: 'ag-faint' }, rows.length + T(' of ') + all.length)),
      card(T('Session history'), 'MEASURED', table([{ h: T('Project') }, { h: T('Model') }, { h: T('Mode') }, { h: T('State') }, { h: T('Start') }, { h: T('Last activity') }, { h: T('Prompts'), num: 1 }, { h: T('Agents'), num: 1 }, { h: T('Tokens'), num: 1 }, { h: T('USD (equiv.)'), num: 1 }],
        rows.map((s) => [s.project || NA, s.model || NA, s.mode || NA, chip(s.status), fmtT(s.started), fmtT(s.lastActivity), fmtN(s.prompts), fmtN(s.agents), fmtTok(s.usage && s.usage.total), fmtUsd(s.usd, s.usdKnown)]), T('Session history'))),
    ];
  };

  // E5 r4 N3: ISO day keys ("By day") -> short locale date (sk: "30. 11."), everything else as is
  const fmtKey = (k) => { const t = Date.parse(k); return /^\d{4}-\d{2}-\d{2}$/.test(String(k)) && !isNaN(t) ? new Date(t).toLocaleDateString(LOCALE, { day: 'numeric', month: 'numeric', timeZone: 'UTC' }) : String(k); };
  function usageTable(title, rows, opts = {}) {
    rows = rows || [];
    const max = Math.max(1, ...rows.map((r) => (r.usage && r.usage.total) || 0));
    const med = opts.flag ? median(rows.map((r) => opts.flag(r)).filter((x) => x != null)) : null;
    const cols = [{ h: T('Key') }, { h: T('Share') }, { h: T('Input'), num: 1 }, { h: T('Output'), num: 1 }, { h: T('Cache read'), num: 1 }, { h: T('Cache write'), num: 1 }, { h: T('Thinking'), num: 1 }, { h: T('Total'), num: 1 }, { h: T('Requests'), num: 1 }, { h: T('USD (API equiv.)'), num: 1 }];
    const data = rows.map((r) => {
      const u = r.usage || {}; const hot = med && opts.flag(r) != null && opts.flag(r) > 2 * med;
      return [h('span', null, fmtKey(r.key), hot ? badge(T('> 2x median per run'), 'amber') : null), h('span', { class: 'ag-bar-o', role: 'img', 'aria-label': Math.round((u.total || 0) / max * 100) + T(' % of the largest') }, pbar(Math.round((u.total || 0) / max * 100))),
        fmtTok(u.input), fmtTok(u.output), fmtTok(u.cache_read), fmtTok(u.cache_creation), fmtTok(u.thinking), h('b', null, fmtTok(u.total)), fmtN(u.requests), fmtUsd(r.usd, r.usdKnown)];
    });
    return card(title, 'MEASURED', table(cols, data, title));
  }
  VIEWS.tokeny = (d) => {
    const U = d.usage || {};
    const perRun = {}; for (const a of [...((d.org && d.org.agents) || []), ...((d.org && d.org.builtIn) || [])]) { const s = a.stats || a; if (s.runs > 0) perRun[a.id] = s.usage.total / s.runs; }
    return [
      h('div', { class: 'glass ag-card ag-qual' }, h('h3', null, T('Data quality')), h('p', null, U.quality || NA), h('p', { class: 'ag-usd' }, T('USD is always an "API equivalent (estimate, not an invoice)". For an unknown model N/A is shown.'))),
      usageTable(T('By model family'), U.byFamily), usageTable(T('By model'), U.byModel),
      usageTable(T('By agent (highlighted > 2x median tokens per run)'), U.byAgent, { flag: (r) => (perRun[r.key] != null ? perRun[r.key] : null) }),
      usageTable(T('By project'), U.byProject), usageTable(T('By mode'), U.byMode), usageTable(T('By day'), U.byDay),
    ];
  };

  const taskIdOf = (agentId, d) => { const r = ((d.live && d.live.recent) || []).find((x) => x.agent_id === agentId); return (r && r.task_id) || null; };
  function outcomeForm(a, d) {
    const task = a.task_id || taskIdOf(a.agent_id, d);
    if (!task) return h('div', { class: 'ag-faint' }, T('Recording the outcome is not possible - the run has no traceable task_id (record it via house.mjs outcome).'));
    const k = 'oc:' + task;
    return h('div', { class: 'ag-inl ag-ocf' }, sel(k + ':r', 'success', [['success', T('success')], ['partial', T('partial')], ['fail', T('fail')]], { 'aria-label': T('Advisor outcome') }),
      inp(k + ':n', '', { type: 'text', maxlength: '300', placeholder: T('note'), 'aria-label': T('Outcome note') }),
      btn(T('Record'), k, () => act('outcome', { task, result: dr(k + ':r', 'success'), note: (st.draft[k + ':n'] || '').trim() || undefined }, { key: k, ok: T('Advisor outcome recorded.'), draft: k })));
  }
  VIEWS.fable = (d) => {
    const F = d.fable || {};
    return [
      h('div', { class: 'ag-grid' },
        kpi(T('Activations'), fmtN(F.activations), null, 'MEASURED'), kpi(T('Token share'), pct(F.share), T('tokens: ') + fmtTok(F.tokens), 'DERIVED'),
        kpi(T('Via escalation (cto-advisor)'), fmtN(F.viaEscalation), T('planned'), 'MEASURED'), kpi(T('Unplanned'), fmtN(F.unplanned), F.unplanned > 0 ? T('Brain model outside cto-advisor - check it') : T('ok'), 'MEASURED', { warn: F.unplanned > 0 })),
      card(T('Advisor activations table'), 'MEASURED', table([{ h: T('Agent') }, { h: T('Project') }, { h: T('Description') }, { h: T('Start') }, { h: T('Duration') }, { h: T('Tokens'), num: 1 }, { h: T('USD (equiv.)'), num: 1 }, { h: T('Origin') }, { h: T('Outcome and record') }],
        (F.list || []).map((a) => [a.agent || NA, a.project || NA, a.description || NA, fmtT(a.started), fmtDur(a.duration_ms), fmtTok(a.tokens), fmtUsd(a.usd, a.usdKnown), a.viaEscalation ? badge(T('escalation'), 'green') : badge(T('unplanned'), 'amber'), a.outcome ? h('span', null, typeof a.outcome === 'object' ? JSON.stringify(a.outcome) : String(a.outcome), ' ', q('MANUAL')) : h('span', { class: 'ag-faint' }, T('not recorded')), outcomeForm(a, d)]), T('Advisor activations table'))),
    ];
  };

  VIEWS.graphify = (d) => {
    const G = d.graph || {};
    const kv = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);
    const list = (title, o) => card(title, 'MEASURED', kv(o).length ? table([{ h: T('Key') }, { h: T('Queries'), num: 1 }], kv(o).map(([k, v]) => [k, fmtN(v)]), title) : empty());
    return [
      h('div', { class: 'ag-grid' }, kpi(T('Queries'), fmtN(G.queries), null, 'MEASURED'), kpi(T('Updates'), fmtN(G.updates), null, 'MEASURED'), kpi(T('Failed'), fmtN(G.failed), null, 'MEASURED', { warn: G.failed > 0 }), kpi(T('Median query duration'), fmtDur(G.median_ms), null, 'DERIVED')),
      card(T('Graphs in projects'), 'MEASURED', table([{ h: T('Project') }, { h: T('Nodes'), num: 1 }, { h: T('Edges'), num: 1 }, { h: T('Files'), num: 1 }, { h: T('Updated') }, { h: 'Vek' }],
        (G.graphs || []).map((g) => [g.project, fmtN(g.nodes), fmtN(g.edges), fmtN(g.files), fmtFull(g.updated), h('span', null, fmtAge(g.ageHours), ' ', g.ageHours > 72 ? badge(T('stale'), 'amber') : null)]), T('Graphs'))),
      h('div', { class: 'ag-cols' }, list(T('Queries by agent'), G.byAgent), list(T('Queries by project'), G.byProject), list(T('Queries by command'), G.byCmd)),
      card(T('Benchmarks'), 'MANUAL', (G.benchmarks || []).length ? table([{ h: T('Log entry') }], G.benchmarks.map((b) => [typeof b === 'object' ? JSON.stringify(b) : String(b)]), T('Benchmarks')) : empty(T('No benchmarks yet (they are recorded by hand via sh-graph benchmark).'))),
    ];
  };

  VIEWS.kvalita = (d) => {
    const Q = d.quality || {}; const m = (e) => e.meta || {};
    const sk = Object.entries(Q.skills || {}).sort((a, b) => b[1] - a[1]);
    return [
      card(T('Tests'), 'MEASURED', table([{ h: T('State') }, { h: 'Runner' }, { h: T('Duration') }, { h: T('Project') }, { h: T('Started') }], (Q.tests || []).map((e) => [e.status ? badge(T(String(e.status)), e.status === 'passed' || e.status === 'ok' ? 'green' : 'rose') : NA, m(e).runner || m(e).command || NA, fmtDur(e.duration_ms), e.project || NA, fmtFull(e.ts)]), T('Tests'))),
      card(T('Escalations'), 'MEASURED', table([{ h: T('When') }, { h: T('Agent') }, { h: T('Project') }, { h: T('Reason') }], (Q.escalations || []).map((e) => [fmtFull(e.ts), e.agent_type || NA, e.project || NA, m(e).reason || m(e).condition || NA]), T('Escalations'))),
      card(T('Skills'), 'MEASURED', sk.length ? table([{ h: T('Skill') }, { h: T('Uses'), num: 1 }], sk.map(([k, v]) => [k, fmtN(v)]), T('Skills')) : empty(T('No skills used yet.'))),
    ];
  };

  VIEWS.nahlad = () => window.AIH_PREVIEW ? window.AIH_PREVIEW.view({ h, relT, fmtFull, badge, det, expert: st.expert }) : [empty(T('No previews here yet. When the designer prepares a screen design, it will appear here.'))];

  VIEWS.schvalenia = (d) => {
    const A = d.approvals || { pending: 0, requests: [], guard: [], note: '' };
    const KC = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'rose', OTHER: 'violet' }, KS = { PENDING: T('waiting'), APPROVED: T('approved'), REJECTED: T('rejected'), OTHER: T('other answer') };
    const OTHER_NO = ['plan', 'design', 'acceptance', 'signing', 'release', 'production', 'permissions', 'install'];
    const decide = (r, decision) => act('approval/decide', { id: r.id, decision, note: (st.draft['ap:' + r.id] || '').trim() || undefined }, { key: 'ap:' + r.id, ok: decision === 'APPROVED' ? T('Request approved.') : decision === 'OTHER' ? T('Answer saved.') : T('Request rejected.'), draft: 'ap:' + r.id });
    // WHAT the owner approves: a plan approval shows the decoded plan and the command lines, a design approval opens the preview
    const detailBox = (r) => {
      const x = r.detail; const yn = (v) => (v ? T('yes') : T('no'));
      // a baseline approval (phase V): the picture and the sha256 it is bound to are shown by compare-view.js, and it is decided right here (gui only, same strict check as every decision)
      if (x.kind === 'design' && x.stage === 'baseline' && window.AIH_COMPARE && window.AIH_COMPARE.baselineBox) return window.AIH_COMPARE.baselineBox(x, r.status, (state) => { if (st.blSha[r.id] !== state) { st.blSha[r.id] = state; paint(); } });
      if (x.kind === 'design') return h('div', { class: 'ag-form' }, h('p', null, T('This approval is about the design of the app. Look at the preview first.')), r.status === 'PENDING' ? h('p', { class: 'ag-banner ag-b-amber', role: 'note' }, T('Decide in the tab Preview of the app.')) : null,
        h('div', { class: 'ag-actions' }, x.previewId && window.AIH_PREVIEW ? h('button', { type: 'button', class: 'btn sm', onclick: () => { window.AIH_PREVIEW.open(x.productId, x.previewId, x.set === undefined ? undefined : (x.set || '_none')); goSub('nahlad'); } }, T('Open the preview')) : null));
      return h('div', { class: 'ag-form pv-plan' }, h('h4', null, T('What you are approving')),
        x.matches === false ? h('p', { class: 'ag-banner ag-b-rose', role: 'alert' }, T('The plan or commands changed after this request. Do not approve until the request is renewed.')) : null,
        h('dl', { class: 'ag-cfg' }, row2(T('Product'), x.product), row2(T('Level'), x.level || T('not set')), row2(T('Has screens (user interface)'), yn(x.ui)), row2(T('Touches login, data or personal data'), yn(x.authDataPii)), row2(T('Targets'), (x.targets || []).join(', ') || T('not set'))),
        h('p', null, h('b', null, T('Commands that may run on your computer'))),
        (x.commands || []).length ? h('ul', { class: 'ag-list' }, x.commands.map((c) => h('li', null, h('code', { class: 'pv-cmd' }, (c.argv || []).map((a) => (/[\s"']/.test(String(a)) ? JSON.stringify(String(a)) : String(a))).join(' ')), ' ', h('span', { class: 'ag-argv', 'aria-hidden': 'true' }, (c.argv || []).map((a) => h('code', { class: 'ag-arg' }, String(a)))), ' ', badge(c.standard ? T('standard') : T('custom - check carefully'), c.standard ? 'green' : 'amber'),
          c.argvCut > 0 ? h('p', { class: 'ag-banner ag-b-rose', role: 'alert' }, '...(+' + c.argvCut + ' ' + T('characters') + ') ' + T('The command is longer than shown. Do not approve it.')) : null, c.line ? h('div', { class: 'ag-faint' }, T('Agent description') + ': ' + c.line) : null))) : h('p', { class: 'ag-faint' }, T('No commands proposed.')));
    };
    const row2 = (k, v) => h('div', { class: 'ag-dr' }, h('dt', null, k), h('dd', null, String(v == null || v === '' ? '-' : v)));
    const req = (r) => {
      const row = (k, v) => v ? h('div', { class: 'ag-dr' }, h('dt', null, k), h('dd', null, String(v))) : null;
      return h('article', { class: 'glass ag-card ag-req', 'data-q': '1' },
        h('h3', null, r.title || r.id, badge(T(r.kind || 'other'), 'violet'), badge(KS[r.status] || r.status, KC[r.status] || 'slate')),
        h('dl', { class: 'ag-cfg' }, row(T('Reason'), r.reason), row(T('Benefit'), r.benefit), row(T('Risks'), r.risks), row(T('Alternatives'), r.alternatives),
          r.status !== 'PENDING' ? row(T('Decided'), fmtFull(r.decidedAt)) : null, r.decisionNote ? row(T('Decision note'), r.decisionNote) : null),
        // E5 r4 N5: scope / requester / project / created / ID collapsed by default
        det('rq:' + r.id, T('Request details'), h('dl', { class: 'ag-cfg' }, row(T('Scope'), r.scope), row(T('Requested by'), r.requestedBy), row(T('Project'), r.project), row(T('Created'), fmtFull(r.created)), row('ID', r.id))),
        r.detail ? detailBox(r) : null,
        r.status === 'PENDING' && (r.kind !== 'design' || (r.detail && r.detail.stage === 'baseline')) ? h('div', { class: 'ag-form' },
          lab(T('Note (optional)'), inp('ap:' + r.id, '', { type: 'text', maxlength: '300', placeholder: T('e.g. I approve only for this project') })),
          h('div', { class: 'ag-actions' }, btn(T('Approve'), 'ap:' + r.id + ':a', () => decide(r, 'APPROVED'), 'sm pri', { icon: 'okc', ...(r.kind === 'design' && r.detail && r.detail.stage === 'baseline' && st.blSha[r.id] !== 'ok' ? { disabled: true, title: st.blSha[r.id] === 'bad' ? T('The shown picture does NOT match the approval. Do not approve.') : T('Checking the picture…') } : {}) }), btn(T('Reject'), 'ap:' + r.id + ':r', () => decide(r, 'REJECTED'), 'sm', { icon: 'xc' }),
            OTHER_NO.includes(r.kind) ? null : btn(T('Other'), 'ap:' + r.id + ':o', () => decide(r, 'OTHER'), 'sm', (st.draft['ap:' + r.id] || '').trim() ? { title: T('Other answer - write it into the note') } : { disabled: true, title: T('Other answer - write it into the note') }), OTHER_NO.includes(r.kind) || (st.draft['ap:' + r.id] || '').trim() ? null : h('span', { class: 'ag-faint ag-other-why' }, T('"Other" unlocks once you type a note.')))) : null);
    };
    // pending design approvals of one design set (not baselines) are ONE compact card: the whole set is decided in the Design Studio -> Previews
    const isSetItem = (r) => r.status === 'PENDING' && r.kind === 'design' && r.detail && r.detail.kind === 'design' && !r.detail.stage && 'set' in r.detail;
    const setCard = (g) => h('article', { class: 'glass ag-card ag-req ag-setreq', 'data-q': '1' },
      h('h3', null, g.productName || g.productId, badge(T('design'), 'violet'), badge(T('waiting'), 'amber')),
      h('p', null, h('b', null, g.label), ' ', TP('1 picture is waiting', '{0} pictures are waiting', g.list.length)),
      h('p', { class: 'ag-faint' }, T('The whole design is decided in one place: Design Studio, tab Previews.')),
      // visible text (collapsed): screen, preview id and approval id of every picture, so the global search (textContent) finds a set by any of them
      det('setpics:' + g.productId + ':' + g.set, T('Pictures in the design'), h('ul', { class: 'ag-list' }, g.list.map((r) => h('li', null, [r.detail.screen, r.detail.previewId, r.id].filter(Boolean).join(' · '))))),
      h('div', { class: 'ag-actions' }, window.AIH_PREVIEW ? h('button', { type: 'button', class: 'btn sm pri', onclick: () => { window.AIH_PREVIEW.open(g.productId, g.list[0].detail.previewId, g.set); goSub('nahlad'); } }, T('Open in the Design Studio')) : null));
    const groupSets = (list) => {
      const map = new Map();
      for (const r of list) { const x = r.detail; const k = x.productId + '|' + (x.set || '_none'); let g = map.get(k); if (!g) { g = { productId: x.productId, set: x.set || '_none', label: x.setLabel || (x.set ? x.set : T('Older designs')), list: [], productName: r.project || null }; map.set(k, g); } g.list.push(r); }
      return [...map.values()];
    };
    const pendAll = A.requests.filter((r) => r.status === 'PENDING'), done = A.requests.filter((r) => r.status !== 'PENDING');
    const setGroups = groupSets(pendAll.filter(isSetItem)); const pend = pendAll.filter((r) => !isSetItem(r));
    return [
      what(T('requests from agents that need your consent. You can approve or reject them right here.')),
      st.expert ? h('p', { class: 'ag-banner ag-b-amber ag-note', role: 'note' }, T('A decision in the GUI is a recorded owner consent. Native Claude Code confirmations stay in force - the GUI does not bypass them.')) : null,
      h('h3', { class: 'ag-sec' }, T('Waiting for a decision'), h('span', { class: 'ag-count' }, String(pend.length + setGroups.length))),
      setGroups.map(setCard),
      pend.length || setGroups.length ? pend.map(req) : empty(T('No requests are waiting for a decision.')),
      done.length ? h('h3', { class: 'ag-sec' }, T('Handled'), h('span', { class: 'ag-count' }, String(done.length))) : null,
      done.map(req),
      (st.expert ? (x) => x : (x) => det('guard', T('Guard events (technical)'), x))(card(T('Guard events (ask / deny)'), 'MEASURED', table([{ h: T('When') }, { h: T('Type') }, { h: T('Tool') }, { h: T('Reason') }, { h: T('Agent') }, { h: T('Project') }], (A.guard || []).slice(0, 100).map((e) => [fmtFull(e.ts), badge(T(e.kind), e.kind === 'deny' ? 'rose' : 'amber'), e.tool || NA, e.reason || NA, e.agent || NA, e.project || NA]), T('Guard events')))),
    ];
  };

  const itemQ = (v, k) => (v && typeof v === 'object' ? v[k] : v);
  VIEWS.uspora = (d) => {
    const TS = d.timeSavings || { items: [], totals: {} }, tt = TS.totals || {}, lv = (d.manage && d.manage.levels) || ['L0', 'L1', 'L2', 'L3', 'L4'];
    const dm = (ms) => (num(ms) == null ? null : Math.round(ms / 6000) / 10);
    const num0 = (v) => { const n = Number(String(v).replace(',', '.')); return String(v).trim() !== '' && isFinite(n) ? n : null; };
    const it = (TS.items || []).find((x) => x.id === st.editItem);
    const saveEdit = () => {
      const P = 'it:' + it.id + ':'; const patch = {}; const g = (k) => (P + k in st.draft ? st.draft[P + k] : undefined);
      const bm = g('bm'), hm = g('hm'), ql = g('q'), uat = g('uat'), res = g('res'), lvl = g('lvl'), att = g('att');
      if (bm !== undefined && String(bm).trim() !== '') patch.baselineMin = num0(bm); if (g('bn') !== undefined && String(g('bn')).trim() !== '') patch.baselineNote = String(g('bn')).trim();
      if (hm !== undefined && String(hm).trim() !== '') patch.humanMin = num0(hm);
      if (ql) patch.quality = Number(ql); if (uat === 'yes' || uat === 'no') patch.uat = uat === 'yes'; if (res) patch.result = res; if (lvl && lvl !== it.level) patch.level = lvl; if (att !== undefined && String(att).trim() !== '') patch.attempts = num0(att);
      if (patch.baselineNote && patch.baselineMin == null) patch.baselineMin = dm(it.baseline_ms);
      if (Object.entries(patch).some(([k, v]) => v === null)) { st.toast = { kind: 'err', text: T('Numeric fields must contain a number.') }; paint(); return; }
      if (!Object.keys(patch).length) { st.toast = { kind: 'err', text: T('Nothing to save - fill in at least one field.') }; paint(); return; }
      act('item/update', { id: it.id, patch }, { key: 'itemsave', ok: T('Task updated.'), draft: P, done: () => { st.editItem = null; } });
    };
    const edit = it ? card(T('Edit task: ') + it.title, 'MANUAL',
      h('p', { class: 'ag-faint' }, T('Fill in only the fields you want to change. Empty fields are not sent. Values entered manually have the quality MANUAL.')),
      h('div', { class: 'ag-formgrid' },
        lab(T('Baseline (min without AI)'), inp('it:' + it.id + ':bm', '', { type: 'text', inputmode: 'decimal', placeholder: dm(it.baseline_ms) == null ? T('minutes') : T('now ') + dm(it.baseline_ms) })),
        lab(T('Baseline note'), inp('it:' + it.id + ':bn', '', { type: 'text', maxlength: '200', placeholder: (it.baseline && it.baseline.note) || T('how the estimate was made') })),
        lab(T('Human time with AI (min)'), inp('it:' + it.id + ':hm', '', { type: 'text', inputmode: 'decimal', placeholder: dm(it.human_ms) == null ? T('minutes') : T('now ') + dm(it.human_ms) })),
        lab(T('Quality (1-5)'), sel('it:' + it.id + ':q', '', [['', T('(no change)')], ...[1, 2, 3, 4, 5].map((n) => [String(n), String(n)])])),
        lab(T('UAT passed'), sel('it:' + it.id + ':uat', '', [['', T('(no change)')], ['yes', T('yes')], ['no', T('no')]])),
        lab(T('Result'), sel('it:' + it.id + ':res', '', [['', T('(no change)')], ['success', T('success')], ['partial', T('partial')], ['fail', T('fail')], ['cancelled', T('cancelled')]])),
        lab(T('Level'), sel('it:' + it.id + ':lvl', it.level, lv.map((l) => [l, l]))),
        lab(T('Attempts (1-50)'), inp('it:' + it.id + ':att', '', { type: 'text', inputmode: 'numeric', placeholder: T('now ') + fmtN(it.attempts) }))),
      h('div', { class: 'ag-actions' }, btn(T('Save'), 'itemsave', saveEdit, 'sm pri'), h('button', { type: 'button', class: 'btn sm', onclick: () => { st.editItem = null; paint(); } }, T('Cancel')))) : null;
    const add = () => {
      const title = String(st.draft['ni:t'] || '').trim(), est = num0(st.draft['ni:e'] || '');
      if (!title) { st.toast = { kind: 'err', text: T('Enter a task title.') }; paint(); return; }
      if (est == null || est <= 0) { st.toast = { kind: 'err', text: T('The effort estimate must be a positive number of minutes.') }; paint(); return; }
      const b = { title, level: st.draft['ni:l'] || 'L2', estimateMin: est }; const p = String(st.draft['ni:p'] || '').trim(); if (p) b.project = p;
      act('item/add', b, { key: 'itemadd', ok: T('Task added.'), draft: 'ni:' });
    };
    const AU = TS.auto || [], aT = TS.autoTotals || {};
    const auF = { p: st.draft['au:p'] || '', l: st.draft['au:l'] || '', nb: st.draft['au:nb'] === true };
    const auRows = AU.filter((x) => (!auF.p || x.project === auF.p) && (!auF.l || x.level === auF.l) && (!auF.nb || num(x.baseline_ms) == null));
    const auCap = 50 * (Number(st.draft['au:pg']) || 1), auShown = auRows.slice(0, auCap);
    const auProj = [...new Set(AU.map((x) => x.project).filter(Boolean))].sort();
    const auLv = [...new Set(AU.map((x) => x.level).filter(Boolean))].sort();
    const fsel = (k, label, opts) => h('label', { class: 'ag-f' }, h('span', null, label), h('select', { 'data-fk': 'au:' + k, onchange: (e) => { st.draft['au:' + k] = e.target.value; st.draft['au:pg'] = 1; paint(); } }, h('option', { value: '' }, T('All')), opts.map((o) => h('option', { value: o, selected: st.draft['au:' + k] === o }, o))));
    const saveBase = (x) => {
      const k = 'ab:' + x.id, mn = num0(st.draft[k + ':m'] || ''), rv = String(st.draft[k + ':r'] || '').trim() === '' ? undefined : num0(st.draft[k + ':r']);
      if (mn == null || mn <= 0) { st.toast = { kind: 'err', text: T('Enter the effort without AI in minutes (a positive number).') }; paint(); return; }
      if (rv === null || (rv !== undefined && rv < 0)) { st.toast = { kind: 'err', text: T('Review time must be a number of minutes (0 or more).') }; paint(); return; }
      const b = { task: x.id, minutes: mn }; if (rv !== undefined) b.reviewMin = rv;
      act('baseline', b, { key: k, ok: T('Baseline recorded (MANUAL).'), draft: k, done: () => { st.draft['au:open'] = ''; } });
    };
    const autoCard = card(T('Automatic tasks (from the activity log)'), 'DERIVED',
      h('p', { class: 'ag-faint' }, T('Each of your prompts = a task; delivery time is measured, the level is estimated from the number of agents; add the effort without AI and the review time - then the saving is computed.')),
      h('div', { class: 'ag-grid' },
        kpi(T('Automatic tasks'), fmtN(aT.tasks), T('with baseline: ') + fmtN(aT.withBaseline), 'DERIVED'),
        kpi(T('Total delivery time'), fmtDur(aT.elapsed_ms), null, aT.elapsedQ || 'MEASURED')),
      h('div', { class: 'ag-bar ag-filters' }, fsel('p', T('Project'), auProj), fsel('l', T('Level'), auLv),
        h('label', { class: 'ag-tog' }, h('input', { type: 'checkbox', 'data-fk': 'au:nbc', checked: auF.nb, onchange: (e) => { st.draft['au:nb'] = e.target.checked; st.draft['au:pg'] = 1; paint(); } }), h('span', null, T('Only without baseline'))),
        h('span', { class: 'ag-faint' }, auRows.length + T(' of ') + AU.length)),
      auRows.length ? h('div', { class: 'tablewrap ag-table ag-auto', tabindex: '0', role: 'region', 'aria-label': T('Automatic tasks') },
        h('table', null, h('thead', null, h('tr', null, [T('Start'), T('Project'), T('Level'), T('Duration'), T('Agents'), T('Tokens · USD'), 'Test', T('Baseline'), T('Human with AI'), T('Saving')].map((c) => h('th', null, h('span', { class: 'ag-th' }, c))))),
          h('tbody', null, auShown.flatMap((x) => {
            const k = 'ab:' + x.id, open = st.draft['au:open'] === x.id, ag = [...new Set(x.agents || [])].join(', ');
            const tr = h('tr', null,
              h('td', { title: fmtFull(x.started) }, fmtT(x.started)),
              h('td', { class: 'ag-trunc', title: x.project || '' }, x.project || NA),
              h('td', { title: T('Level estimated (DERIVED) from the number of agents') }, badge(x.level || '?', 'violet')),
              h('td', { title: x.status === 'RUNNING' ? T('Running - live duration') : T('Delivery time (MEASURED)') }, x.status === 'RUNNING' && x.started ? h('span', { 'data-live-start': x.started }, liveDur(x.started)) : fmtDur(x.elapsed_ms), x.status === 'RUNNING' ? ' ●' : ''),
              h('td', { class: 'ag-trunc', title: ag || T('no agents') }, ag || '0'),
              h('td', { title: T('Tokens and USD (equivalent)') }, fmtTok(x.usage && x.usage.total) + ' · ' + fmtUsd(x.usd, x.usdKnown)),
              h('td', { title: x.tests ? T('Tests passed ') + (x.tests.passed || 0) + T(', failed ') + (x.tests.failed || 0) : T('Tests: N/A') }, x.tests ? (x.tests.failed ? '✗ ' + x.tests.failed : '✓ ' + (x.tests.passed || 0)) : NA),
              h('td', null, num(x.baseline_ms) == null ? NA + ' ' : fmtDur(x.baseline_ms) + ' ', q(x.baselineQ || 'UNAVAILABLE'), ' ',
                h('button', { type: 'button', class: 'btn sm ag-mini', 'aria-expanded': String(open), title: T('Add a baseline (effort without AI and review)'), 'aria-label': T('Add the baseline of the task ') + fmtT(x.started), onclick: () => { st.draft['au:open'] = open ? '' : x.id; paint(); const f = st.body.querySelector('[data-fk="' + CSS.escape(k + ':m') + '"]'); if (f) f.focus(); } }, '✎')),
              h('td', { title: T('Human time: ') + (x.humanQ || 'UNAVAILABLE') }, fmtDur(x.human_ms)),
              h('td', null, num(x.saved_ms) == null ? NA : fmtDur(x.saved_ms) + ' ', num(x.saved_ms) == null ? null : q('ESTIMATED')));
            if (!open) return [tr];
            return [tr, h('tr', { class: 'ag-edrow' }, h('td', { colspan: '10' }, h('span', { class: 'ag-inl' }, h('span', null, T('Without AI:')), inp(k + ':m', '', { type: 'text', inputmode: 'decimal', placeholder: 'min', 'aria-label': T('Effort without AI in minutes') }), h('span', null, T('· Review:')), inp(k + ':r', '', { type: 'text', inputmode: 'decimal', placeholder: 'min', 'aria-label': T('Review time in minutes') }), btn(T('Save'), k, () => saveBase(x)), h('button', { type: 'button', class: 'btn sm', onclick: () => { st.draft['au:open'] = ''; paint(); } }, T('Cancel')))))];
          }))))
        : empty(T('No tasks for the selected filter.')),
      auRows.length > auShown.length ? h('div', { class: 'ag-actions' }, h('button', { type: 'button', class: 'btn sm', 'data-fk': 'au:more', onclick: () => { st.draft['au:pg'] = (Number(st.draft['au:pg']) || 1) + 1; paint(); } }, T('Show more (') + (auRows.length - auShown.length) + ')')) : null);
    return [
      h('div', { class: 'ag-grid' },
        kpi(T('Total estimated saving'), fmtDur(tt.saved_ms), T('tasks with data: ') + fmtN(tt.withData) + T(' of ') + fmtN(tt.items), tt.quality || 'ESTIMATED'),
        kpi(T('Tasks'), fmtN(tt.items), null, 'MANUAL')),
      h('p', { class: 'ag-banner ag-b-cyan', role: 'note' }, tt.note || T('Saving = baseline - human time with AI. Parallel agents are not added to delivery time.')),
      autoCard,
      card(T('Work items'), 'ESTIMATED', (TS.items || []).length ? table(
        [{ h: T('Task') }, { h: T('Baseline (without AI)') }, { h: T('Human time with AI') }, { h: T('Delivery (actual)') }, { h: T('Agents: sum vs. parallel') }, { h: T('Estimated saving') }, { h: T('Speed-up'), num: 1 }, { h: T('Action') }],
        TS.items.map((x) => [
          h('span', null, h('b', null, x.title), ' ', badge(x.level || '?', 'violet'), h('br'), h('small', { class: 'ag-faint' }, [x.project, x.result ? T('result: ') + x.result : T('open'), T('attempts ') + fmtN(x.attempts), x.quality != null ? T('quality ') + itemQ(x.quality, 'score') + '/5' : null, x.uat != null ? 'UAT ' + (itemQ(x.uat, 'passed') ? T('yes') : T('no')) : null].filter(Boolean).join(' · '))),
          h('span', null, fmtDur(x.baseline_ms), ' ', q(x.baselineQ || 'UNAVAILABLE')),
          h('span', null, fmtDur(x.human_ms), ' ', q(x.humanQ || 'UNAVAILABLE')),
          h('span', null, fmtDur(x.elapsed_ms), ' ', q(x.elapsedQ || 'UNAVAILABLE')),
          h('span', null, T('sum ') + fmtDur(x.agent_sum_ms) + T(' / parallel ') + fmtDur(x.agent_wall_ms), h('br'), h('small', { class: 'ag-faint' }, T('saved by parallelism ') + fmtDur(x.parallel_saved_ms) + T(' · agents ') + fmtN(x.agents) + T(' - not added to delivery time'))),
          h('span', null, fmtDur(x.saved_ms), ' ', q(x.savedQ === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'ESTIMATED')),
          num(x.speedup) == null ? NA : nf(x.speedup, 1) + '×',
          h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Edit task ') + x.title, onclick: () => { st.editItem = x.id; paint(); const f = st.body.querySelector('[data-fk^="it:"]'); if (f) f.scrollIntoView({ block: 'center' }); } }, T('Edit'))]), T('Work items'))
        : empty(T('No work items yet. The CEO opens them automatically for L2 and higher tasks (house.mjs item start); you can also add them by hand below.'))),
      edit,
      card(T('Add task'), 'MANUAL', h('div', { class: 'ag-formgrid' },
        lab(T('Title'), inp('ni:t', '', { type: 'text', maxlength: '200' })),
        lab(T('Level'), sel('ni:l', 'L2', lv.map((l) => [l, l]))),
        lab(T('Effort estimate without AI (min)'), inp('ni:e', '', { type: 'text', inputmode: 'decimal' })),
        lab(T('Project (optional)'), inp('ni:p', '', { type: 'text', maxlength: '120' }))),
      h('div', { class: 'ag-actions' }, btn(T('Add task'), 'itemadd', add, 'sm pri'))),
    ];
  };

  // ---- Efektivita ----
  const COMP_SK = { success: T('Success'), quality: T('Quality (ratings)'), efficiency: T('Token efficiency'), speed: T('Speed'), escalation: T('Escalations (advisor)') };
  VIEWS.efektivita = (d) => {
    const E = d.effectiveness || { weights: {}, list: [] }, W = E.weights || {};
    const keys = Object.keys(COMP_SK);
    const saveW = () => {
      const w = {}; for (const k of keys) { const v = st.draft['w:' + k]; if (v !== undefined) { const n = Number(String(v).replace(',', '.')); if (String(v).trim() === '' || !(n >= 0 && n <= 10)) { st.toast = { kind: 'err', text: T('Weight "') + COMP_SK[k] + T('" must be 0-10.') }; paint(); return; } w[k] = n; } }
      if (!Object.keys(w).length) { st.toast = { kind: 'err', text: T('No weight was changed.') }; paint(); return; }
      act('config', { patch: { scoreWeights: w } }, { key: 'weights', ok: T('Weights saved.'), restart: true, draft: 'w:' });
    };
    const toggle = (a) => { if (st.openEff.has(a)) st.openEff.delete(a); else st.openEff.add(a); paint(); };
    return [
      h('p', { class: 'ag-banner ag-b-amber ag-note', role: 'note' }, T('Informational - routing does not use it; it must not motivate bypassing tests. The score is neither a goal nor a reward for agents.')),
      card(T('Agent effectiveness score'), 'DERIVED',
        (E.list || []).length ? h('div', { class: 'tablewrap ag-table mc-tblwrap', tabindex: '0', role: 'region', 'aria-label': T('Agent score') }, h('table', null,
          h('thead', null, h('tr', null, [T('Agent'), T('Family'), T('Runs'), T('Score'), T('Coverage'), 'Detail'].map((c, i) => h('th', { class: i === 2 || i === 3 || i === 4 ? 'ag-num' : null }, h('span', { class: 'ag-th' }, c))))),
          h('tbody', null, E.list.flatMap((a) => {
            const open = st.openEff.has(a.agent);
            const rows = [h('tr', null,
              h('td', null, h('b', null, a.agent), a.builtIn ? ' ' : null, a.builtIn ? badge(T('built-in'), 'faint') : null),
              h('td', null, a.family || NA), h('td', { class: 'ag-num' }, fmtN(a.runs)),
              h('td', { class: 'ag-num' }, a.score == null ? h('span', null, badge(T('insufficient data'), 'slate'), h('br'), h('small', { class: 'ag-faint' }, a.why || '')) : h('b', null, String(a.score) + ' / 100')),
              h('td', { class: 'ag-num' }, pct(a.coverage)),
              h('td', null, h('button', { type: 'button', class: 'btn sm', 'aria-expanded': String(open), 'aria-label': T('Score breakdown ') + a.agent, onclick: () => toggle(a.agent) }, open ? T('Hide') : T('Breakdown'))))];
            if (open) rows.push(h('tr', { class: 'ag-sub' }, h('td', { colspan: '6' }, h('dl', { class: 'ag-cfg' }, keys.map((k) => h('div', { class: 'ag-dr' }, h('dt', null, COMP_SK[k] + T(' (weight ') + fmtN((a.weights || W)[k]) + ')'), h('dd', null, a.components && a.components[k] != null ? (a.components[k] * 100).toFixed(0) + ' %' : T('not available'))))))));
            return rows;
          }))))
          : empty(T('No agents to evaluate yet.')),
        h('p', { class: 'ag-faint' }, T('The score is computed only from ') + fmtN(E.minRuns) + T(' runs and when at least half of the weights are available.'))),
      card(T('Formula'), null, h('p', { class: 'ag-formula' }, E.formula || NA)),
      card(T('Component weights'), 'MANUAL',
        h('div', { class: 'ag-formgrid' }, keys.map((k) => lab(COMP_SK[k] + ' (0–10)', inp('w:' + k, W[k], { type: 'text', inputmode: 'decimal' })))),
        h('div', { class: 'ag-actions' }, btn(T('Save weights'), 'weights', saveW, 'sm pri')), h('p', { class: 'ag-faint' }, T('Changing the weights only recomputes the displayed score, nothing else.'))),
    ];
  };

  const famOf = (m) => String(m || '').toLowerCase();
  VIEWS.nastavenia = (d) => {
    const c = d.config || {}, M = d.manage;
    const modes = (M && M.modes) || ['ECO', 'BALANCED', 'MAX'], models = (M && M.models) || [];
    const saveCfg = () => {
      const patch = {}; const g = (k, cur) => (('cfg:' + k) in st.draft ? st.draft['cfg:' + k] : cur);
      for (const k of ['mode', 'orchestration', 'telemetry', 'graphify']) { const v = g(k, c[k]); if (v !== c[k] && v !== undefined && v !== '') patch[k] = v; }
      for (const k of ['maxParallelAgents', 'retentionDays']) { const v = g(k, c[k]); if (String(v).trim() !== String(c[k])) { const n = Number(v); if (!isFinite(n) || String(v).trim() === '') { st.toast = { kind: 'err', text: T('Field "') + k + T('" must be a number.') }; paint(); return; } patch[k] = n; } }
      if (!Object.keys(patch).length) { st.toast = { kind: 'err', text: T('Nothing was changed.') }; paint(); return; }
      const go = () => act('config', { patch }, { key: 'cfg', ok: T('Settings saved.'), restart: true, draft: 'cfg:' });
      if (patch.mode === 'MAX') confirmBox(T('Switch to MAX mode?'), T('MAX mode is more powerful but much more expensive in subscription limits. Continue?'), T('Switch to MAX'), go); else go();
    };
    const cfgBlock = M ? card(T('Configuration'), null,
      st.expert ? null : h('p', { class: 'ag-faint' }, T('ECO = cheap, BALANCED = recommended, MAX = thorough but more expensive.')),
      h('div', { class: 'ag-formgrid' },
        labT(st.expert ? T('Mode (config)') : T('Working mode'), 'config: mode', sel('cfg:mode', c.mode, modes.map((m) => [m, m]))),
        labT(st.expert ? 'maxParallelAgents (1–6)' : T('Most agents at once'), 'config: maxParallelAgents (1–6)', inp('cfg:maxParallelAgents', c.maxParallelAgents, { type: 'text', inputmode: 'numeric' })),
        labT(st.expert ? 'retentionDays (7–730)' : T('Keep the activity log (days)'), 'config: retentionDays (7–730)', inp('cfg:retentionDays', c.retentionDays, { type: 'text', inputmode: 'numeric' }))),
      h('div', { class: 'ag-togs' }, chk('cfg:orchestration', c.orchestration, st.expert ? T('Orchestration') : T('Delegate work to agents'), 'config: orchestration'), chk('cfg:telemetry', c.telemetry, T('Activity log'), 'config: telemetry'), chk('cfg:graphify', c.graphify, st.expert ? 'Graphify' : T('Code map (Graphify)'), 'config: graphify')),
      st.expert ? h('p', { class: 'ag-faint' }, T('advisorAutoApprove: ') + (c.fableAutoApprove ? T('on') : T('off')) + T(' (cannot be changed from the GUI - only by hand in config.json) · disabledProjects: ') + ((c.disabledProjects || []).length ? c.disabledProjects.join(', ') : T('none')))
        : h('p', { class: 'ag-faint' }, c.fableAutoApprove ? T('The advisor model may start without asking (set by hand in config.json).') : T('The advisor model always asks for approval.'), (c.disabledProjects || []).length ? T(' Disabled projects: ') + c.disabledProjects.join(', ') + '.' : ''),
      h('div', { class: 'ag-actions' }, btn(T('Save settings'), 'cfg', saveCfg, 'sm pri')), h('p', { class: 'ag-restart' }, RESTART))
      : card(T('Configuration'), null, empty(T('Settings management is not available (manage.mjs is missing).')));
    const agents = ((d.org && d.org.agents) || []).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const setModel = (a, v) => {
      const go = () => act('agent/model', { name: a.id, model: v }, { key: 'am:' + a.id, ok: T('Agent model ') + a.id + T(' changed to ') + v + '.', restart: true, draft: 'am:' + a.id });
      const cur = String(a.model || 'inherit');
      if (v === 'fable' || famOf(cur).includes('fable')) confirmBox(T('Model change linked to Fable'), T('Agent ') + a.id + ': ' + cur + ' → ' + v + T('. Fable is the most expensive model and may only be used through an approved escalation. Really change it?'), T('Change model'), go); else go();
    };
    const setActive = (name, on) => confirmBox(on ? T('Enable the agent?') : T('Disable the agent?'), (on ? T('Agent ') : T('Agent ')) + name + (on ? T(' returns to ~/.claude/agents.') : T(' moves to ~/.claude/agents-disabled and the CEO will not be able to use it.')) + ' ' + RESTART, on ? T('Enable') : T('Disable'), () => act('agent/active', { name, active: on }, { key: 'aa:' + name, ok: T('Agent ') + name + (on ? T(' enabled.') : T(' disabled.')), restart: true }));
    const showPrompt = async (name, ev) => {
      try { const r = await fetch('/api/agents/prompt?name=' + encodeURIComponent(name), { cache: 'no-store', headers: { 'X-AIH-Token': TOKEN() } }); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); openModal({ title: T('Agent prompt ') + name, body: h('div', null, h('p', { class: 'ag-faint' }, (j.active ? T('active') : T('disabled')) + ' · ' + j.file), h('pre', { class: 'ag-pre', tabindex: '0' }, j.text)) }); }
      catch (e) { st.toast = { kind: 'err', text: T('Could not load the prompt: ') + errText(e) }; paint(); }
    };
    const agentBlock = M ? card(T('Agent management'), null,
      h('p', { class: 'ag-faint' }, T('A model change or disabling is backed up and written to the audit log. ') + RESTART),
      agents.length ? table([{ h: T('Agent') }, { h: T('Model') }, { h: T('Active') }, { h: 'Prompt' }],
        agents.map((a) => [h('span', null, h('b', null, a.id), h('br'), h('small', { class: 'ag-faint' }, (a.department || '') + (a.tier ? ' · ' + T('tier') + ': ' + a.tier : ''))),
          h('span', { class: 'ag-inl' }, sel('am:' + a.id, a.model || 'inherit', (!a.model || models.includes(a.model) ? models : [a.model, ...models]).map((m) => [m, m]), { 'aria-label': T('Agent model ') + a.id }), btn(T('Change'), 'am:' + a.id, () => { const v = st.draft['am:' + a.id]; if (!v || v === String(a.model || 'inherit')) { st.toast = { kind: 'err', text: T('Choose a model other than the current one (') + (a.model || 'inherit') + ').' }; paint(); return; } setModel(a, v); })),
          h('span', { class: 'ag-inl' }, badge(T('active'), 'green'), btn(T('Disable'), 'aa:' + a.id, () => setActive(a.id, false))),
          h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Show agent prompt ') + a.id, onclick: () => showPrompt(a.id) }, T('Show prompt'))]), T('Agents')) : empty(T('No active agents.')),
      (M.disabledAgents || []).length ? h('div', null, h('h3', { class: 'ag-sec' }, T('Disabled agents')), table([{ h: T('Agent') }, { h: T('Action') }], M.disabledAgents.map((n) => [h('b', null, n), h('span', { class: 'ag-inl' }, btn(T('Enable'), 'aa:' + n, () => setActive(n, true)), h('button', { type: 'button', class: 'btn sm', 'aria-label': T('Show agent prompt ') + n, onclick: () => showPrompt(n) }, T('Show prompt')))]), T('Disabled agents'))) : null) : null;
    const restore = (b) => confirmBox(T('Restore from backup?'), T('Backup ') + b.id + T(' overwrites the current files: ') + (b.files || []).join(', ') + T('. The current state is also backed up before the restore. ') + RESTART, T('Refresh'), () => act('backup/restore', { id: b.id }, { key: 'bk:' + b.id, ok: T('Backup ') + b.id + T(' restored.'), restart: true }));
    const bk = M ? card(T('Backups'), null, (M.backups || []).length ? table([{ h: 'ID' }, { h: T('Files') }, { h: T('Action') }], M.backups.map((b) => [h('code', null, b.id), (b.files || []).join(', ') || NA, btn(T('Refresh'), 'bk:' + b.id, () => restore(b))]), T('Backups')) : empty(T('No backups yet - they are created at the first change.'))) : null;
    const audit = M ? card(T('Audit log (last 50)'), null, table([{ h: T('When') }, { h: T('Who') }, { h: T('Action') }, { h: 'Detail' }], (M.audit || []).slice(0, 50).map((e) => { const { ts, by, action, label, ...rest } = e; return [fmtFull(ts), by || NA, h('b', { title: action || '' }, label || action || NA), h('code', null, JSON.stringify(rest).slice(0, 220))]; }), 'Audit log')) : null;
    const exp = M ? card('Export', null, h('p', null, T('Downloads the AI House configuration (settings, agents and manual data) as JSON.')), h('div', { class: 'ag-actions' }, btn(T('Export configuration'), 'export', async () => {
      st.busy.add('export'); paint();
      try { const r = await fetch('/api/agents/export', { cache: 'no-store', headers: { 'X-AIH-Token': TOKEN() } }); if (!r.ok) throw new Error('HTTP ' + r.status); const blob = new Blob([JSON.stringify(await r.json(), null, 2)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(blob), download: 'ai-house-export-' + new Date().toISOString().slice(0, 10) + '.json' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); st.toast = { kind: 'ok', text: T('Export downloaded.') }; }
      catch (e) { st.toast = { kind: 'err', text: T('Export failed: ') + errText(e) }; }
      st.busy.delete('export'); paint();
    }, 'sm pri'))) : null;
    const adv = (key, t, c) => (c ? det(key, t, st.expert ? c : noh(c)) : null);
    return st.expert ? [cfgBlock, agentBlock, bk, audit, exp].filter(Boolean)
      : [what(T('here you can change how the agents behave (mode, model, switching on and off). Changes apply from a new session.')), cfgBlock, agentBlock ? det('agents', TF('Agent management ({0}) - model, enable, prompt', agents.length), noh(agentBlock)) : null, adv('bk', T('Backups'), bk), adv('audit', T('Audit log'), audit), adv('exp', 'Export', exp)].filter(Boolean);
  };


  // ---- entry: the shell (shell.js) owns navigation, period, project, search; this module renders the AI-team views into one root ----
  const subscribers = new Set();
  const notify = () => subscribers.forEach((fn) => { try { fn(); } catch { /* a bad subscriber must not break the view */ } });
  function ensureRoot() {
    if (st.root) return;
    st.head = h('div', { id: 'ag-head' }); st.titleEl = h('div', { class: 'mc-page-h' }); st.body = h('div', { class: 'ag-body', id: 'ag-body' }); st.toastEl = h('div', { class: 'ag-toastwrap' });
    st.announcer = h('div', { class: 'mc-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', id: 'ag-announcer' });
    st.root = h('div', { class: 'ag-root' }, st.titleEl, st.head, st.toastEl, st.body, st.announcer);
    paint();
  }
  function show(sub) {
    ensureRoot();
    if (ALL_SUBS.includes(sub) && sub !== st.sub) { st.sub = sub; lsSet('sub', sub); st.orgSel = null; st.gQ = ''; st.toast = null; st.editItem = null; if (sub !== 'live' && sub !== 'org') { destroyGraph('live'); destroyGraph('org'); } }
    if (st.pendSel && (sub === 'live' || sub === 'org')) { st.orgSel = st.pendSel; st.pendSel = null; st.drTab = 'ov'; }
    paint(); ensureTimer(); load(false);
    return [st.root];
  }
  const projectsOf = () => [...new Set([...((st.data && st.data.sessions) || []), ...((st.data && st.data.tasks) || [])].map((x) => x.project).filter(Boolean))].sort();
  // notifications = the same attention items the overview shows (pending approvals, failed tasks, an unhealthy activity log)
  function notices() {
    const d = st.data; if (!d) return [];
    const out = [];
    for (const r of ((d.approvals && d.approvals.requests) || []).filter((x) => x.status === 'PENDING')) out.push({ icon: 'okc', text: T('Approve? ') + (r.title || r.id), sub: 'schvalenia' });
    for (const t of ((d.attention && d.attention.failed) || []).slice(0, 5)) out.push({ icon: 'xc', text: T('Task failed: ') + (t.description || T('(no description)')), sub: 'ulohy' });
    if (d.telemetry && d.telemetry.status && d.telemetry.status !== 'OK') out.push({ icon: 'warn', text: T('The activity log is not healthy'), sub: 'prehlad' });
    return out;
  }
  window.AIH_AGENTI = {
    expert: () => st.expert,
    setExpert(v, silent) { st.expert = !!v; lsSet('expert', st.expert ? '1' : '0'); st.orgSel = null; if (!silent) { paint(); notify(); } },
    days: () => st.days,
    setDays(p) { if (!PERIODS.includes(p) || st.days === p) return; st.days = p; lsSet('days', String(p)); st.data = null; st.lastKey = ''; load(true); },
    projects: projectsOf,
    project: () => st.fTask.project || st.fSess.project || '',
    setProject(v) { st.fSess.project = v; st.fTask.project = v; st.colMore = {}; st.listMore = 0; if (st.root) paint(); notify(); },
    relayout: () => { if (!st.root || !st.root.isConnected) return; const G = st.sub === 'live' || st.sub === 'org' ? st.G[st.sub] : null; if (G && engineOk()) G.g.highlight(effQuery().trim()); else if (st.sub === 'live') layoutGraph(); },
    prefetch() { if (!st.data && !st.root) load(false); }, // m7: shell asks for data so global badges work on non-AI screens
    pending: pendingN, notices, subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); },
  };
  if (window.AIH_VIEWS) for (const id of ALL_SUBS) window.AIH_VIEWS[id] = { show: () => show(id) };
  // test hook (tests/i18n-sk.test.mjs runs this file in a stub DOM); never set in the real page
  if (window.AIH_TEST) window.__aihTest = { VIEWS, gModel, instGroup, instOf, TP, TF, relT, fmtTok, fmtUsd, pct, fmtDay, fmtN, st, closeDetail, updateGraph, resolveSel, attentionOf, modelCmp, pillsPerRun, specFor, runChip, openNode, paintTitle, openRail, railOverlay, listFilter, paint, gTree };
})();
