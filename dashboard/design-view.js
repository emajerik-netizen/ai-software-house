// Control Center "Design Studio" workspace (Extension 5 / E3, Mission Control style): design projects, the design team, gates, the Design Quality Score (measured vs AI),
// findings, the Design Definition of Done and the existing app previews as one sub-view. Read-only: data from GET /api/agents/design and /design-product.
// Sub-views (route #tvorba/dizajn/<view>[/<productId>], mc/nav-model.js; the app is a section of its own: app tabs + the id in the URL): overview (id "prehlad") · nahlady (the existing preview-view, unchanged) · nalezy · kvalita · porovnanie (compare-view.js, phase V).
// Simple mode = Overview + Previews + Nalezy; Kvalita and Porovnanie only under "the Advanced toggle". Safety: every text from the data is placed with text nodes through h().
// Honesty: "Measured" (deterministic checks) and "AI assessment - subjective" are never merged into one unlabeled number; missing data is a dash, never 0; the comparison
// with the real app is compare-view.js (real captures only; demo pictures are labelled as demo data).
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
  const NA = '—'; // never 0 for "no data"
  const host = () => window.AIH_HOST || { tokenMeta: 'aih-token', tokenHeader: 'X-AIH-Token' };
  const token = () => (document.querySelector('meta[name="' + host().tokenMeta + '"]') || {}).content || '';
  const h = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'disabled' || k === 'type' || k === 'title' || k === 'value') n[k] = v; else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const ico = (n, c) => (window.AIH_ICON ? window.AIH_ICON(n, c) : document.createTextNode(''));
  const expert = () => !!(window.AIH_AGENTI && window.AIH_AGENTI.expert());
  const nf = (v, d) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: d == null ? 0 : d }).format(v);
  const score = (v) => (typeof v === 'number' && isFinite(v) ? nf(v, 1) : NA);
  const fmtTok = (v) => { if (typeof v !== 'number' || !isFinite(v)) return NA; if (v >= 1e6) return nf(v / 1e6, 1) + (SKL ? ' mil.' : ' M'); if (v >= 1e3) return nf(v / 1e3, v >= 1e5 ? 0 : 1) + (SKL ? ' tis.' : ' k'); return String(v); };
  const fmtDur = (ms) => { if (typeof ms !== 'number' || !isFinite(ms)) return NA; const s = Math.round(ms / 1000); return s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s' : s + ' s'; };
  const fmtWhen = (iso) => { const t = Date.parse(iso); if (isNaN(t)) return NA; return new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

  // ---- words (literal T() calls so the Slovak completeness test sees them)
  const GATE = { 'design-direction': T('Design direction'), accessibility: T('Accessibility'), 'design-quality': T('Design quality') };
  const ST = { PASS: [T('Passed'), 'ok', 'okc'], STALE: [T('Out of date'), 'wa', 'warn'], FAIL: [T('Failed'), 'er', 'xc'], BLOCKED: [T('Blocked'), 'er', 'xc'], MISSING: [T('No result yet'), 'ln', 'circ'], UNVERIFIED: [T('Not verified'), 'wa', 'warn'], NA: [T('Not needed'), 'ln', 'circ'] };
  const stOf = (s) => ST[s] || [String(s || NA), 'ln', 'circ'];
  const PHASES = [['not-started', T('Not started')], ['discovery', T('Discovery')], ['direction', T('Direction')], ['screens', T('Screens')], ['system', T('Design system')], ['handoff', T('Handoff')], ['review', T('Review')], ['done', T('Done')]];
  const CAT = { usability: T('Usability'), visual: T('Visual'), consistency: T('Consistency'), a11y: T('Accessibility'), platform: T('Platform'), responsive: T('Responsive'), interaction: T('Interaction') };
  const SEV = { critical: [T('Critical'), 'er', 'xc'], major: [T('Major'), 'wa', 'warn'], minor: [T('Minor'), 'ln', 'info'] };
  const FST = { open: [T('Open'), 'wa', 'circ'], unverified: [T('Not verified'), 'wa', 'info'], resolved: [T('Resolved'), 'ok', 'okc'] };
  const STAGE = { direction: T('Design direction'), final: T('Final design approval'), baseline: T('Baseline of the real app'), preview: T('Preview') };
  const TARGET = { windows: 'Windows', android: 'Android', ios: 'iOS', macos: 'macOS', web: 'Web', backend: T('Backend'), m365: 'SharePoint / M365', 'cross-platform': T('Cross-platform'), database: T('Database'), ai: 'AI' };
  const platformOf = (c) => ((c.targets || []).map((t) => TARGET[t] || t).join(', ')) || NA;
  const DOD = { direction: T('Approved design direction'), inventory: T('Screen inventory'), designs: T('Wireframes and designs for every screen'), system: T('Design system and tokens'), assets: T('Assets and licences'), scenarios: T('Scenario for every mandatory function'),
    implemented: T('Implemented screens with all states'), sizes: T('Verified screen sizes'), a11y: T('Accessibility check'), screenshots: T('Real screenshots'), review: T('Independent visual review'), critical: T('Critical defects fixed'), limits: T('Known limits documented'),
    handoff: T('Handoff for developers'), statement: T('Final statement of the design director') };
  const DST = { PASS: [T('Passed'), 'ok', 'okc'], FAIL: [T('Failed'), 'er', 'xc'], BLOCKED: [T('Blocked'), 'er', 'xc'], 'N/A': [T('Not applicable'), 'ln', 'circ'] };
  const REASON = { 'no-screens-file': T('There is no screen inventory file yet (design/SCREENS.md).'), 'no-screens': T('No screens are listed yet.'), 'inventory-problems': T('The screen inventory has problems.'), 'no-wireframes-or-mockups': T('There are no wireframes or mockups yet.'),
    'screens-without-design': T('Some screens have no design yet'), 'no-tokens': T('The design system has no tokens yet.'), 'licences-not-machine-verifiable': T('Licences cannot be checked by a tool: you or the design director confirm them.'), 'no-brand-assets': T('The product has no brand assets.'),
    'mandatory-without-scenario': T('Some mandatory functions have no scenario'), 'no-implemented-screens': T('No screen is marked as implemented yet.'), 'states-missing': T('Some states are missing (loading, empty, error)'), 'responsive-check-failed': T('A screen size check failed.'),
    'not-run': T('The check has not run yet.'), 'no-real-screenshots': T('There is no real screenshot of the running app yet.'), 'owner-review': T('You reviewed it yourself.'), 'final-approval-for-older-rev': T('Your final approval is for an older version.'),
    'review-needs-vision-or-owner': T('The review needs a reviewer who can see images, or your own review.'), 'no-attested-review': T('No confirmed independent review yet.'), 'open-critical-findings': T('Critical defects are still open'),
    'unverified-critical-findings': T('Critical defects are reported but not yet confirmed'), 'no-known-limits-section': T('The design document has no "Known limits" section.'), 'no-design-md': T('There is no design document yet (design/DESIGN.md).'),
    'screens-without-handoff': T('Some screens have no handoff yet'), 'no-handoff': T('No handoff has been written yet.'), 'no-director-statement': T('The design director has not given the final statement yet.'), 'not-ui': T('The product has no user interface.') };
  const LISTED = new Set(['screens-without-design', 'mandatory-without-scenario', 'states-missing', 'open-critical-findings', 'unverified-critical-findings', 'screens-without-handoff']); // the detail is a list of ids, not a sentence
  const PHASE_V = new Set(['not-run', 'no-real-screenshots']);
  const CHECK = { 'contrast-pairs': T('Colour contrast of the declared pairs'), 'img-alt': T('Images have a text alternative'), 'input-labels': T('Form fields have labels'), 'focus-visible': T('Focus is visible after Tab'), 'keyboard-reach': T('The keyboard reaches every control'),
    'touch-targets': T('Touch targets are at least 24 × 24 px'), 'reduced-motion': T('No animation with reduced motion'), 'hardcoded-literals': T('No colour literals outside the token files'), 'unknown-tokens': T('Only tokens that exist are used'), 'inventory-complete': T('Screen inventory is complete') };
  // M8: a measured bar is never painted green while the gate that covers the same area is red: it turns neutral and the gate's reason is shown under the name
  const CAT_GATE = { a11y: 'accessibility' };
  const CAT_CHECK = { responsive: T('Layout at 390 / 820 / 1280 px without horizontal scrolling'), visual: T('Pixel comparison with the approved baseline'), interaction: T('Scripted walk without console errors') };
  const CST = { pass: [T('Passed'), 'ok', 'okc'], fail: [T('Failed'), 'er', 'xc'], na: [T('Not applicable'), 'ln', 'circ'], notrun: [T('Not run'), 'ln', 'circ'] };
  const AGENT = { 'ui-designer': T('UI designer'), 'design-director': T('Design director'), pristupnost: T('Accessibility reviewer'), 'qa-tester': T('QA tester') };
  const EVT = { designs: T('Designs started'), concepts: T('Concepts'), systemUpdates: T('Design system updates'), handoffs: T('Handoffs'), reviews: T('Design reviews'), a11yRuns: T('Accessibility runs'), findingsCreated: T('Findings created'), findingsResolved: T('Findings resolved') };
  const QUALITY = { MEASURED: T('MEASURED'), DERIVED: T('DERIVED') };
  const SAFE_V = [['prehlad', T('Overview'), true], ['nahlady', T('Previews'), true], ['nalezy', T('Findings'), true], ['kvalita', T('Design quality'), false], ['porovnanie', T('Comparison'), false]];
  const chip = (text, cls, icon) => h('span', { class: 'mc-chip ' + (cls || '') }, icon ? ico(icon) : null, text);
  const stChip = (status) => { const [t, c, i] = stOf(status); return chip(t, c, i); };

  // ---- state
  const APP_KEY = 'aih.design.app'; // per browser TAB (sessionStorage, never the shared browser storage): two windows keep two different apps
  const PID_OK = /^[a-z0-9][a-z0-9-]{0,40}$/;
  const savedApp = () => { try { const v = sessionStorage.getItem(APP_KEY); return v && PID_OK.test(v) ? v : null; } catch { return null; } };
  const S = { list: null, err: '', sel: savedApp(), detail: null, detailErr: '', detailDays: 0, view: 'prehlad', busy: false, last: 0, timer: null, subscribed: false, wantPreviews: false, fStatus: 'all', fSev: 'all' };
  const root = h('div', { class: 'ds-root' });
  const headBox = h('div'), tabsBox = h('div'), content = h('div', { class: 'ds-content' });
  const live = h('div', { class: 'mc-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  root.append(headBox, tabsBox, content, live); // E5 r4 N10: the tab strip sits below the page header, as in Organizácia / Live
  const orig = window.AIH_VIEWS && window.AIH_VIEWS.nahlad; // the Control Center's own preview tab (agenti.js + preview-view.js): shown as the "Previews" sub-view
  const products = () => (S.list && S.list.products) || [];
  const card = () => products().find((x) => x.id === S.sel) || null;
  const det = () => (S.detail && S.detail.id === S.sel ? S.detail : null);
  const views = () => { const it = window.AIH_NAV && window.AIH_NAV.table(T).byRoute['tvorba/dizajn']; const v = it && it.views; return v && v.length ? v.map((x) => [x.id, x.label, !!x.simple]) : SAFE_V; };
  const visibleViews = () => views().filter((v) => expert() || v[2]);

  async function api(path) {
    const r = await fetch('/api/agents/' + path + (path.includes('?') ? '&' : '?') + 'lang=' + (window.AIH_LANG === 'sk' ? 'sk' : 'en'), { headers: { [host().tokenHeader || 'X-AIH-Token']: token() }, cache: 'no-store' });
    let j = {}; try { j = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  const errText = (e) => (e && e.status ? T('The Control Center answered with an error') + ' (HTTP ' + e.status + ')' : T('Could not reach the Control Center'));
  const days = () => (window.AIH_AGENTI && window.AIH_AGENTI.days ? window.AIH_AGENTI.days() : 30);

  // ---------------------------------------------------------------- small blocks
  const sec = (id, title, right, ...body) => h('section', { class: 'mc-panel ds-sec', 'aria-labelledby': id }, h('div', { class: 'ds-ph' }, h('h2', { id }, title), right || null), ...body);
  const empty = (text) => h('p', { class: 'mc-why ds-pad', role: 'status' }, text);
  const sevCounts = (f) => [['critical', f.openCritical], ['major', f.openMajor], ['minor', f.openMinor]].filter((x) => x[1] > 0).map(([k, n]) => { const [t, c, i] = SEV[k]; return chip(n + ' × ' + t, c, i); });
  // one plain sentence (E5 m10); the measured / AI split is in the tooltip and in the Design quality tab
  function dqsLine(c) {
    const d = c.dqs; if (!d) return NA;
    const b = d.blended;
    return b.complete ? TF('Design quality: {0} of 100', score(b.value)) : T('Design quality cannot be confirmed yet - some checks are still missing.');
  }
  // the list card: three honest counts, no overall number (measured, AI estimate and not-run categories are never merged)
  const splitLine = (c) => { const sp = c.dqs && c.dqs.split; return sp ? [TP('1 AI estimate (1-5)', '{0} AI estimates (1-5)', sp.ai), TP('1 measured', '{0} measured', sp.measured), TP('1 not run', '{0} not run', sp.notRun)].join(' · ') : NA; };
  const reasonOf = (line, d) => {
    const gateOf = { direction: 'design-direction', a11y: 'accessibility' }[line.id];
    const g = gateOf && d && (d.gates || []).find((x) => x.gate === gateOf);
    let t = g && g.text ? g.text + (g.hint ? ' (' + g.hint + ')' : '') : null;
    if (!t && line.reason) {
      t = Object.hasOwn(REASON, line.reason) ? REASON[line.reason] : line.reason.startsWith('director-recommends-') ? T('The design director does not recommend this design.') : line.reason;
      if (LISTED.has(line.reason) && line.detail) t += ': ' + line.detail;
      if (PHASE_V.has(line.reason)) t += ' (' + T('Run: house.mjs design check a11y | responsive | interaction --url http://127.0.0.1:<port>') + ')';
    }
    return t;
  };

  // ---------------------------------------------------------------- header + tabs
  function renderHead() {
    const c = card(); const list = products();
    const focusApp = document.activeElement && headBox.contains(document.activeElement) ? document.activeElement.getAttribute('data-app') : null;
    const waiting = (p) => (Array.isArray(p.pending) ? p.pending.length : 0);
    // every app is a visible section of its own (tabs); with very many apps a select keeps the header usable
    const picker = list.length > 8 ? h('label', { class: 'mc-field ds-picker' }, h('span', { class: 'mc-sr' }, T('Design project')), ico('folder'),
      h('select', { 'aria-label': T('Design project'), onchange: (e) => select(e.target.value) }, list.map((p) => { const o = h('option', { value: p.id }, p.name); if (p.id === S.sel) o.selected = true; return o; })))
      : list.length ? h('div', { class: 'ds-apps', role: 'group', 'aria-label': T('Applications') }, list.map((p) => { const n = waiting(p);
        return h('button', { type: 'button', class: 'ds-app', 'data-app': p.id, 'aria-pressed': String(p.id === S.sel), onclick: () => { if (p.id !== S.sel) select(p.id); } }, p.id === S.sel ? ico('check', 'sm') : ico('folder', 'sm'), h('span', { class: 'ds-app-n' }, p.name),
          n ? [h('span', { class: 'ds-badge', 'aria-hidden': 'true' }, String(n)), h('span', { class: 'mc-sr' }, ' (' + TF('{0} waiting for your decision', n) + ')')] : null); })) : null;
    const phase = c ? (PHASES.find((p) => p[0] === c.designPhase) || [0, NA])[1] : null;
    headBox.replaceChildren(h('div', { class: 'mc-page-h' }, h('div', null, h('h1', null, T('Design Studio')),
      h('p', { class: 'mc-sub' }, c ? c.name + ' · ' + T('Phase') + ': ' + phase : T('Design projects, findings and quality of the design')))), ...[picker && list.length <= 8 ? picker : null, picker && list.length > 8 ? h('div', { class: 'mc-page-h' }, h('div'), picker) : null].filter(Boolean)); // replaceChildren would print null as text
    if (focusApp) { const n = headBox.querySelector('[data-app="' + CSS.escape(focusApp) + '"]'); if (n) n.focus({ preventScroll: true }); }
  }
  function renderTabs() {
    const focus = document.activeElement && tabsBox.contains(document.activeElement) ? document.activeElement.getAttribute('data-v') : null;
    const c = card(); const openN = det() ? det().findings.open : c && c.findings ? c.findings.open : 0;
    tabsBox.replaceChildren(h('div', { class: 'ds-tabs', role: 'group', 'aria-label': T('Design Studio views') }, visibleViews().map(([id, label]) =>
      h('button', { type: 'button', class: 'ds-tab', 'data-v': id, 'aria-pressed': String(S.view === id), onclick: () => setView(id, true) }, S.view === id ? ico('check', 'sm') : null, label,
        id === 'nalezy' && openN ? [h('span', { class: 'ds-badge', 'aria-hidden': 'true' }, String(openN)), h('span', { class: 'mc-sr' }, ' (' + TP('1 open', '{0} open', openN) + ')')] : null))));
    if (focus) { const n = tabsBox.querySelector('[data-v="' + focus + '"]'); if (n) n.focus({ preventScroll: true }); }
  }
  // The URL carries view AND app (#tvorba/dizajn/<view>/<productId>): a reload or a link opens the same app, another window keeps its own.
  function syncUrl() {
    if (!S.sel || !/^#tvorba\/dizajn(\/|$)/.test(location.hash || '')) return;
    try { sessionStorage.setItem(APP_KEY, S.sel); } catch { /* private mode: the URL still carries the app */ }
    const to = '#tvorba/dizajn/' + S.view + '/' + S.sel;
    if (location.hash !== to) { try { history.replaceState(null, '', location.pathname + location.search + to); } catch { /* ignore */ } }
  }
  const pinPreview = () => { if (S.sel && window.AIH_PREVIEW && typeof window.AIH_PREVIEW.setProduct === 'function') window.AIH_PREVIEW.setProduct(S.sel, (card() || {}).name); };
  function setView(v, user) {
    if (!visibleViews().some((x) => x[0] === v)) v = 'prehlad';
    S.view = v; pinPreview();
    if (user) { syncUrl(); live.textContent = T('Showing') + ': ' + (views().find((x) => x[0] === v) || [0, v])[1]; }
    renderTabs(); renderContent();
  }
  const openPreview = (pid) => { if (window.AIH_PREVIEW && S.sel) window.AIH_PREVIEW.open(S.sel, pid); setView('nahlady', true); };
  const setTitle = (x) => (x.set ? x.setLabel || (x.session8 && x.set === 's-' + x.session8 ? T('Session') + ' ' + x.session8 : x.set) : T('Older designs'));

  // ---------------------------------------------------------------- Overview
  // M10: a card carries at most ONE colour chip (the open findings); gates, approvals and the phase are plain icon + text rows, the gates as one summary
  function projectCard(c) {
    const gates = (c.gates || []).filter((g) => g.state !== 'na'); const cnt = (st) => gates.filter((g) => g.status === st).length;
    const nF = cnt('FAIL'), nB = cnt('BLOCKED');
    const row = (cls, icon, text) => h('span', { class: 'ds-mg ' + cls }, ico(icon), h('span', null, text));
    const gateRows = [nF ? row('er', 'xc', TP('1 design gate failed', '{0} design gates failed', nF)) : null, nB ? row('er', 'xc', TP('1 design gate blocked', '{0} design gates blocked', nB)) : null,
      gates.length && !nF && !nB ? (gates.every((g) => g.status === 'PASS') ? row('ok', 'okc', T('All design gates passed')) : row('wa', 'warn', T('Some design gates are not confirmed'))) : null].filter(Boolean);
    return h('button', { type: 'button', class: 'ds-card', 'aria-pressed': String(c.id === S.sel), 'data-pid': c.id, onclick: () => select(c.id) },
      h('span', { class: 'ds-card-h' }, h('span', { class: 'ds-ico' }, ico('layers')), h('span', { class: 'ds-card-t' }, h('b', null, c.name), h('small', null, platformOf(c) + ' · ' + (c.version || NA) + ' · ' + (PHASES.find((p) => p[0] === c.designPhase) || [0, NA])[1]))),
      c.error ? chip(T('Could not be read'), 'er', 'warn') : [
        h('span', { class: 'ds-q' }, splitLine(c)),
        gateRows.length ? h('span', { class: 'ds-mini' }, gateRows) : null,
        h('span', { class: 'ds-chips' }, c.findings && c.findings.open ? chip(TP('1 open finding', '{0} open findings', c.findings.open), 'wa', 'warn') : row('ln', 'okc', T('No open finding')),
          c.pending && c.pending.length ? row('ln', 'clock', TP('1 approval waiting', '{0} approvals waiting', c.pending.length)) : null)]);
  }
  function steps(d) {
    const idx = PHASES.findIndex((p) => p[0] === d.designPhase);
    return h('ol', { class: 'ds-steps', 'aria-label': T('Design phase') }, PHASES.map((p, i) => i === 0 ? null : h('li', { class: i < idx ? 'done' : i === idx ? 'cur' : null, 'aria-current': i === idx ? 'step' : null }, h('span', { class: 'ds-dot' }, i < idx ? ico('okc') : null), h('span', null, p[1]))));
  }
  function gatesBlock(d) {
    return sec('ds-gt-h', T('Design gates'), null, h('ul', { class: 'ds-list' }, (d.gates || []).map((g) => {
      const reason = g.status === 'PASS' ? null : (g.text || (g.reason ? String(g.reason) : null));
      return h('li', null, stChip(g.status), h('span', { class: 'ds-txt' }, h('b', null, GATE[g.gate] || g.gate), reason ? [': ', reason] : g.status === 'PASS' ? [': ', T('everything required is confirmed')] : null, g.hint ? h('span', { class: 'mc-why' }, ' (' + g.hint + ')') : null));
    })), h('p', { class: 'mc-why ds-pad' }, T('These gates decide only "ready for handover", never "code verified".')));
  }
  function kpi(label, value, unit, cov, note, cls) {
    return h('div', { class: 'ds-kpi' }, h('small', null, label, cls ? [' ', chip(cls, 'ln')] : null), h('div', { class: 'ds-kv' }, value == null ? NA : [h('span', null, value), h('small', null, ' / ' + unit)]),
      h('p', { class: 'mc-why' }, value == null ? T('not measured yet') : TF('Covers {0} % of the weights', cov)), h('p', { class: 'mc-why' }, note));
  }
  const aiAvg = (q) => { const r = (q.categories || []).map((c) => c.assessed && c.assessed.rating).filter((x) => Number.isFinite(x)); return r.length ? nf(r.reduce((a, b) => a + b, 0) / r.length, 1) : null; };
  // Quality tab (advanced): the derived overall of design-score.mjs; the AI part is shown on its own 1-5 scale. The Overview never shows an overall number.
  function dqsBlock(d) {
    const q = d.dqsFull || d.dqs; const b = q.blended;
    const overall = b.complete
      ? h('p', { class: 'ds-overall' }, chip(q.meetsThreshold ? T('Meets the threshold') : T('Below the threshold'), q.meetsThreshold ? 'ok' : 'wa', q.meetsThreshold ? 'okc' : 'warn'), ' ', TF('Overall {0} / 100 (threshold {1})', score(b.value), q.threshold))
      : h('p', { class: 'ds-overall' }, chip(T('Incomplete'), 'wa', 'warn'), ' ', TF('Not enough categories are rated yet (coverage {0} %, at least {1} % needed).', b.coverage, b.minCoverage || 60));
    return sec('ds-dq-h', T('Design quality score'), chip(T('DERIVED'), 'ln'), h('div', { class: 'ds-kpis' },
      kpi(T('Measured'), q.measured.value == null ? null : score(q.measured.value), 100, q.measured.coverage, T('Automatic checks. They are facts.'), null),
      kpi(T('AI assessment – subjective'), aiAvg(q), 5, q.assessed.coverage, T('The opinion of a reviewing agent. It is not a measurement.'), T('subjective'))), overall, h('p', { class: 'mc-why ds-pad' }, dqsLine(d)));
  }
  // Overview card (concept 07): three groups. Measured = checks that ran (passed / total); AI estimate = rating 1-5 with the word ODHAD; not run = hatched bar, never a number.
  function dqsRow(name, hint, kind, value, frac, note) {
    const bar = h('span', { class: 'mc-bar' + (kind === 'na' ? ' na' : ''), 'aria-hidden': 'true' }, kind === 'na' ? null : h('i', { class: kind })); if (kind !== 'na') bar.firstChild.style.width = Math.max(0, Math.min(100, frac * 100)) + '%';
    return h('div', { class: 'mc-dq ds-dqr' }, h('span', { class: 'ds-dqn' }, h('b', null, name), hint ? h('small', null, hint) : null), bar, h('b', { class: 'mono' }, value), note ? h('small', { class: 'ds-dqnote' }, note) : null);
  }
  function dqsCard(d) {
    const q = d.dqsFull || d.dqs; const cats = q.categories || []; const sp = (d.dqs && d.dqs.split) || null;
    const m = cats.filter((c) => c.measured && c.measured.value != null); const a = cats.filter((c) => c.assessed && Number.isFinite(c.assessed.rating)); const nr = cats.filter((c) => !(c.measured && c.measured.value != null) && !(c.assessed && Number.isFinite(c.assessed.rating)));
    const summary = h('p', { class: 'ds-dqi' }, h('b', null, nr.length || !(q.blended && q.blended.complete) ? T('Overall DQS: incomplete') : T('Overall DQS: not combined')), ' · ', TF('{0} of {1} categories have an AI estimate (1-5), {2} are measured, {3} not run · no overall score is shown', a.length, cats.length || (sp ? sp.total : 0), m.length, nr.length));
    const grp = (title, tagEl, note, rows) => [h('div', { class: 'mc-dg' }, h('span', null, title), tagEl, note ? h('small', { class: 'ds-dgn' }, note) : null), rows.length ? rows : h('p', { class: 'mc-why ds-none' }, NA)];
    return sec('ds-dqc-h', T('Design Quality Score · DQS'), d.demo ? h('span', { class: 'mc-tag' }, T('DEMO DATA')) : null, summary,
      h('div', { class: 'ds-dqg' },
        grp(T('Measured'), null, q.measured && q.measured.coverage ? TF('Covers {0} % of the weights', q.measured.coverage) : T('not measured yet'),
          m.map((c) => { const gt = (d.gates || []).find((g) => g.gate === CAT_GATE[c.id]); const hard = gt && (gt.status === 'FAIL' || gt.status === 'BLOCKED'); return dqsRow(CAT[c.id] || c.id, null, hard ? 'n' : 'g', (hard ? TF('{0} of {1} static · browser checks not run', c.measured.passed, c.measured.passed + c.measured.failed) : TF('{0} of {1} checks', c.measured.passed, c.measured.passed + c.measured.failed)), c.measured.passed + c.measured.failed ? c.measured.passed / (c.measured.passed + c.measured.failed) : 0, hard ? (gt.text || (gt.reason ? String(gt.reason) : T('Blocked'))) : null); })),
        grp(T('AI assessment – subjective'), h('span', { class: 'mc-tag nv' }, T('ESTIMATE')), T('scale 1-5, an opinion, not a measurement'),
          a.map((c) => dqsRow(CAT[c.id] || c.id, null, 'v', c.assessed.rating + ' / 5', c.assessed.rating / 5))),
        grp(T('Not run'), null, T('no data - never shown as a number'),
          nr.map((c) => dqsRow(CAT[c.id] || c.id, CAT_CHECK[c.id] || null, 'na', T('NOT RUN'), 0)))));
  }
  function findingsBlock(d) {
    const f = d.findings || {}; const parts = sevCounts(f);
    return sec('ds-fn-h', T('Open findings'), h('button', { type: 'button', class: 'mc-btn sm', onclick: () => setView('nalezy', true) }, ico('list'), T('Show the findings')),
      h('div', { class: 'ds-pad ds-chips' }, f.open ? [parts, f.openUnverified ? chip(TP('1 not verified', '{0} not verified', f.openUnverified), 'wa', 'info') : null] : chip(T('No open finding'), 'ok', 'okc'), f.resolved ? chip(TP('1 resolved', '{0} resolved', f.resolved), 'ln', 'okc') : null));
  }
  // the owner's decision: the ONE primary action of the page (only while an approval waits); everything else is secondary
  function approvalsBlock(d) {
    const pend = d.pending || [];
    return sec('ds-ap-h', T('Design approvals'), null,
      pend.length ? h('ul', { class: 'ds-list' }, pend.map((a) => h('li', null, chip(STAGE[a.stage] || a.stage, 'wa', 'okc'), h('span', { class: 'ds-txt' }, a.title || a.id), a.previewId ? h('button', { type: 'button', class: 'mc-btn sm', onclick: () => openPreview(a.previewId) }, ico('img'), T('Open the preview') + ' ' + a.previewId) : null))) : empty(T('No design approval is waiting.')),
      pend.length && window.AIH_NAVIGATE ? h('div', { class: 'ds-pad ds-decide' }, h('button', { type: 'button', class: 'mc-btn pri', onclick: () => window.AIH_NAVIGATE('schvalenia') }, ico('shield'), T('Open approvals'))) : null,
      h('p', { class: 'mc-why ds-pad' }, T('The owner decides in the Approvals tab. This page writes nothing.')));
  }
  function teamBlock(d) {
    const team = d.team || [];
    return sec('ds-tm-h', T('Design team'), null, team.length ? h('ul', { class: 'ds-list' }, team.map((m) => h('li', null, h('span', { class: 'ds-txt' }, h('b', null, AGENT[m.agent] || m.agent), ' ', h('span', { class: 'mono ds-id' }, m.agent)),
      m.planned ? chip(T('in the plan'), 'ln') : null, m.attested ? chip(T('confirmed review'), 'ok', 'okc') : null))) : empty(T('No design agent is assigned yet.')));
  }
  const provChip = () => h('span', { class: 'mc-tag nv' }, ico('file'), T('DESIGN (mockup)')); // NAVRH: purple dashed, never confusable with a real screenshot
  function artifactsBlock(d) {
    const pv = d.previews || { concepts: [], mockups: [] }; const rows = [...pv.concepts.map((x) => ['concept', x]), ...pv.mockups.map((x) => ['mockup', x])];
    const sk = (x) => x.set || '';
    const groups = []; for (const r of rows.slice().sort((a, b) => ((b[1].ts || '') < (a[1].ts || '') ? -1 : (b[1].ts || '') > (a[1].ts || '') ? 1 : 0))) { let g = groups.find((y) => y.key === sk(r[1])); if (!g) { g = { key: sk(r[1]), title: setTitle(r[1]), rows: [] }; groups.push(g); } g.rows.push(r); }
    const li = ([k, x]) => h('li', null, provChip(), h('span', { class: 'ds-txt' }, h('b', null, x.title || NA), ' ', h('span', { class: 'mc-why' }, [k === 'concept' ? T('Concept') : T('Mockup'), x.direction, x.screen].filter(Boolean).join(' · '))),
        x.status ? chip(({ draft: T('Draft'), 'in-review': T('Waiting for your decision'), approved: T('Approved'), 'changes-requested': T('Changes requested'), rejected: T('Rejected') })[x.status] || x.status, x.status === 'approved' ? 'ok' : 'ln') : null,
        x.id && k === 'mockup' ? h('button', { type: 'button', class: 'mc-btn sm', onclick: () => openPreview(x.id) }, ico('img'), T('Open the preview')) : null);
    const list = groups.length > 1 ? groups.map((g) => h('div', { class: 'ds-setg' }, h('h3', { class: 'ds-h3 ds-seth' }, g.title, ' ', h('span', { class: 'mc-why' }, TP('1 preview', '{0} previews', g.rows.length))), h('ul', { class: 'ds-list' }, g.rows.map(li)))) : h('ul', { class: 'ds-list' }, rows.map(li));
    return sec('ds-ar-h', T('Concepts and designs'), h('span', { class: 'mc-why' }, TP('1 item', '{0} items', pv.total || 0)),
      rows.length ? list : empty(T('No concept or design has been added yet.')),
      h('p', { class: 'mc-why ds-pad' }, T('Every image here is a design (mockup), not a screenshot of the real app.')));
  }
  const evQuality = (ev) => { const qs = [...new Set(Object.values(ev.quality || {}).map((x) => QUALITY[x] || NA))]; return qs.length === 1 ? qs[0] : qs.join(' / '); };
  function utilisationBlock(d) {
    if (!expert()) return null; const u = d.utilisation; if (!u) return null;
    const rows = (u.agents || []).map((a) => h('tr', null, h('th', { scope: 'row' }, AGENT[a.agent] || a.agent), h('td', { class: 'mono' }, a.runs == null ? NA : String(a.runs)), h('td', { class: 'mono' }, fmtTok(a.tokens)), h('td', { class: 'mono' }, fmtDur(a.avgMs)), h('td', null, a.lastRun ? fmtWhen(a.lastRun) : NA)));
    const ev = u.events;
    return sec('ds-ut-h', T('Design agents at work'), chip(TF('Last {0} days.', u.days) + ' ' + T('MEASURED'), 'ln'),
      h('div', { class: 'mc-tblwrap' }, h('table', { class: 'mc-tbl' }, h('caption', { class: 'mc-sr' }, T('Design agents at work')),
        h('thead', null, h('tr', null, [T('Agent'), T('Runs'), T('Tokens'), T('Average time per run'), T('Last run')].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows))),
      h('p', { class: 'mc-why ds-pad' }, T('All projects together. A dash means the activity log has no data.')),
      ev ? h('div', { class: 'ds-pad' }, h('div', { class: 'ds-ph' }, h('h3', { class: 'ds-h3' }, T('Design events of this project')), chip(evQuality(ev), 'ln')), h('ul', { class: 'ds-evs' }, Object.entries(EVT).map(([k, label]) => h('li', null, h('span', null, label), h('b', { class: 'mono' }, String(ev.counts[k] == null ? NA : ev.counts[k])))))) : h('p', { class: 'mc-why ds-pad' }, T('No design event was recorded for this project yet.')));
  }
  function renderOverview() {
    const list = products();
    if (S.err && !S.list) return [h('p', { class: 'ag-err', role: 'alert' }, S.err)];
    if (!list.length) return [h('div', { class: 'mc-panel ds-empty' }, h('p', { role: 'status' }, T('No design project yet. When a product with a user interface gets its design, it appears here.')))];
    const lead = h('div', { class: 'mc-sec' }, h('span', null, T('Design quality and gates')), h('i'), h('small', null, T('DESIGN and REAL SCREENSHOT are always kept apart')));
    const cards = h('ul', { class: 'ds-cards', 'aria-label': T('Design projects') }, list.map((c) => h('li', null, projectCard(c))));
    const d = det(); const c = card();
    if (!c) return [lead, cards];
    if (!d) return [lead, cards, h('section', { class: 'mc-panel' }, S.detailErr ? h('p', { class: 'ag-err ds-pad', role: 'alert' }, S.detailErr) : h('p', { class: 'mc-why ds-pad', role: 'status' }, T('Loading…')))];
    return [lead, cards, h('section', { class: 'mc-panel ds-sec', 'aria-labelledby': 'ds-ph-h' }, h('div', { class: 'ds-ph' }, h('h2', { id: 'ds-ph-h' }, d.name), h('button', { type: 'button', class: 'mc-btn sm', onclick: () => refresh(true) }, ico('refresh'), T('Refresh'))), steps(d)),
      h('div', { class: 'ds-g07' }, h('div', { class: 'ds-l' }, dqsCard(d), artifactsBlock(d), teamBlock(d), utilisationBlock(d)), h('aside', { class: 'ds-rail', 'aria-label': T('Decision, gates and findings') }, approvalsBlock(d), gatesBlock(d), findingsBlock(d)))].filter(Boolean);
  }

  // ---------------------------------------------------------------- Findings
  function evidenceCell(e) {
    if (e.previewId) return h('button', { type: 'button', class: 'mc-btn sm', onclick: () => openPreview(e.previewId) }, ico('img'), T('Preview') + ' ' + e.previewId);
    if (e.recId) return h('span', { class: 'mono ds-id' }, T('Record') + ' ' + e.recId);
    if (e.file) return h('span', { class: 'mono ds-id' }, e.file);
    return NA;
  }
  const sevChip = (k) => { const [t, c, i] = SEV[k] || [k, 'ln', 'info']; return chip(t, c, i); };
  const fstChip = (k) => { const [t, c, i] = FST[k] || [k, 'ln', 'circ']; return chip(t, c, i); };
  function seg(label, key, opts) {
    return h('div', { class: 'mc-seg', role: 'group', 'aria-label': label }, opts.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(S[key] === v), onclick: () => { S[key] = v; renderContent(); const n = content.querySelector('[data-seg="' + key + v + '"]'); if (n) n.focus({ preventScroll: true }); }, 'data-seg': key + v }, text)));
  }
  function renderFindings() {
    const d = det();
    if (!card()) return [h('div', { class: 'mc-panel ds-empty' }, h('p', { role: 'status' }, T('No design project yet. When a product with a user interface gets its design, it appears here.')))];
    if (!d) return [h('section', { class: 'mc-panel' }, S.detailErr ? h('p', { class: 'ag-err ds-pad', role: 'alert' }, S.detailErr) : h('p', { class: 'mc-why ds-pad', role: 'status' }, T('Loading…')))];
    const all = d.findingList || [];
    const rows = all.filter((f) => (S.fStatus === 'all' || f.status === S.fStatus) && (S.fSev === 'all' || f.severity === S.fSev));
    const f = d.findings || {};
    const filters = h('div', { class: 'ds-filters' }, seg(T('Status'), 'fStatus', [['all', T('All')], ['open', T('Open')], ['unverified', T('Not verified')], ['resolved', T('Resolved')]]), seg(T('Severity'), 'fSev', [['all', T('All')], ['critical', T('Critical')], ['major', T('Major')], ['minor', T('Minor')]]));
    const table = h('div', { class: 'mc-tblwrap mc-tocards' }, h('table', { class: 'mc-tbl ds-tbl' }, h('caption', { class: 'mc-sr' }, T('Design findings')),
      h('thead', null, h('tr', null, [T('Finding'), T('Severity'), T('Description'), T('Screen'), T('Category'), T('Evidence'), T('Reported by'), T('Status')].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', null, rows.map((x) => h('tr', { class: x.status === 'resolved' ? 'ds-res' : null }, h('th', { scope: 'row', class: 'mono' }, x.id), h('td', null, sevChip(x.severity)), h('td', { class: 'ds-wrap' }, x.text), h('td', null, x.screen || NA), h('td', null, CAT[x.category] || x.category || NA),
        h('td', null, evidenceCell(x.evidence || {})), h('td', null, AGENT[x.by] || x.by || NA), h('td', null, fstChip(x.status)))))));
    const cards = h('ul', { class: 'mc-cards ds-fcards', 'aria-label': T('Design findings') }, rows.map((x) => h('li', { class: 'ds-fcard' }, h('div', { class: 'ds-fc-h' }, h('b', { class: 'mono' }, x.id), sevChip(x.severity), fstChip(x.status)), h('p', null, x.text),
      h('p', { class: 'mc-why' }, [x.screen, CAT[x.category] || x.category, AGENT[x.by] || x.by].filter(Boolean).join(' · ')), h('div', null, evidenceCell(x.evidence || {})))));
    return [sec('ds-fl-h', T('Findings'), h('span', { class: 'ds-chips' }, f.open ? sevCounts(f) : chip(T('No open finding'), 'ok', 'okc')),
      h('div', { class: 'ds-pad' }, filters),
      rows.length ? [table, cards] : empty(all.length ? T('No finding matches the filter.') : T('No finding has been recorded yet.')),
      h('p', { class: 'mc-why ds-pad' }, T('A finding is closed only by newer evidence (a new preview or check), never by a status change. "Not verified" means the reporting agent was not confirmed by the hook.')))];
  }

  // ---------------------------------------------------------------- Quality
  function categoriesTable(d) {
    const q = d.dqsFull || d.dqs; if (!q.categories) return null;
    const rows = q.categories.map((c) => {
      const m = c.measured; const a = c.assessed; const total = m.passed + m.failed;
      const bar = h('span', { class: 'ds-bar', 'aria-hidden': 'true' }, h('i')); if (c.score != null) bar.firstChild.style.width = Math.max(0, Math.min(100, c.score)) + '%';
      return h('tr', null, h('th', { scope: 'row' }, CAT[c.id] || c.id), h('td', { class: 'mono' }, String(c.weight)),
        h('td', null, m.value == null ? NA : [score(m.value), h('span', { class: 'mc-why' }, ' (' + TF('{0} of {1} checks', m.passed, total) + ')')]),
        h('td', null, a.value != null ? h('span', null, TF('rating {0} of 5', a.rating)) : a.reason === 'no-vision' ? h('span', { class: 'mc-why' }, T('does not count: the reviewer cannot see images')) : NA),
        h('td', null, h('span', { class: 'ds-sc' }, bar, h('b', { class: 'mono' }, score(c.score)))));
    });
    return sec('ds-ct-h', T('Score by category'), chip(TF('Profile: {0}', q.profile) + ' · ' + TF('threshold {0}', q.threshold), 'ln'),
      h('div', { class: 'mc-tblwrap' }, h('table', { class: 'mc-tbl' }, h('caption', { class: 'mc-sr' }, T('Score by category')), h('thead', null, h('tr', null, [T('Category'), T('Weight'), T('Measured'), T('AI assessment – subjective'), T('Combined')].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows))),
      h('p', { class: 'mc-why ds-pad' }, T('The combined value of a category is the mean of its measured and AI parts, or the one that exists.')));
  }
  function checksTable(d) {
    const rows = (d.checks || []).map((c) => h('tr', null, h('th', { scope: 'row' }, c.id ? CHECK[c.id] || c.id : CAT_CHECK[c.category] || CAT[c.category] || c.category), h('td', null, CAT[c.category] || c.category), h('td', null, (() => { const [t, cl, i] = CST[c.status] || CST.notrun; return chip(t, cl, i); })()),
      h('td', { class: 'ds-wrap' }, c.detail ? h('span', { class: 'mono ds-id' }, c.detail) : c.status === 'notrun' && c.hint === 'phase-v' ? T('Run: house.mjs design check a11y | responsive | interaction --url http://127.0.0.1:<port>') : c.status === 'notrun' ? T('The check has not run yet.') : NA)));
    return sec('ds-ck-h', T('Measured checks'), chip(T('MEASURED'), 'ln'), h('div', { class: 'mc-tblwrap' }, h('table', { class: 'mc-tbl' }, h('caption', { class: 'mc-sr' }, T('Measured checks')), h('thead', null, h('tr', null, [T('Check'), T('Category'), T('Result'), T('Note')].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, rows))),
      h('p', { class: 'mc-why ds-pad' }, T('"Not run" is never a pass. Browser checks need Playwright or Chrome and run with: house.mjs design check a11y | responsive | interaction --url <loopback url>.')));
  }
  function dodBlock(d) {
    const dod = d.dod || []; const s = d.dodSummary || {};
    return sec('ds-do-h', T('Design Definition of Done'), h('span', { class: 'ds-chips' }, chip(TF('{0} passed', s.pass || 0), 'ok', 'okc'), chip(TF('{0} failed', s.fail || 0), 'er', 'xc'), chip(TF('{0} blocked', s.blocked || 0), 'er', 'xc'), chip(TF('{0} not applicable', s.na || 0), 'ln', 'circ')),
      h('ol', { class: 'ds-dod' }, dod.map((l) => { const [t, cl, i] = DST[l.status] || DST.FAIL; const why = l.status === 'PASS' && !l.reason ? null : reasonOf(l, d);
        return h('li', null, h('span', { class: 'ds-n mono' }, String(l.n)), chip(t, cl, i), h('span', { class: 'ds-txt' }, h('b', null, DOD[l.id] || l.id), why ? h('span', { class: 'mc-why ds-why' }, why) : null)); })));
  }
  function renderQuality() {
    const d = det();
    if (!card()) return [h('div', { class: 'mc-panel ds-empty' }, h('p', { role: 'status' }, T('No design project yet. When a product with a user interface gets its design, it appears here.')))];
    if (!d) return [h('section', { class: 'mc-panel' }, S.detailErr ? h('p', { class: 'ag-err ds-pad', role: 'alert' }, S.detailErr) : h('p', { class: 'mc-why ds-pad', role: 'status' }, T('Loading…')))];
    return [h('div', { class: 'ds-grid' }, h('div', { class: 'ds-col' }, categoriesTable(d)), h('div', { class: 'ds-col' }, dqsBlock(d), gatesBlock(d))), checksTable(d), dodBlock(d)].filter(Boolean);
  }

  // ---------------------------------------------------------------- Comparison (phase V): the workspace itself lives in compare-view.js (window.AIH_COMPARE)
  function renderCompare() {
    if (!card()) return [h('div', { class: 'mc-panel ds-empty' }, h('p', { role: 'status' }, T('No design project yet. When a product with a user interface gets its design, it appears here.')))];
    if (window.AIH_COMPARE && typeof window.AIH_COMPARE.view === 'function') return [window.AIH_COMPARE.view({ pid: S.sel, name: card().name })];
    return [h('section', { class: 'mc-panel ds-sec' }, h('p', { class: 'ag-err ds-pad', role: 'alert' }, T('The comparison view could not be loaded.')))];
  }

  // ---------------------------------------------------------------- routing + data
  function renderContent() {
    let out;
    if (S.view === 'nahlady') out = orig ? orig.show() : [h('p', { class: 'mc-why ds-pad' }, T('No previews here yet. When the designer prepares a screen design, it will appear here.'))];
    else if (S.view === 'nalezy') out = renderFindings();
    else if (S.view === 'kvalita') out = renderQuality();
    else if (S.view === 'porovnanie') out = renderCompare();
    else out = renderOverview();
    // the live preview (an iframe with a one-time ticket) must never be detached and re-attached: that reloads it with a used ticket (404). Keep its root in place.
    const pvRoot = S.view === 'nahlady' && window.AIH_PREVIEW ? window.AIH_PREVIEW.root : null;
    const flat = out.flat(Infinity).filter((x) => x != null && x !== false);
    if (pvRoot && pvRoot.parentNode === content && flat.includes(pvRoot)) { [...content.childNodes].forEach((n) => { if (n !== pvRoot) n.remove(); }); flat.slice(0, flat.indexOf(pvRoot)).forEach((n) => content.insertBefore(n, pvRoot)); flat.slice(flat.indexOf(pvRoot) + 1).forEach((n) => content.append(n)); }
    else content.replaceChildren(...flat);
    root.classList.toggle('ds-prev', S.view === 'nahlady');
    if (window.AIH_HOST && window.AIH_HOST.afterPaint) window.AIH_HOST.afterPaint();
  }
  function renderAll() { renderHead(); renderTabs(); renderContent(); }
  // the selected app changes ONLY when it no longer exists; an auto-refresh never moves it
  function pickDefault() { const l = products(); if (!l.length) { S.sel = null; return; } if (!l.some((x) => x.id === S.sel)) { const sv = savedApp(); S.sel = l.some((x) => x.id === sv) ? sv : l[0].id; syncUrl(); pinPreview(); } }
  async function loadDetail(quiet) {
    const id = S.sel; if (!id) return; const dd = days();
    try {
      const j = await api('design-product?id=' + encodeURIComponent(id) + '&days=' + dd); if (S.sel !== id) return;
      const changed = JSON.stringify(j) !== JSON.stringify(S.detail); S.detail = j; S.detailErr = ''; S.detailDays = dd;
      if (changed || !quiet) { renderTabs(); if (S.view !== 'nahlady') renderContent(); }
    } catch (e) { if (S.sel === id) { S.detailErr = errText(e); if (!quiet || !S.detail) renderContent(); } }
  }
  function select(id) {
    S.sel = id; S.detail = S.detail && S.detail.id === id ? S.detail : null; S.detailErr = ''; syncUrl(); pinPreview();
    const focus = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-pid');
    renderHead(); renderTabs(); renderContent(); loadDetail(false); live.textContent = T('Showing') + ': ' + ((card() || {}).name || id);
    if (focus) { const n = content.querySelector('[data-pid="' + CSS.escape(id) + '"]'); if (n) n.focus({ preventScroll: true }); }
  }
  async function refresh(manual) {
    if (S.busy) return; S.busy = true; S.last = Date.now();
    try {
      const j = await api('design'); const changed = JSON.stringify(j) !== JSON.stringify(S.list); S.list = j; S.err = '';
      pickDefault();
      if (root.isConnected) { if (changed || manual) { renderHead(); renderTabs(); if (S.view !== 'nahlady') renderContent(); } if (S.sel) loadDetail(!manual && !!S.detail && S.detail.id === S.sel && S.detailDays === days()); }
    } catch (e) { S.err = errText(e); if (root.isConnected && S.view !== 'nahlady') renderContent(); }
    S.busy = false;
  }
  function tick() { if (document.hidden || !root.isConnected) return; refresh(false); }
  function viewFromHash() { const m = /^#tvorba\/dizajn\/([a-z-]+)/.exec(location.hash || ''); return m && views().some((x) => x[0] === m[1]) ? m[1] : null; }
  function appFromHash() { const m = /^#tvorba\/dizajn\/[a-z-]+\/([a-z0-9][a-z0-9-]{0,40})/.exec(location.hash || ''); return m ? m[1] : null; }
  function show() {
    if (!S.subscribed && window.AIH_AGENTI) { S.subscribed = true; window.AIH_AGENTI.subscribe(() => { if (!root.isConnected) return; if (!visibleViews().some((x) => x[0] === S.view)) { setView('prehlad', true); } else { renderTabs(); if (S.view !== 'nahlady') renderContent(); } if (S.detailDays && S.detailDays !== days()) loadDetail(false); }); }
    const hv = viewFromHash(); let v = hv || (S.wantPreviews ? 'nahlady' : S.view); S.wantPreviews = false;
    const target = views().find((x) => x[0] === v);
    if (target && !target[2] && !expert()) { if (hv && window.AIH_AGENTI) window.AIH_AGENTI.setExpert(true, true); else v = 'prehlad'; } // a deep link to an advanced sub-view reveals the advanced mode, as the shell does for views
    S.view = v;
    const ha = appFromHash(); if (ha && ha !== S.sel) { S.sel = ha; S.detail = null; S.detailErr = ''; } // the URL is the truth of this window
    if (S.list) pickDefault(); // an unknown app in the link falls back to a real one
    pinPreview(); syncUrl(); renderAll();
    if (Date.now() - S.last > 4000 || !S.list) refresh(false); else if (S.sel && (!S.detail || S.detail.id !== S.sel || S.detailDays !== days())) loadDetail(false);
    return [root];
  }
  // "Open the preview" from the Approvals tab (preview-view.js `open`) lands on the Previews sub-view, as the old tab did
  if (window.AIH_PREVIEW && typeof window.AIH_PREVIEW.open === 'function') { const o = window.AIH_PREVIEW.open; window.AIH_PREVIEW.open = (...a) => { S.wantPreviews = true; if (a[0] && PID_OK.test(String(a[0]))) { S.sel = String(a[0]); S.detail = null; S.detailErr = ''; try { sessionStorage.setItem(APP_KEY, S.sel); } catch { /* ignore */ } } return o.apply(window.AIH_PREVIEW, a); }; }
  if (window.AIH_VIEWS) window.AIH_VIEWS.nahlad = { show };
  S.timer = setInterval(tick, 20000);
  window.AIH_DESIGN = { root, refresh: () => refresh(true) };
})();
