// Control Center "Comparison" workspace (Extension 5 / phase V, Mission Control style): a design (mockup) or the approved baseline next to a REAL capture of the app.
// Sub-view "Porovnanie" of the Design Studio (design-view.js asks window.AIH_COMPARE.view()); also provides the baseline picture for the Approvals list (window.AIH_COMPARE.baselineBox).
// READ-ONLY: two GET routes (design-compare = data, preview-image = PNG bytes, token header). Nothing is written here: a baseline is requested by the CLI and DECIDED in the Approvals tab
// (POST approval/decide, owner, same-origin). Pictures arrive as PNG bytes, are checked (sha256 of the bytes = the sha of the record) and shown as data: URLs (CSP img-src 'self' data:).
// Provenance above every frame: "DESIGN (mockup)" and "REAL SCREENSHOT" are two different things and are never mixed up. Safety: text nodes only, no inline style attributes (CSSOM only).
// Accessibility (A11Y F4 + F15): the slider is role=slider (aria-valuenow / valuetext; arrows 1 %, PgUp / PgDn 10 %, Home / End), side by side and difference are the non-drag alternatives,
// the finding pins are buttons that move focus to the finding row, findings are a real list, every picture has a text alternative.
(function () {
  'use strict';
  const T = (s) => { const d = window.AIH_I18N; return (d && Object.hasOwn(d, s) && d[s]) || s; };
  const TF = (key, ...a) => T(key).replace(/\{(\d)\}/g, (_, i) => a[Number(i)]);
  const SKL = window.AIH_LANG === 'sk';
  const LOCALE = SKL ? 'sk-SK' : undefined;
  const NA = '—';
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
  const nf = (v, d) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: d == null ? 0 : d }).format(v);
  const fmtWhen = (iso) => { const t = Date.parse(iso); if (isNaN(t)) return NA; return new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
  const chip = (text, cls, icon) => h('span', { class: 'mc-chip ' + (cls || '') }, icon ? ico(icon) : null, text);

  // ---- words (literal T() calls so the Slovak completeness test sees them)
  const MODES = [['slider', T('Overlay with slider')], ['side', T('Side by side')], ['diff', T('Difference')]];
  const BL = { approved: [T('Approved baseline'), 'ok', 'okc'], pending: [T('Baseline waiting for approval'), 'wa', 'clock'], rejected: [T('Baseline rejected'), 'er', 'xc'], none: [T('Not a baseline'), 'ln', 'circ'], unknown: [T('Baseline state unknown'), 'ln', 'circ'] };
  const SEV = { critical: [T('Critical'), 'er', 'xc'], major: [T('Major'), 'wa', 'warn'], minor: [T('Minor'), 'ln', 'info'] };
  const FST = { open: [T('Open'), 'wa', 'circ'], unverified: [T('Not verified'), 'wa', 'info'], resolved: [T('Resolved'), 'ok', 'okc'] };
  const DEVICE = { 390: T('Phone'), 820: T('Tablet'), 1280: T('Desktop') };
  const THEMES = { light: T('Light'), dark: T('Dark') };
  const IMGERR = { 404: T('The picture was not found.'), 409: T('The picture does not match its record (the file changed). It is not shown.'), 413: T('The picture is too large to show.'), 415: T('This file is not a PNG picture.') };
  const frameOf = (w) => (w < 600 ? 'phone' : w < 1024 ? 'tablet' : 'desktop');

  // ---- data access
  async function apiJson(path) {
    const r = await fetch('/api/agents/' + path + (path.includes('?') ? '&' : '?') + 'lang=' + (window.AIH_LANG === 'sk' ? 'sk' : 'en'), { headers: { [host().tokenHeader || 'X-AIH-Token']: token() }, cache: 'no-store' });
    let j = {}; try { j = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  // -> { url: data:image/png;base64,..., sha } ; cached (small LRU); the picture is NEVER used as a URL of the server (no token in an <img src>)
  const cache = new Map(); const inflight = new Map();
  async function loadImage(pid, id) {
    const key = pid + '/' + id; if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      const r = await fetch('/api/agents/preview-image?product=' + encodeURIComponent(pid) + '&preview=' + encodeURIComponent(id), { headers: { [host().tokenHeader || 'X-AIH-Token']: token() }, cache: 'no-store' });
      if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
      const bytes = new Uint8Array(await r.arrayBuffer());
      let sha = null; try { if (window.crypto && window.crypto.subtle) sha = hex(await window.crypto.subtle.digest('SHA-256', bytes)); } catch { sha = null; }
      const v = { url: 'data:image/png;base64,' + b64(bytes), sha };
      cache.set(key, v); while (cache.size > 10) cache.delete(cache.keys().next().value);
      return v;
    })();
    inflight.set(key, p); p.then(() => inflight.delete(key), () => inflight.delete(key));
    return p;
  }

  // ---- state
  const C = { pid: null, data: null, err: '', inflight: null, loaded: 0, screen: null, theme: null, width: null, version: null, ref: 'auto', mode: 'slider', pos: 50, opts: {} };
  const root = h('div', { class: 'cm-root' });
  const live = h('div', { class: 'mc-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const say = (t) => { live.textContent = ''; live.textContent = t; };
  let paintGen = 0;

  // ---- selection model
  const screens = () => (C.data && C.data.screens) || [];
  function selection() {
    const list = screens(); if (!list.length) return null;
    let sc = list.find((s) => s.screen === C.screen) || list.find((s) => s.captures.length) || list[0]; C.screen = sc.screen;
    const caps = sc.captures;
    const themes = ['light', 'dark'].filter((t) => caps.some((c) => c.theme === t));
    const theme = themes.includes(C.theme) ? C.theme : themes.includes('light') ? 'light' : themes[0] || (C.theme === 'dark' ? 'dark' : 'light'); C.theme = theme;
    const widths = [...new Set(caps.filter((c) => c.theme === theme).map((c) => c.width))].sort((a, b) => a - b);
    const width = widths.includes(C.width) ? C.width : widths.includes(1280) ? 1280 : widths[widths.length - 1] || null; C.width = width;
    const versions = caps.filter((c) => c.theme === theme && c.width === width).sort((a, b) => Number(b.id.slice(2)) - Number(a.id.slice(2)));
    const cap = versions.find((c) => c.id === C.version) || versions[0] || null; C.version = cap ? cap.id : null;
    const frame = width ? frameOf(width) : null;
    const baseline = versions.find((c) => c.baseline === 'approved' && (!cap || c.id !== cap.id)) || null;
    const mockups = sc.mockups.filter((m) => m.png && (!m.themes.length || m.themes.includes(theme)) && (!m.frames.length || !frame || m.frames.includes(frame)));
    const htmlOnly = sc.mockups.filter((m) => !m.png).length;
    const opts = [...mockups.map((m) => ['m:' + m.id, T('Design') + ' ' + m.id + ' · ' + (m.title || NA)]), ...(baseline ? [['b:' + baseline.id, T('Approved baseline') + ' ' + baseline.id]] : []), ['none', T('No reference')]];
    let ref = opts.find((o) => o[0] === C.ref) ? C.ref : (mockups[0] ? 'm:' + mockups[0].id : baseline ? 'b:' + baseline.id : 'none');
    const refMock = ref.startsWith('m:') ? mockups.find((m) => 'm:' + m.id === ref) : null; const refBase = ref.startsWith('b:') ? baseline : null;
    const diff = cap ? sc.diffs.find((d) => d.candidate === cap.id) || null : null;
    const diffBase = diff ? caps.find((c) => c.id === diff.baseline) || null : null;
    const wantF = (C.data.findings || []).filter((f) => String(f.screen || '').toLowerCase() === String(sc.screen).toLowerCase());
    return { sc, themes, widths, versions, cap, opts, ref, refMock, refBase, diff, diffBase, htmlOnly, findings: wantF };
  }

  // ---- small blocks
  const when = (iso) => fmtWhen(iso);
  const provReal = (c, extra) => {
    const p = c.provenance || {}; const vp = p.viewport ? p.viewport.width + ' × ' + (p.viewport.height || '?') + ' px' : NA;
    const bits = [[p.engine, p.toolVersion].filter(Boolean).join(' '), p.browser, vp, THEMES[p.theme] || p.theme, when(p.capturedAt || c.ts), p.fixture ? T('fixture') + ' ' + p.fixture : null].filter(Boolean);
    return h('div', { class: 'cm-prov cm-real' }, h('div', { class: 'cm-prov-h' }, h('span', { class: 'mc-tag sk' }, ico('img'), T('REAL SCREENSHOT')), extra || null),
      h('p', { class: 'cm-prov-t' }, bits.join(' · ')), h('p', { class: 'mc-why cm-prov-t' }, c.id + ' · v' + c.iteration + ' · ', h('span', { class: 'mono', title: c.sha256 }, 'sha ' + c.sha256.slice(0, 12)), ' · ' + T('synthetic data (declared)')));
  };
  const provMock = (m) => h('div', { class: 'cm-prov cm-mock' }, h('div', { class: 'cm-prov-h' }, h('span', { class: 'mc-tag nv' }, ico('file'), T('DESIGN (mockup)'))),
    h('p', { class: 'cm-prov-t' }, [m.title, when(m.ts)].filter(Boolean).join(' · ')), h('p', { class: 'mc-why cm-prov-t' }, m.id + (m.sha256 ? ' · ' : ''), m.sha256 ? h('span', { class: 'mono', title: m.sha256 }, 'sha ' + m.sha256.slice(0, 12)) : null));
  const side = (label, node) => h('div', { class: 'cm-provwrap' }, h('small', { class: 'mc-why' }, label), node);

  // an <img> filled when the bytes arrive; the box announces loading / error in text
  function pic(pid, id, alt, want, cls) {
    const box = h('div', { class: 'cm-pic ' + (cls || '') }, h('p', { class: 'mc-why cm-load', role: 'status' }, T('Loading the picture…')));
    const gen = paintGen;
    loadImage(pid, id).then((v) => {
      if (gen !== paintGen && !box.isConnected) return;
      if (want && v.sha && v.sha !== want) { box.replaceChildren(h('p', { class: 'ag-err cm-load', role: 'alert' }, IMGERR[409])); return; }
      const im = h('img', { class: 'cm-img', alt, src: v.url, draggable: 'false' }); box.replaceChildren(im);
      box.dispatchEvent(new CustomEvent('cm-ready', { bubbles: true }));
    }, (e) => { box.replaceChildren(h('p', { class: 'ag-err cm-load', role: 'alert' }, IMGERR[e && e.status] || T('The picture could not be loaded.'))); });
    return box;
  }

  // a picture is never shown wider than its own pixel width (a 390 px phone capture is not blown up to the page width)
  const fit = (node, w) => { if (w) { node.style.maxWidth = w + 'px'; node.style.width = '100%'; } return node; };

  // ---- pins (finding -> row). Findings carry no coordinates today: without a region the pins sit in a row at the top-left corner and only say "this finding concerns this screen".
  const focusRow = (f, n) => { const row = root.querySelector('[data-fid="' + CSS.escape(f.id) + '"]'); if (!row) return; row.focus(); row.scrollIntoView({ block: 'nearest' }); say(TF('Finding {0}', n) + ': ' + f.text); };
  function pinLayer(list, capId) {
    if (!list.length) return null;
    const layer = h('div', { class: 'cm-pins' }); let free = 0;
    list.forEach((f, i) => {
      const n = i + 1; const b = h('button', { type: 'button', class: 'cm-pin' + (f.previewId && f.previewId === capId ? ' ev' : ''), 'aria-label': TF('Finding {0}: {1}', n, f.text), onclick: () => focusRow(f, n) }, String(n));
      const r = f.region; layer.append(b); // DOM order = number order (the Tab order follows the list)
      if (r && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v) && v >= 0 && v <= 100)) {
        const ring = h('span', { class: 'cm-ring', 'aria-hidden': 'true' }); ring.style.left = r.x + '%'; ring.style.top = r.y + '%'; ring.style.width = r.w + '%'; ring.style.height = r.h + '%';
        layer.insertBefore(ring, b); b.style.left = r.x + '%'; b.style.top = r.y + '%'; b.classList.add('at');
      } else { b.style.left = 18 + free * 30 + 'px'; b.style.top = '18px'; b.classList.add('at'); free++; } // no place recorded: a row at the top-left corner
    });
    return layer;
  }

  // ---- slider
  function overlayFrame(s, ref, real) {
    const stack = h('div', { class: 'cm-stack' }); const layerRef = h('div', { class: 'cm-layer' }, ref); const layerReal = h('div', { class: 'cm-layer cm-top' }, real);
    stack.append(layerRef, layerReal);
    const div = h('div', { class: 'cm-divd', 'aria-hidden': 'true' });
    const val = h('span', { class: 'cm-val mono' });
    const hnd = h('div', { class: 'cm-hnd', role: 'slider', tabindex: '0', 'aria-label': T('Comparison position'), 'aria-orientation': 'horizontal', 'aria-valuemin': '0', 'aria-valuemax': '100' }, ico('cmp'));
    const frame = fit(h('div', { class: 'cm-frame cm-over' }, stack, div, hnd, pinLayer(s.findings, s.cap && s.cap.id)), s.cap && s.cap.width);
    const apply = (v, announce) => {
      v = Math.max(0, Math.min(100, Math.round(v))); C.pos = v;
      layerReal.style.clipPath = 'inset(0 0 0 ' + v + '%)'; div.style.left = v + '%';
      hnd.style.left = 'clamp(30px, ' + v + '%, calc(100% - 30px))'; // the frame clips (overflow hidden): the handle and its focus ring stay fully visible at 0 and 100 %
      hnd.setAttribute('aria-valuenow', String(v)); const txt = TF('Left picture {0} %, right picture {1} %', v, 100 - v); hnd.setAttribute('aria-valuetext', txt); val.textContent = TF('Position {0} %', v);
      if (announce) say(txt);
    };
    hnd.addEventListener('keydown', (e) => {
      const k = e.key; const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 10, PageDown: -10 }[k];
      if (step != null) apply(C.pos + step); else if (k === 'Home') apply(0); else if (k === 'End') apply(100); else return;
      e.preventDefault();
    });
    const fromPointer = (e) => { const r = frame.getBoundingClientRect(); if (r.width > 0) apply(((e.clientX - r.left) / r.width) * 100); };
    frame.addEventListener('pointerdown', (e) => { if (e.target.closest && e.target.closest('.cm-pin')) return; if (e.button != null && e.button !== 0) return; try { frame.setPointerCapture(e.pointerId); } catch { /* ignore */ } frame.classList.add('drag'); fromPointer(e); hnd.focus({ preventScroll: true }); e.preventDefault(); });
    frame.addEventListener('pointermove', (e) => { if (frame.classList.contains('drag')) fromPointer(e); });
    const end = () => frame.classList.remove('drag'); frame.addEventListener('pointerup', end); frame.addEventListener('pointercancel', end);
    apply(C.pos);
    return { frame, val };
  }

  // ---- the three modes
  function modeBody(s) {
    const pid = C.pid; const cap = s.cap; const sc = s.sc.screen;
    const altReal = TF('Real screenshot of the screen {0}, {1}, {2} px, version {3}', sc, THEMES[cap.theme] || cap.theme, cap.width, cap.iteration);
    const realPic = (cls) => pic(pid, cap.id, altReal, cap.sha256, cls);
    const refSrc = s.refMock ? { kind: 'mock', m: s.refMock } : s.refBase ? { kind: 'real', c: s.refBase } : null;
    const refPic = (cls) => (s.refMock ? pic(pid, s.refMock.id, TF('Design (mockup) of the screen {0}', sc), s.refMock.sha256, cls) : pic(pid, s.refBase.id, TF('Approved baseline of the screen {0}, {1}, {2} px', sc, THEMES[s.refBase.theme] || s.refBase.theme, s.refBase.width), s.refBase.sha256, cls));
    const refProv = () => (s.refMock ? provMock(s.refMock) : provReal(s.refBase, chip(T('Approved baseline'), 'ok', 'okc')));
    if (s.ref === 'none' || !refSrc) {
      return [h('div', { class: 'cm-provrow one' }, provReal(cap, null)), fit(h('div', { class: 'cm-frame' }, realPic(), pinLayer(s.findings, cap.id)), cap.width), h('p', { class: 'mc-why ds-pad' }, T('No reference picture is chosen, so there is nothing to compare with. Choose a design or an approved baseline.'))];
    }
    if (C.mode === 'side') {
      return [h('div', { class: 'cm-provrow' }, side(T('Left frame'), refProv()), side(T('Right frame'), provReal(cap, null))),
        h('div', { class: 'cm-side' }, fit(h('div', { class: 'cm-frame' }, refPic()), cap.width), fit(h('div', { class: 'cm-frame' }, realPic(), pinLayer(s.findings, cap.id)), cap.width))];
    }
    if (C.mode === 'diff') {
      const d = s.diff;
      const head = h('div', { class: 'cm-provrow' }, s.diffBase ? side(T('Baseline'), provReal(s.diffBase, chip(T('Approved baseline'), 'ok', 'okc'))) : side(T('Baseline'), h('p', { class: 'mc-why' }, NA)), side(T('Compared capture'), provReal(cap, null)));
      if (!d) return [head, h('section', { class: 'mc-panel ds-sec' }, h('p', { class: 'mc-why ds-pad', role: 'status' }, T('There is no stored difference for this version. It is created by the command "visual diff" once an approved baseline exists.')),
        h('p', { class: 'ds-pad' }, h('code', { class: 'mono cm-cmd' }, 'house.mjs design visual diff --product ' + pid + ' --screen ' + sc)))];
      const ok = d.verdict === 'pass';
      const stats = h('dl', { class: 'cm-stats' }, ...[
        [T('Mismatch'), d.ratioPct == null ? NA : nf(d.ratioPct, 4) + ' %'], [T('Threshold'), d.thresholdPct == null ? NA : nf(d.thresholdPct, 4) + ' %'], [T('Different pixels'), d.mismatched == null ? NA : nf(d.mismatched)], [T('Tolerance'), d.tolerance == null ? NA : String(d.tolerance)]]
        .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', { class: 'mono' }, v))));
      const regions = (d.regions || []).length ? h('ul', { class: 'cm-regs', 'aria-label': T('Regions that differ') }, d.regions.map((r, i) => h('li', null, h('span', { class: 'mono' }, TF('Region {0}', i + 1)), ' ', TF('x {0}, y {1}, {2} × {3} px', r.x, r.y, r.w, r.h)))) : h('p', { class: 'mc-why' }, T('No region is recorded.'));
      return [head, h('div', { class: 'cm-difhead' }, chip(T('DIFFERENCE (computed)'), 'pr', 'cmp'), chip(ok ? T('Within the threshold') : T('Over the threshold'), ok ? 'ok' : 'er', ok ? 'okc' : 'xc'), h('span', { class: 'mc-why' }, TF('Baseline {0} against {1}', d.baseline, d.candidate))),
        fit(h('div', { class: 'cm-frame' }, pic(pid, d.id, TF('Difference of the screen {0}: {1} % of the pixels differ, the differences are red', sc, d.ratioPct == null ? NA : nf(d.ratioPct, 2)), null), pinLayer(s.findings, cap.id)), cap.width),
        h('div', { class: 'cm-difinfo' }, stats, regions)];
    }
    const ov = overlayFrame(s, refPic(), realPic());
    return [h('div', { class: 'cm-provrow' }, side(T('Left of the divider'), refProv()), side(T('Right of the divider'), provReal(cap, null))), ov.frame, h('p', { class: 'mc-why ds-pad' }, ov.val, ' · ', T('Drag the divider, or focus it and use the arrow keys (1 %), Page Up / Page Down (10 %), Home and End.'))];
  }

  function findingsList(s) {
    const list = s.findings;
    return h('section', { class: 'mc-panel ds-sec', 'aria-labelledby': 'cm-fl-h' }, h('div', { class: 'ds-ph' }, h('h2', { id: 'cm-fl-h' }, T('Findings for this screen')), chip(String(list.length), 'ln')),
      list.length ? h('ol', { class: 'cm-fl' }, list.map((f, i) => { const sv = SEV[f.severity] || [f.severity, 'ln', 'info']; const st = FST[f.status] || [f.status, 'ln', 'circ'];
        return h('li', { class: 'cm-fr', id: 'cm-f-' + f.id, 'data-fid': f.id, tabindex: '-1' }, h('span', { class: 'cm-num', 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'mc-sr' }, TF('Finding {0}', i + 1) + ': '),
          h('span', { class: 'ds-txt' }, f.text, ' ', h('span', { class: 'mono ds-id' }, f.id), f.previewId && s.cap && f.previewId === s.cap.id ? [' ', chip(T('Evidence: this picture'), 'ln', 'img')] : null), chip(sv[0], sv[1], sv[2]), chip(st[0], st[1], st[2])); }))
        : h('p', { class: 'mc-why ds-pad', role: 'status' }, T('No finding mentions this screen.')),
      list.some((f) => !f.region) ? h('p', { class: 'mc-why ds-pad' }, T('A finding does not record a place in the picture. Its pin only shows that it concerns this screen; the pin moves you to the finding.')) : null);
  }

  function baselineBlock(s) {
    const cap = s.cap; const [t, cl, i] = BL[cap.baseline] || BL.unknown;
    return h('section', { class: 'mc-panel ds-sec', 'aria-labelledby': 'cm-bl-h' }, h('div', { class: 'ds-ph' }, h('h2', { id: 'cm-bl-h' }, T('Baseline of this capture')), chip(t, cl, i)),
      h('div', { class: 'ds-pad cm-blrow' },
        cap.baseline === 'approved' ? h('p', null, T('The owner approved this capture in the Control Center. Later captures of the same screen are compared with it.'))
          : cap.baseline === 'pending' ? h('p', null, T('The owner has not decided yet. The decision is made in the Approvals tab, never in the chat.'))
            : cap.baseline === 'rejected' ? h('p', null, T('The owner rejected this capture as a baseline.'))
              : h('p', null, T('This capture is not a baseline. A baseline is requested with a command and approved by the owner in the Approvals tab (this view writes nothing).')),
        cap.baseline === 'pending' && window.AIH_NAVIGATE ? h('button', { type: 'button', class: 'mc-btn sm', onclick: () => window.AIH_NAVIGATE('schvalenia') }, ico('shield'), T('Open approvals')) : null,
        cap.baseline === 'none' || cap.baseline === 'unknown' ? h('code', { class: 'mono cm-cmd' }, 'house.mjs design visual baseline-request --product ' + C.pid + ' --preview ' + cap.id) : null));
  }

  // ---- controls
  const field = (label, control) => h('label', { class: 'mc-field cm-fld' }, h('span', { class: 'cm-fl-l' }, label), control);
  function select(label, value, opts, onchange) {
    const sel = h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, opts.map(([v, text]) => { const o = h('option', { value: v }, text); if (v === value) o.selected = true; return o; }));
    return field(label, sel);
  }
  function seg(label, key, current, opts, onpick) {
    return h('div', { class: 'cm-seg' }, h('span', { class: 'cm-fl-l' }, label), h('div', { class: 'mc-seg', role: 'group', 'aria-label': label }, opts.map(([v, text]) =>
      h('button', { type: 'button', 'aria-pressed': String(current === v), 'data-cm': key + v, onclick: () => { onpick(v); paint(); const n = root.querySelector('[data-cm="' + key + v + '"]'); if (n) n.focus({ preventScroll: true }); } }, text))));
  }
  const devLabel = (w) => (DEVICE[w] ? DEVICE[w] + ' ' + w : w + ' px');

  function paint() {
    paintGen++;
    const d = C.data;
    if (!d) { root.replaceChildren(h('section', { class: 'mc-panel ds-sec' }, C.err ? h('p', { class: 'ag-err ds-pad', role: 'alert' }, C.err) : h('p', { class: 'mc-why ds-pad', role: 'status' }, T('Loading…'))), live); return; }
    const s = selection();
    const title = h('div', { class: 'ds-ph' }, h('h2', { id: 'cm-h' }, T('Comparison of the design with the real app')), d.demo ? chip(T('DEMO DATA'), 'wa', 'warn') : null);
    if (!s || !screens().some((x) => x.captures.length || x.mockups.length)) {
      root.replaceChildren(h('section', { class: 'mc-panel ds-sec', 'aria-labelledby': 'cm-h' }, title, h('div', { class: 'ds-vbox' }, h('span', { class: 'ds-ico' }, ico('cmp')), h('div', null, h('p', { role: 'status' }, T('There is no screenshot of the real app yet, so nothing can be compared.')),
        h('p', { class: 'mc-why' }, T('A screenshot is made by the command "visual capture". Every picture shows its origin: "DESIGN (mockup)" or "REAL SCREENSHOT".')), h('code', { class: 'mono cm-cmd' }, 'house.mjs design visual capture --product ' + C.pid + ' --screen <name> --url http://127.0.0.1:<port> --fixture <name>')))), live);
      return;
    }
    const controls = h('div', { class: 'cm-ctl' },
      select(T('Screen'), s.sc.screen, screens().map((x) => [x.screen, x.screen]), (v) => { C.screen = v; C.version = null; C.ref = 'auto'; paint(); }),
      s.themes.length ? seg(T('Theme'), 'th', s.cap ? s.cap.theme : C.theme, s.themes.map((t) => [t, THEMES[t] || t]), (v) => { C.theme = v; C.version = null; }) : null,
      s.widths.length ? seg(T('Device width'), 'w', C.width, s.widths.map((w) => [w, devLabel(w)]), (v) => { C.width = v; C.version = null; }) : null,
      s.versions.length ? select(T('Version'), s.cap ? s.cap.id : '', s.versions.map((c) => [c.id, 'v' + c.iteration + ' · ' + when(c.ts) + ' · ' + c.id + (c.baseline === 'approved' ? ' · ' + T('baseline') : '')]), (v) => { C.version = v; paint(); }) : null,
      s.cap ? select(T('Reference'), s.ref, s.opts, (v) => { C.ref = v; paint(); }) : null,
      s.cap ? seg(T('Mode'), 'md', C.mode, MODES, (v) => { C.mode = v; say(T('Showing') + ': ' + (MODES.find((m) => m[0] === v) || [0, v])[1]); }) : null);
    // filters in a disclosure (open on wide screens, closed on a phone) so the picture comes first (E5 m9)
    const filters = h('details', { class: 'cm-filters', open: C.fOpen == null ? window.innerWidth >= 720 : C.fOpen, ontoggle: (e) => { C.fOpen = e.target.open; } }, h('summary', null, T('Filters')), controls);
    const body = s.cap ? modeBody(s) : [h('p', { class: 'mc-why ds-pad', role: 'status' }, T('There is no real screenshot of this screen yet, so nothing can be compared.'),
      s.sc.mockups.length ? [' ', T('Only designs exist for it: open them in the Previews view.')] : null)];
    const note = s.htmlOnly && !s.opts.some((o) => o[0].startsWith('m:')) ? h('p', { class: 'mc-why ds-pad' }, T('The design of this screen is HTML. It opens in the Previews view; only picture (PNG) designs can be laid over a screenshot.')) : null;
    root.replaceChildren(h('section', { class: 'mc-panel ds-sec', 'aria-labelledby': 'cm-h' }, title, h('div', { class: 'ds-pad cm-body' }, filters, ...body), note,
      h('p', { class: 'mc-why ds-pad' }, T('Every image here shows its origin above it. A design is a plan, a real screenshot is the running app. Screenshots are shown from synthetic data declared by the person who made them; this is not checked.'))),
      s.cap ? baselineBlock(s) : null, s.cap ? findingsList(s) : null, live);
  }

  async function load(pid, force) {
    if (C.inflight === pid) return; C.inflight = pid; // in flight PER PRODUCT: a request for another product is never blocked by a slow one (and a late answer for an old product is dropped below)
    try {
      const j = await apiJson('design-compare?id=' + encodeURIComponent(pid)); if (C.pid !== pid) return;
      const changed = JSON.stringify(j) !== JSON.stringify(C.data); C.data = j; C.err = ''; C.loaded = Date.now();
      if ((changed || force) && root.isConnected) { const f = document.activeElement; if (!(f && root.contains(f) && f.getAttribute('role') === 'slider')) paint(); }
    } catch (e) { if (C.pid !== pid) return; C.err = e && e.status ? T('The Control Center answered with an error') + ' (HTTP ' + e.status + ')' : T('Could not reach the Control Center'); if (!C.data) paint(); }
    finally { if (C.inflight === pid) C.inflight = null; }
  }
  // the Design Studio calls this on every render of the sub-view; the persistent root keeps the slider and its focus alive
  function view(opts) {
    C.opts = opts || {};
    if (C.pid !== C.opts.pid) { C.pid = C.opts.pid; C.data = null; C.err = ''; C.screen = null; C.theme = null; C.width = null; C.version = null; C.ref = 'auto'; paint(); load(C.pid, true); }
    else if (Date.now() - C.loaded > 15000) load(C.pid, false);
    else if (!root.childNodes.length) paint();
    return root;
  }

  // ---- Approvals list: the baseline picture + the sha256 the approval is bound to (used by agenti.js for a design approval of stage baseline)
  function baselineBox(x, status, report) {
    const say2 = (state) => { try { if (typeof report === 'function') report(state); } catch { /* the caller only wants to know */ } };
    const verdict = h('p', { class: 'mc-why', role: 'status' }, T('Checking the picture…'));
    const box = h('div', { class: 'ag-form cm-bl' },
      h('p', null, h('span', { class: 'mc-tag sk' }, ico('img'), T('REAL SCREENSHOT')), ' ', status === 'PENDING' ? T('If you approve, this exact picture becomes the baseline: later captures are compared with it pixel by pixel. Look at it before you decide.') : T('This picture was the subject of the decision.')),
      h('p', { class: 'mc-why' }, [x.screen, THEMES[x.theme] || x.theme, x.width ? x.width + ' px' : null, x.previewId].filter(Boolean).join(' · ')));
    const thumb = h('div', { class: 'cm-pic cm-thumb' }, h('p', { class: 'mc-why cm-load', role: 'status' }, T('Loading the picture…')));
    box.append(thumb, h('p', { class: 'mc-why' }, T('The approval is bound to this fingerprint (sha256)') + ':'), h('code', { class: 'mono cm-sha' }, x.sha || NA), verdict);
    loadImage(x.productId, x.previewId).then((v) => {
      thumb.replaceChildren(h('img', { class: 'cm-img', alt: TF('Picture to approve as the baseline: screen {0}', x.screen || x.previewId), src: v.url, draggable: 'false' }));
      // 'ok' only when the browser computed the sha256 of the bytes AND it equals the approval's; anything else keeps Approve disabled
      if (!v.sha) { verdict.textContent = T('The fingerprint could not be checked in this browser.'); say2('bad'); }
      else if (v.sha === x.sha) { verdict.textContent = T('The fingerprint of the shown picture matches the approval.'); verdict.className = 'cm-okt'; say2('ok'); }
      else { verdict.textContent = T('The shown picture does NOT match the approval. Do not approve.'); verdict.className = 'ag-err'; verdict.setAttribute('role', 'alert'); say2('bad'); }
    }, (e) => { thumb.replaceChildren(h('p', { class: 'ag-err cm-load', role: 'alert' }, IMGERR[e && e.status] || T('The picture could not be loaded.'))); verdict.textContent = T('The picture could not be checked. Do not approve.'); verdict.className = 'ag-err'; say2('bad'); });
    return box;
  }

  window.AIH_COMPARE = { view, baselineBox, refresh: () => { if (C.pid) load(C.pid, true); } };
})();
