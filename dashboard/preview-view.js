// Control Center tab "App preview" (Extension 4 / P1b): the designer's mockups, shown in a sandboxed iframe, with the owner's verdict.
// Safety: every text from the data is placed with text nodes (no innerHTML); the mockup itself runs in <iframe sandbox=""> served from
// /preview-frame/<one-time ticket> with its own strict CSP (no scripts, no network, no same-origin). The dashboard CSP is not touched.
(function () {
  'use strict';
  const T = (s) => { const d = window.AIH_I18N; return (d && Object.hasOwn(d, s) && d[s]) || s; };
  const TF = (key, ...a) => T(key).replace(/\{(\d)\}/g, (_, i) => a[Number(i)]);
  const TP = (one, many, n) => { const d = window.AIH_I18N; const fill = (s) => s.replace(/\{0\}/g, n); if (window.AIH_LANG === 'sk' && d && typeof d[many] === 'string' && d[many].includes('|')) { const [f1, f2, f5] = d[many].split('|'); return fill(n === 1 ? f1 : n >= 2 && n <= 4 ? f2 : f5); } return fill(n === 1 ? one : many); };
  const token = () => (document.querySelector('meta[name="aih-token"]') || {}).content || '';
  const DIM = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] };
  const FRAME_LABEL = { phone: T('Phone'), tablet: T('Tablet'), desktop: T('Desktop') };
  const STATUS = { draft: [T('Draft'), 'slate'], 'in-review': [T('Waiting for your decision'), 'amber'], approved: [T('Approved'), 'green'], 'changes-requested': [T('Changes requested'), 'violet'], rejected: [T('Rejected'), 'rose'] };
  const KIND = { 'mockup-html': T('Mockup (HTML)'), 'mockup-image': T('Mockup (image)'), screenshot: T('Screenshot') };
  const VERDICT_HELP = { approve: T('You approve this design. The team may build the screen like this. It is still only a mockup.'), changes: T('You ask the designer for a change. Write what should be different - the designer will prepare a new version.'), reject: T('You reject this design. It will not be used.') };
  const VERDICT_BTN = { approve: T('Approve'), changes: T('Request a change'), reject: T('Reject') };
  const ERRS = { ALREADY_DECIDED: T('This design was already decided.'), COMMENT_REQUIRED: T('Write what should change.'), DEMO: T('Demo mode: nothing is saved.'), FORBIDDEN: T('The decision must be made in this window (Control Center).'), NOT_FOUND: T('This preview no longer exists.'), SET_CHANGED: T('The design changed in the meantime. It was refreshed - check it and decide again.') };

  let C = null; // helpers handed over by agenti.js (badge, fmtFull, relT, det, expert)
  const h = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'disabled' || k === 'type' || k === 'title') n[k] = v; else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const ico = (n) => (window.AIH_ICON ? window.AIH_ICON(n, 'sm') : null);
  const dashDark = () => document.documentElement.getAttribute('data-theme') === 'dark';
  const S = { loaded: false, loading: false, err: '', data: null, sel: null, theme: dashDark() ? 'dark' : 'light', frame: null, stopped: false, stageKey: '', seq: 0, ro: null, pending: null, comment: '', formErr: '', busy: false, result: '', lastFetch: 0, want: null, pin: null, pinName: '', dataFor: undefined, setWant: null, fseq: 0, sp: null, sc: '', se: '', sb: false, sr: null };
  const root = h('div', { class: 'pv-root' });
  const pickerBox = h('div'), setsBox = h('div'), setBox = h('div'), listBox = h('div'), stageBox = h('div'), infoBox = h('div');
  root.append(h('h2', { class: 'pv-h2' }, T('Previews')), pickerBox, setsBox, setBox, listBox, stageBox, infoBox);

  async function api(path, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AIH-Token': token() }, body: JSON.stringify(body) } : { headers: { 'X-AIH-Token': token() }, cache: 'no-store' };
    const r = await fetch('/api/agents/' + path, opt); let j = {}; try { j = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status, code: j.code });
    return j;
  }
  const items = () => (S.data ? S.data.screens.flatMap((g) => g.items) : []);
  const cur = () => items().find((x) => x.id === S.sel) || null;
  const frames = (it) => (it && it.frames && it.frames.length ? it.frames.filter((f) => DIM[f]) : Object.keys(DIM));

  // Data of ONE product (the studio's selected app, S.pin) and ONE design set (S.setWant: null = newest, '_none' = older designs without a set).
  async function fetchData(product, quiet) {
    if (S.pin) product = S.pin; // a pinned view never asks for another app
    S.loading = true; S.lastFetch = Date.now(); S.dataFor = product || null; const my = ++S.fseq;
    try {
      const j = await api('previews' + (product ? '?product=' + encodeURIComponent(product) + (S.setWant ? '&set=' + encodeURIComponent(S.setWant) : '') : ''));
      if (my !== S.fseq) return; // a newer request (another app / set) is on its way: never paint an old answer
      if (S.pin && j.product !== S.pin) { j.products = j.products || []; j.product = null; j.sets = []; j.screens = []; } // the app has no previews: never show another app instead
      // pin the shown set: a new session adding designs does not move the view
      else S.setWant = j.set === null ? (j.sets && j.sets.length ? '_none' : null) : j.set;
      const changed = JSON.stringify(j) !== JSON.stringify(S.data);
      S.data = j; S.err = ''; S.loaded = true;
      const all = items();
      if (S.want && S.want.product === j.product && all.some((x) => x.id === S.want.preview)) { S.sel = S.want.preview; S.want = null; }
      else if (!all.some((x) => x.id === S.sel)) S.sel = all.length ? j.screens[0].items[0].id : null;
      if (S.want && S.want.product === j.product && !all.some((x) => x.id === S.want.preview)) { // the preview may live in another design set of the app
        const tried = S.want.tried || (S.want.tried = [j.set === null ? '_none' : j.set]);
        const next = (j.sets || []).map((x) => (x.id === null ? '_none' : x.id)).find((x) => !tried.includes(x));
        if (next) { tried.push(next); S.setWant = next; S.loading = false; return fetchData(product, true); }
      }
      if (S.want && (product || null) === S.want.product) S.want = null; // asked once; never loop when it is gone
      if (!changed && quiet) { S.loading = false; return; }
    } catch (e) { if (my !== S.fseq) return; if (!quiet || !S.loaded) S.err = e && e.status ? T('The Control Center answered with an error') + ' (HTTP ' + e.status + ')' : T('Could not reach the Control Center'); }
    S.loading = false; renderAll(false);
  }

  function renderPicker() {
    const d = S.data; if (!d || (!d.products.length && !S.pin)) { pickerBox.replaceChildren(); return; }
    const it = cur(); const fr = frames(it); if (!fr.includes(S.frame)) S.frame = fr.includes('phone') ? 'phone' : fr[0];
    const seg = (label, opts, val, pick) => { const why = opts.some((o) => o[2]); return h('div', { class: 'pv-ctl' }, h('small', null, label), h('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(([v, l, dis]) => h('button', { type: 'button', 'aria-pressed': String(val === v), 'aria-disabled': dis ? 'true' : null, 'aria-describedby': dis ? 'pv-why-' + opts[0][0] : null, class: dis ? 'pv-dis' : null, onclick: () => { if (!dis) pick(v); } }, val === v ? ico('check') : null, l))), why ? h('small', { class: 'mc-why', id: 'pv-why-' + opts[0][0] }, T('This version of the mockup does not exist.')) : null); };
    pickerBox.replaceChildren(h('div', { class: 'glass ag-card pv-bar' },
      S.pin ? h('div', { class: 'pv-ctl pv-prod' }, h('small', null, T('Product')), h('b', null, ((d.products.find((p) => p.id === S.pin) || {}).name) || S.pinName || S.pin)) : d.products.length > 1 ? h('label', { class: 'ag-f pv-prod' }, h('span', null, T('Product')), h('select', { onchange: (e) => { S.sel = null; S.setWant = null; S.pending = null; S.result = ''; S.stageKey = ''; fetchData(e.target.value); } }, d.products.map((p) => h('option', { value: p.id, selected: p.id === d.product }, p.name || p.id)))) : h('div', { class: 'pv-ctl' }, h('small', null, T('Product')), h('b', null, (d.products[0].name) || d.products[0].id)),
      it ? seg(T('Look of the preview'), [['light', T('Light'), it.themes.length && !it.themes.includes('light') && it.kind === 'mockup-html'], ['dark', T('Dark'), !it.themes.includes('dark') && it.kind === 'mockup-html']], S.theme, (v) => { S.theme = v; renderPicker(); renderStage(); }) : null,
      it && fr.length > 1 ? seg(T('Device size'), fr.map((f) => [f, FRAME_LABEL[f]]), S.frame, (v) => { S.frame = v; renderPicker(); renderStage(); }) : null,
      h('button', { type: 'button', class: 'btn sm', onclick: () => fetchData(d.product) }, T('Refresh'))));
  }

  const setName = (x) => (x.id === null ? T('Older designs') : x.label || (x.session8 && x.id === 's-' + x.session8 ? T('Session') + ' ' + x.session8 : x.id));
  function renderSets() {
    const d = S.data; if (!d || !d.sets || d.sets.length < 2) { setsBox.replaceChildren(); return; }
    const focus = document.activeElement && setsBox.contains(document.activeElement) ? document.activeElement.getAttribute('data-set') : null;
    setsBox.replaceChildren(h('section', { class: 'glass ag-card pv-sets' }, h('h3', null, T('Design sets')), h('p', { class: 'ag-faint' }, T('Each set is one design round or Claude session. Sets never mix.')),
      h('div', { class: 'pv-screens pv-setrow', role: 'group', 'aria-label': T('Design sets') }, d.sets.map((x) => {
        const key = x.id === null ? '_none' : x.id; const on = (d.set === null ? '_none' : d.set) === key;
        return h('button', { type: 'button', class: 'pv-screen pv-set', 'data-set': key, 'aria-pressed': String(on), onclick: () => { if (on) return; S.setWant = key; S.sel = null; S.pending = null; S.formErr = ''; S.result = ''; S.comment = ''; S.sp = null; S.sc = ''; S.se = ''; fetchData(d.product); } },
          h('b', null, on ? ico('check') : null, setName(x)), h('span', { class: 'ag-faint' }, (x.latest ? C.relT(x.latest) + ' · ' : '') + TP('1 preview', '{0} previews', x.count)),
          x.pending ? C.badge(TF('{0} waiting', x.pending), 'amber') : null);
      }))));
    if (focus) { const n = setsBox.querySelector('[data-set="' + focus + '"]'); if (n) n.focus({ preventScroll: true }); }
  }

  // ---- Decision on a WHOLE design set ("Rozhodnutie o návrhu"): one place, one button. Only pictures waiting for a decision are decided; the server re-checks the list (expect).
  const setKey = () => (S.data && S.data.set === null ? '_none' : S.data && S.data.set);
  const isCap = (x) => x.artifact === 'screenshot' || x.artifact === 'diff';
  const setItems = () => items().filter((x) => !isCap(x));
  const waitingItems = () => setItems().filter((x) => x.status === 'in-review' && x.approvalId && x.decidable !== false); // only pictures the server says can be decided
  const blockedItems = () => setItems().filter((x) => x.status === 'in-review' && x.decidable === false);
  const SET_VERDICT_BTN = { approve: T('Approve the whole design'), changes: T('Ask for changes'), reject: T('Reject the whole design') };
  const SET_VERDICT_DONE = { approve: T('approved'), changes: T('changes requested'), reject: T('rejected') };
  function renderSetCard() {
    const d = S.data; if (!d || !d.product || !d.sets || !d.sets.length) { setBox.replaceChildren(); return; }
    const cs = d.sets.find((x) => (x.id === null ? '_none' : x.id) === setKey()) || d.sets[0];
    const all = setItems(); const wait = waitingItems(); const blocked = blockedItems(); const caps = items().filter(isCap);
    const decided = all.filter((x) => x.status === 'approved' || x.status === 'rejected' || x.status === 'changes-requested').length;
    const chip = (x) => { const st = x.status === 'in-review' && x.decidable === false ? [T('Needs a new version'), 'rose'] : x.status === 'draft' ? [T('Draft - not in review'), 'slate'] : (STATUS[x.status] || [x.status, 'slate']); return h('li', { class: 'pv-chip' }, h('span', null, (x.title || x.screen) + (x.iteration > 1 ? ' v' + x.iteration : '')), C.badge(st[0], st[1])); };
    const kids = [h('h3', null, T('Decision on the design'), ' ', setName(cs)), h('p', { class: 'ag-faint' }, (cs.session8 ? T('Session') + ' ' + cs.session8 + ' · ' : '') + TF('{0} of {1} waiting for approval', wait.length + blocked.length, all.length))];
    kids.push(h('ul', { class: 'pv-chips', 'aria-label': T('Screens') }, all.map(chip), caps.length ? h('li', { class: 'pv-chip' }, h('span', null, TF('Baseline pictures: {0}', caps.length)), C.badge(T('decided separately'), 'slate')) : null));
    const res = S.sr && S.sr.key === d.product + '|' + setKey() ? S.sr : null;
    if (res) kids.push(h('div', { class: 'ag-banner ag-b-cyan', role: 'status' }, h('p', null, h('b', null, TF('Your decision was recorded for {0} pictures.', res.results.length))),
      h('ul', { class: 'ag-list' }, res.results.map((r) => { const it = items().find((x) => x.id === r.id); return h('li', null, ((it && (it.screen || it.title)) || r.id) + ' - ' + (SET_VERDICT_DONE[res.verdict] || res.verdict) + (r.manifestPending ? ' (' + T('will be refreshed on the next decision') + ')' : '')); }))));
    if (d.demo) kids.push(h('p', { class: 'ag-banner ag-b-amber', role: 'note' }, T('In the demo you can only look - decisions are not saved.')));
    if (!d.demo && blocked.length && wait.length) kids.push(h('p', { class: 'ag-banner ag-b-amber', role: 'note' }, TP('1 picture needs a new version and is left out of this decision.', '{0} pictures need a new version and are left out of this decision.', blocked.length)));
    if (d.demo) { /* the demo note is shown above */ } else if (!wait.length) kids.push(h('p', { class: 'ag-faint' }, T('Nothing in this design is waiting for a decision.')));
    else {
      const rest = decided > 0;
      const labelOf = (v) => (v === 'approve' && rest ? TF('Approve the rest ({0})', wait.length) : SET_VERDICT_BTN[v]);
      kids.push(h('div', { class: 'ag-actions' }, ['approve', 'changes', 'reject'].map((v) => h('button', { type: 'button', class: 'btn sm' + (v === 'approve' ? ' pri' : ''), 'aria-pressed': String(S.sp === v), onclick: () => { S.sp = S.sp === v ? null : v; S.se = ''; S.spFocus = !!S.sp; renderSetCard(); } }, labelOf(v)))));
      if (S.sp) {
        const ta = S.sp === 'approve' ? null : h('textarea', { 'data-f': 'ta', class: 'pv-ta', rows: '3', maxlength: '300', 'aria-label': S.sp === 'changes' ? T('Comment (required)') : T('Comment (optional)'), placeholder: S.sp === 'changes' ? T('Comment (required)') : T('Comment (optional)'), oninput: (e) => { S.sc = e.target.value; } });
        if (ta) ta.value = S.sc;
        const confirmText = S.sp === 'approve' ? TP('Confirm: approve 1 picture', 'Confirm: approve {0} pictures', wait.length) : S.sp === 'reject' ? TP('Confirm: reject 1 picture', 'Confirm: reject {0} pictures', wait.length) : TP('Confirm: ask for changes on 1 picture', 'Confirm: ask for changes on {0} pictures', wait.length);
        kids.push(h('div', { class: 'ag-form pv-confirm' }, h('p', null, VERDICT_HELP[S.sp]), ta, S.se ? h('p', { class: 'ag-banner ag-b-rose', role: 'alert' }, S.se) : null,
          h('div', { class: 'ag-actions' }, h('button', { type: 'button', 'data-f': 'ok', class: 'btn sm pri', disabled: S.sb, onclick: submitSet }, S.sb ? T('Working…') : confirmText), h('button', { type: 'button', class: 'btn sm', onclick: () => { S.sp = null; S.se = ''; renderSetCard(); } }, T('Cancel')))));
        if (S.se && ta) setTimeout(() => ta.focus(), 0);
      }
    }
    setBox.replaceChildren(h('section', { class: 'glass ag-card pv-setcard' }, kids));
    if (S.spFocus && S.sp) { const f = setBox.querySelector('[data-f="' + (S.sp === 'approve' ? 'ok' : 'ta') + '"]'); if (f) f.focus({ preventScroll: true }); }
    S.spFocus = false;
  }
  async function submitSet() {
    const d = S.data; const verdict = S.sp; if (!d || !verdict) return;
    const comment = S.sc.trim(); const ids = waitingItems().map((x) => x.id);
    if (verdict === 'changes' && !comment) { S.se = T('Write what should change.'); renderSetCard(); return; }
    if (!ids.length) return;
    S.sb = true; S.se = ''; renderSetCard();
    try {
      const j = await api('preview-review-set', { product: d.product, set: setKey(), verdict, comment, expect: ids });
      S.sr = { key: d.product + '|' + setKey(), verdict, results: (j.result && j.result.results) || [] };
      S.sp = null; S.sc = ''; S.sb = false; await fetchData(d.product); return;
    } catch (e) { S.se = ERRS[e && e.code] || T('The decision could not be saved. Try again.'); if (e && e.code === 'SET_CHANGED') { S.sb = false; S.sp = null; await fetchData(d.product); S.se = ERRS.SET_CHANGED; renderSetCard(); return; } }
    S.sb = false; renderSetCard();
  }
  function renderList() {
    const d = S.data; if (!d || !d.screens.length) { listBox.replaceChildren(); return; }
    const cur1 = cur();
    listBox.replaceChildren(h('section', { class: 'glass ag-card' }, h('h3', null, T('Screens')),
      h('div', { class: 'pv-screens' }, d.screens.map((g) => {
        const n = g.items[0]; const st = STATUS[n.status] || [n.status, 'slate'];
        return h('button', { type: 'button', class: 'pv-screen', 'aria-pressed': String(!!cur1 && cur1.screen === g.screen), onclick: () => { S.sel = n.id; S.pending = null; S.formErr = ''; S.result = ''; S.comment = ''; renderAll(true); } },
          h('b', null, !!cur1 && cur1.screen === g.screen ? ico('check') : null, n.title || n.screen), h('span', { class: 'ag-faint' }, TF('Iteration {0}', n.iteration) + ' · ' + C.relT(n.ts)), C.badge(st[0], st[1]));
      }))));
  }

  function renderStage() {
    if (S.ro) { S.ro.disconnect(); S.ro = null; }
    const my = ++S.seq; const it = cur();
    S.stageKey = [S.data && S.data.product, S.sel, S.theme, S.frame, S.stopped].join('|');
    if (!it) { stageBox.replaceChildren(); return; }
    const real = it.kind === 'screenshot';
    const badge = h('p', { class: 'pv-badge ' + (real ? 'pv-real' : 'pv-mock'), role: 'note' }, ico(real ? 'img' : 'file'), real ? T('REAL SCREENSHOT (captured from the running app)') : T('DRAFT (mockup – this is not the real app)'));
    const stop = h('button', { type: 'button', class: 'btn sm', 'aria-pressed': String(S.stopped), onclick: () => { S.stopped = !S.stopped; renderStage(); } }, S.stopped ? T('Start rendering') : T('Stop rendering'));
    const host = h('div', { class: 'pv-host' });
    stageBox.replaceChildren(h('section', { class: 'glass ag-card' }, h('div', { class: 'pv-stage-h' }, h('h3', null, it.title || it.screen), stop), badge, host));
    if (S.stopped) { host.append(h('p', { class: 'ag-empty' }, T('Rendering is stopped.'))); return; }
    const [W, H] = DIM[S.frame] || DIM.phone;
    const loading = h('p', { class: 'ag-empty', role: 'status' }, T('Loading preview…'));
    const fr = h('iframe', { class: 'pv-frame pv-' + S.frame, sandbox: '', referrerpolicy: 'no-referrer', title: TF('Preview of the screen: {0}', it.title || it.screen) });
    fr.style.width = W + 'px'; fr.style.height = H + 'px';
    const fit = h('div', { class: 'pv-fit' }, fr);
    const apply = () => { const s = Math.min(1, Math.max(120, host.clientWidth - 44) / W); fr.style.transform = 'scale(' + s + ')'; fit.style.width = Math.round(W * s) + 20 + 'px'; fit.style.height = Math.round(H * s) + 20 + 'px'; };
    host.append(loading, fit);
    requestAnimationFrame(apply); if (typeof ResizeObserver === 'function') { S.ro = new ResizeObserver(apply); S.ro.observe(host); }
    fr.addEventListener('load', () => loading.remove());
    const fail = () => { if (my !== S.seq) return; host.replaceChildren(h('p', { class: 'ag-banner ag-b-amber', role: 'alert' }, T('The preview could not be shown. Try again.')), h('button', { type: 'button', class: 'btn sm', onclick: () => renderStage() }, T('Try again'))); };
    api('preview-ticket', { product: S.data.product, preview: it.id, theme: S.theme }).then((j) => { if (my !== S.seq) return; fr.src = '/preview-frame/' + j.result.ticket; }).catch(fail);
  }

  function dl(rows) { return h('dl', { class: 'ag-cfg' }, rows.filter((r) => r && r[1] != null && r[1] !== '').map(([k, v]) => h('div', { class: 'ag-dr' }, h('dt', null, k), h('dd', null, String(v))))); }
  function renderInfo() {
    const d = S.data, it = cur();
    if (S.err && !d) { infoBox.replaceChildren(h('div', { class: 'glass ag-card ag-err', role: 'alert' }, h('p', null, S.err), h('button', { type: 'button', class: 'btn sm', onclick: () => fetchData(null) }, T('Try again')))); return; }
    if (!it) { infoBox.replaceChildren(); return; }
    const st = STATUS[it.status] || [it.status, 'slate'];
    const open = it.status === 'draft' || it.status === 'in-review';
    const kids = [h('h3', null, T('Your decision'), C.badge(st[0], st[1]))];
    if (it.note) kids.push(h('p', null, it.note));
    if (it.review) kids.push(h('p', { class: 'pv-result' }, h('b', null, (it.review.verdict === 'approve' ? T('You approved this design.') : it.review.verdict === 'changes' ? T('You asked for a change.') : T('You rejected this design.')) + ' '), it.review.comment ? T('Your comment') + ': ' + it.review.comment : null));
    if (S.result) kids.push(h('p', { class: 'ag-banner ag-b-cyan', role: 'status' }, S.result));
    if (open && d.demo) kids.push(h('p', { class: 'ag-banner ag-b-amber', role: 'note' }, T('In the demo you can only look - decisions are not saved.')));
    if (open && !d.demo) {
      kids.push(h('div', { class: 'ag-actions' }, ['approve', 'changes', 'reject'].map((v) => h('button', { type: 'button', class: 'btn sm' + (v === 'approve' ? ' pri' : ''), 'aria-pressed': String(S.pending === v), onclick: () => { S.pending = S.pending === v ? null : v; S.formErr = ''; renderInfo(); } }, VERDICT_BTN[v]))));
      if (S.pending) {
        const ta = h('textarea', { class: 'pv-ta', rows: '3', maxlength: '300', 'aria-label': S.pending === 'changes' ? T('Comment (required)') : T('Comment (optional)'), placeholder: S.pending === 'changes' ? T('Comment (required)') : T('Comment (optional)'), oninput: (e) => { S.comment = e.target.value; } }); ta.value = S.comment;
        kids.push(h('div', { class: 'ag-form pv-confirm' }, h('p', null, VERDICT_HELP[S.pending]), ta, S.formErr ? h('p', { class: 'ag-banner ag-b-rose', role: 'alert' }, S.formErr) : null,
          h('div', { class: 'ag-actions' }, h('button', { type: 'button', class: 'btn sm pri', disabled: S.busy, onclick: submit }, S.busy ? T('Working…') : T('Confirm') + ': ' + VERDICT_BTN[S.pending]), h('button', { type: 'button', class: 'btn sm', onclick: () => { S.pending = null; S.formErr = ''; renderInfo(); } }, T('Cancel')))));
        if (S.formErr) setTimeout(() => ta.focus(), 0);
      }
    }
    // history + technical facts: only for advanced users (collapsed in the simple view)
    const hist = (S.data.screens.find((g) => g.screen === it.screen) || { items: [it] }).items;
    const adv = [h('h4', null, T('History of this screen')), h('div', { class: 'pv-hist' }, hist.map((x) => { const s2 = STATUS[x.status] || [x.status, 'slate']; return h('button', { type: 'button', class: 'pv-h', 'aria-pressed': String(x.id === it.id), onclick: () => { S.sel = x.id; S.pending = null; S.formErr = ''; S.result = ''; S.comment = ''; renderAll(true); } }, TF('Iteration {0}', x.iteration), C.badge(s2[0], s2[1])); })),
      h('h4', null, T('Technical details')), dl([['ID', it.id], [T('Kind'), KIND[it.kind] || it.kind], [T('Prepared by'), it.claimedBy], [T('Added'), C.fmtFull(it.ts)], [T('Replaces'), it.supersedes], [T('Approval ID'), it.approvalId], [T('Look of the preview'), (it.themes || []).join(', ')], [T('Device size'), frames(it).join(', ')]])];
    kids.push(C.expert ? h('div', { class: 'pv-adv' }, adv) : C.det('pv-adv', T('Advanced'), adv));
    infoBox.replaceChildren(h('section', { class: 'glass ag-card' }, kids));
  }
  async function submit() {
    const it = cur(); if (!it || !S.pending) return;
    const comment = S.comment.trim();
    if (S.pending === 'changes' && !comment) { S.formErr = T('Write what should change.'); renderInfo(); return; }
    S.busy = true; S.formErr = ''; renderInfo();
    try {
      await api('preview-review', { product: S.data.product, preview: it.id, verdict: S.pending, comment });
      S.result = T('Your decision was recorded.'); S.pending = null; S.comment = '';
      S.busy = false; await fetchData(S.data.product); return;
    } catch (e) { S.formErr = ERRS[e && e.code] || T('The decision could not be saved. Try again.'); }
    S.busy = false; renderInfo();
  }

  function renderAll(stage) {
    if (!S.loaded && !S.err) { pickerBox.replaceChildren(); setsBox.replaceChildren(); setBox.replaceChildren(); listBox.replaceChildren(); stageBox.replaceChildren(); infoBox.replaceChildren(h('div', { class: 'glass ag-card' }, h('p', { class: 'ag-empty', role: 'status' }, T('Loading…')))); return; }
    if (S.err && !S.data) { pickerBox.replaceChildren(); setsBox.replaceChildren(); setBox.replaceChildren(); listBox.replaceChildren(); stageBox.replaceChildren(); renderInfo(); return; }
    if (!S.data.products.length || (S.pin && S.data.product !== S.pin)) {
      pickerBox.replaceChildren(); setsBox.replaceChildren(); setBox.replaceChildren(); listBox.replaceChildren(); stageBox.replaceChildren();
      infoBox.replaceChildren(h('div', { class: 'glass ag-card' }, h('p', { class: 'ag-empty', role: 'status' }, T('No previews here yet. When the designer prepares a screen design, it will appear here.')), h('button', { type: 'button', class: 'btn sm', onclick: () => fetchData(null) }, T('Refresh'))));
      return;
    }
    renderPicker(); renderSets(); renderSetCard(); renderList(); renderInfo();
    const key = [S.data.product, S.sel, S.theme, S.frame, S.stopped].join('|');
    if (stage || key !== S.stageKey || !stageBox.firstChild) renderStage();
  }

  window.AIH_PREVIEW = {
    root,
    // called by agenti.js on every paint of the tab. When the tab is already on screen only the light parts are refreshed (the live iframe is never reloaded).
    view(ctx) {
      C = ctx; const wasShown = root.isConnected;
      if (S.pin && S.loaded && S.dataFor !== S.pin && !S.loading) { S.setWant = null; S.sel = null; fetchData(S.pin); }
      else if (S.want && S.loaded && S.data && S.data.product !== S.want.product) fetchData(S.want.product);
      else if (S.want && S.loaded) { const w = S.want; if (items().some((x) => x.id === w.preview)) { S.sel = w.preview; S.want = null; } }
      if (!S.loaded && !S.loading) fetchData(S.pin || (S.want ? S.want.product : null));
      else if (wasShown && Date.now() - S.lastFetch > 10000 && !S.loading) fetchData(S.pin || (S.data && S.data.product), true);
      if (wasShown) { renderPicker(); renderSets(); if (!S.sp) renderSetCard(); renderList(); if (!S.pending) renderInfo(); } else renderAll(true);
      return [root];
    },
    // open a given preview (from the Approvals tab)
    // pin the app: the Design Studio's selected app is the ONLY app this view may show (own picker hidden); a changed app resets the set
    setProduct(id, name) {
      const v = id ? String(id) : null; if (v === S.pin) { if (name) S.pinName = String(name); return; }
      S.pin = v; S.pinName = name ? String(name) : ''; S.setWant = null; S.sel = null; S.pending = null; S.formErr = ''; S.result = ''; S.comment = ''; S.stageKey = '';
      if (S.ro) { S.ro.disconnect(); S.ro = null; } S.seq++; stageBox.replaceChildren(); // drop the other app's live frame at once: its ticket is used and a pending ticket answer is ignored
      if (v && S.loaded) { S.data = null; S.loaded = false; } // never keep another app's data on screen
      if (v && C) fetchData(v); else S.dataFor = undefined;
    },
    open(product, preview, set) {
      if (product !== S.pin) { S.pin = product; S.setWant = null; S.sel = null; S.dataFor = undefined; }
      S.want = preview ? { product, preview } : null; S.pending = null; S.formErr = ''; S.result = ''; S.comment = ''; S.sp = null; S.sc = ''; S.se = '';
      if (set) { S.setWant = set; S.sel = null; if (S.loaded && C && !S.loading) fetchData(product); }
    },
  };
})();
