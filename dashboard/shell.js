// Mission Control shell for the standalone Control Center (E2-1): theme, grouped sidebar from mc/nav-model.js, toolbar, routes `#<group>/<view>`,
// drawer / icon rail, notifications, client-side search. No inline scripts (CSP script-src 'self'), no innerHTML (text nodes / DOM only).
// Host contract (PLAN 4.7): views read host specifics from window.AIH_HOST and register into window.AIH_VIEWS[<view id>] = { show() -> Node[] }.
// The AI-team views (agenti.js) also expose window.AIH_AGENTI = { expert, setExpert, days, setDays, projects, project, setProject, setQuery, pending, notices, subscribe }.
(function () {
  'use strict';
  const D = window.AIH_I18N || {};
  const T = (s) => (Object.hasOwn(D, s) && D[s]) || s;
  const KEY = 'aih.theme', SIDE = 'aih.side';
  const root = document.documentElement;
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* no storage */ } };
  const QS = new URLSearchParams(location.search);

  // ---- host contract ----
  const sysDark = () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  window.AIH_HOST = { tokenMeta: 'aih-token', tokenHeader: 'X-AIH-Token', lang: window.AIH_LANG || 'en', t: T, apiBase: '', theme: () => root.getAttribute('data-theme') || (sysDark() ? 'dark' : 'light') };
  window.AIH_VIEWS = window.AIH_VIEWS || {};

  // ---- theme (set before the first paint of the body; dark is the default, light via the toggle or the system preference) ----
  const savedTheme = (() => { const t = lsGet(KEY); return t === 'light' || t === 'dark' ? t : null; })();
  const qt = QS.get('theme');
  const setTheme = (t, persist) => { root.setAttribute('data-theme', t); if (persist) lsSet(KEY, t); };
  setTheme(qt === 'light' || qt === 'dark' ? qt : savedTheme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'), false);
  const qw = Number(QS.get('w')); if (qw >= 280 && qw <= 1200) { root.style.width = qw + 'px'; if (qw < 500) root.style.marginLeft = (500 - qw) / 2 + 'px'; } // narrow-width preview (screenshots)
  if (window.AIH_LANG === 'sk') root.lang = 'sk';
  if (savedTheme == null && !qt && window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (lsGet(KEY) == null) { setTheme(sysDark() ? 'dark' : 'light', false); paintTheme(); } });

  function h(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'id' || k === 'type' || k === 'title' || k === 'placeholder' || k === 'hidden') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  }
  const ic = (name, cls) => (window.AIH_ICON ? window.AIH_ICON(name, cls) : document.createTextNode(''));

  // static texts of index.html: data-i18n (text), data-i18n-aria (aria-label), the page title
  document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = T(n.getAttribute('data-i18n')); });
  document.querySelectorAll('[data-i18n-aria]').forEach((n) => { n.setAttribute('aria-label', T(n.getAttribute('data-i18n-aria'))); });
  const baseTitle = T(document.title);
  document.title = baseTitle;
  const demo = document.querySelector('.demo-banner'); if (demo) demo.textContent = T(demo.textContent);

  const NAV = window.AIH_NAV;
  const tbl = NAV.table(T);
  const A = () => window.AIH_AGENTI || null;
  const sideEl = document.getElementById('mc-side'), topEl = document.querySelector('header.top'), app = document.getElementById('app');
  const scrim = document.getElementById('mc-scrim'), tip = document.getElementById('mc-tip');
  let cur = null, menuBtn = null, drawerOpen = false, st = { q: '' };
  const refs = {};

  // ---- sidebar ----
  const registered = (it) => !!(it.sub && window.AIH_VIEWS[it.sub]);
  const isSimple = (it, pending) => it.simple === true || (it.simple === 'pending' && pending > 0);
  // F6: the host decides what is visible (view registered, simple / advanced mode, the open view always); nav-model.js builds entries + tabs from it
  function visFn(keepCur) {
    const a = A(), expert = a ? a.expert() : false, pending = a ? a.pending() : 0;
    return (it, route) => it.host !== 'prehlad' && registered(it) && (expert || isSimple(it, pending) || (keepCur && cur && route === cur));
  }
  const groupsNow = () => { const gs = NAV.build(T); for (const g of gs) for (const it of g.items) it.route = g.id + '/' + it.id; return gs; };
  const labelOf = (it) => (!(A() && A().expert()) && it.simpleLabel) || it.label;
  let sideKey = '';
  function renderSide() {
    const a = A(), pending = a ? a.pending() : 0;
    const key = [cur, a && a.expert(), pending, window.AIH_LANG].join('|'); if (key === sideKey && sideEl.firstChild) return; sideKey = key;
    const hadFocus = sideEl.contains(document.activeElement) ? (document.activeElement.getAttribute('data-route') || '') : null;
    const groups = groupsNow(), curEntry = cur && NAV.entryOf(cur, groups);
    const brand = h('div', { class: 'mc-brand' }, h('span', { class: 'mc-logo' }, ic('net')), h('div', null, h('b', null, 'AI Software House'), h('small', null, T('Control Center'))), h('button', { type: 'button', class: 'mc-ib mc-drawer-close', 'aria-label': T('Close the menu'), onclick: () => closeDrawer() }, ic('x', 'lg')));
    const gs = NAV.menu(groups, visFn(true)).map((g) => {
      const gid = 'mc-g-' + g.id;
      return h('div', { class: 'mc-ng', role: 'group', 'aria-labelledby': gid }, h('div', { class: 'mc-ngt', id: gid }, g.label), g.entries.map((en) => {
        const n = en.members.some((m) => m.item.badge === 'approvals') ? pending : 0, name = en.single ? labelOf(en.item) : en.label;
        return h('a', { class: 'mc-ni', href: '#' + en.href, 'data-route': en.entryRoute, 'aria-label': name + (n ? ' ' + n + T(' waiting for approval') : ''), 'aria-current': curEntry && curEntry === en.entryRoute ? 'page' : null },
          ic(en.icon), h('span', { class: 'mc-nl' }, name), n ? h('span', { class: 'mc-cnt', 'aria-hidden': 'true' }, String(n)) : null);
      }));
    });
    sideEl.replaceChildren(brand, ...gs);
    sideEl.setAttribute('aria-label', T('Main navigation'));
    if (hadFocus) { const n = sideEl.querySelector('[data-route="' + hadFocus + '"]'); if (n) n.focus({ preventScroll: true }); }
  }
  const railOn = () => !!sideEl.querySelector('.mc-nl') && getComputedStyle(sideEl.querySelector('.mc-nl')).display === 'none';
  // collapsed rail: a real tooltip (shown on hover AND keyboard focus) next to the icon; the link keeps its aria-label
  function showTip(el) { if (!railOn() || !el.matches('.mc-ni')) return; const r = el.getBoundingClientRect(); tip.textContent = el.getAttribute('aria-label') || ''; tip.hidden = false; tip.style.left = r.right + 8 + 'px'; tip.style.top = r.top + (r.height - tip.offsetHeight) / 2 + 'px'; }
  const hideTip = () => { tip.hidden = true; };
  sideEl.addEventListener('mouseover', (e) => { const n = e.target.closest('.mc-ni'); if (n) showTip(n); });
  sideEl.addEventListener('mouseout', hideTip); sideEl.addEventListener('focusin', (e) => showTip(e.target)); sideEl.addEventListener('focusout', hideTip);

  // ---- drawer (< 720 px): dialog with focus trap, Esc, focus return ----
  const focusables = () => [...sideEl.querySelectorAll('a[href], button')].filter((x) => x.offsetParent !== null);
  function openDrawer() {
    drawerOpen = true; sideEl.classList.add('open'); sideEl.setAttribute('role', 'dialog'); sideEl.setAttribute('aria-modal', 'true'); scrim.hidden = false;
    topEl.inert = true; app.inert = true; menuBtn.setAttribute('aria-expanded', 'true');
    const f = focusables(); (sideEl.querySelector('.mc-drawer-close') || f[0] || sideEl).focus();
  }
  function closeDrawer(ret) {
    if (!drawerOpen) return; drawerOpen = false; sideEl.classList.remove('open'); sideEl.removeAttribute('role'); sideEl.removeAttribute('aria-modal'); scrim.hidden = true;
    topEl.inert = false; app.inert = false; menuBtn.setAttribute('aria-expanded', 'false'); if (ret !== false) menuBtn.focus();
  }
  scrim.addEventListener('click', () => closeDrawer());
  sideEl.addEventListener('click', (e) => { if (drawerOpen && e.target.closest('a.mc-ni')) closeDrawer(false); });
  window.addEventListener('resize', () => { if (drawerOpen && window.innerWidth > 720) closeDrawer(false); });

  // ---- toolbar ----
  const PERIODS = [1, 7, 30, 90];
  const periodName = (p) => (p === 1 ? T('1 day') : p + T(' days'));
  function buildTop() {
    menuBtn = h('button', { type: 'button', class: 'mc-ib mc-menu-btn', 'aria-label': T('Open the menu'), 'aria-expanded': 'false', onclick: () => (drawerOpen ? closeDrawer() : openDrawer()) }, ic('menu', 'lg'));
    refs.collapse = h('button', { type: 'button', class: 'mc-ib mc-collapse', 'aria-pressed': String(root.getAttribute('data-side') === 'rail'), onclick: () => { const on = root.getAttribute('data-side') !== 'rail'; if (on) root.setAttribute('data-side', 'rail'); else root.removeAttribute('data-side'); lsSet(SIDE, on ? 'rail' : 'full'); refs.collapse.setAttribute('aria-pressed', String(on)); refs.collapse.setAttribute('aria-label', on ? T('Expand the sidebar') : T('Collapse the sidebar')); hideTip(); } }, ic('panel'));
    refs.collapse.setAttribute('aria-label', root.getAttribute('data-side') === 'rail' ? T('Expand the sidebar') : T('Collapse the sidebar'));
    refs.crumbs = h('nav', { class: 'mc-crumbs', 'aria-label': T('Breadcrumb') });
    refs.project = h('select', { id: 'mc-project', onchange: (e) => { if (A()) A().setProject(e.target.value); } });
    const proj = h('label', { class: 'mc-field mc-proj' }, h('span', { class: 'mc-sr' }, T('Project')), ic('folder'), refs.project);
    refs.search = h('input', { type: 'search', id: 'mc-search-in', placeholder: T('Search the data'), 'aria-label': T('Search the data'), autocomplete: 'off', oninput: (e) => { st.q = e.target.value; applyFilter(); } });
    refs.searchBox = h('label', { class: 'mc-field mc-search' }, ic('search'), refs.search, h('span', { class: 'mc-kbd', 'aria-hidden': 'true' }, '/'));
    refs.searchBtn = h('button', { type: 'button', class: 'mc-ib mc-search-btn', 'aria-label': T('Search the data'), 'aria-expanded': 'false', onclick: () => { const open = !refs.searchBox.classList.contains('open'); refs.searchBox.classList.toggle('open', open); refs.searchBtn.setAttribute('aria-expanded', String(open)); if (open) refs.search.focus(); } }, ic('search'));
    refs.period = h('div', { class: 'mc-seg mc-period', role: 'group', 'aria-label': T('Period') }, PERIODS.map((p) => h('button', { type: 'button', 'data-days': String(p), 'aria-label': periodName(p), 'aria-pressed': 'false', onclick: () => { if (A()) A().setDays(p); paintPeriod(); } }, p + ' d')));
    refs.filtersBtn = h('button', { type: 'button', class: 'mc-btn mc-filtersbtn', 'aria-expanded': 'false', 'aria-controls': 'mc-filters', 'aria-label': T('Filters'), onclick: () => toggleFilters() }, ic('set'), h('span', { class: 'mc-fl' }, T('Filters')));
    refs.filters = h('div', { class: 'mc-filters', id: 'mc-filters', role: 'group', 'aria-label': T('Filters') }, proj, refs.period);
    refs.bell = h('button', { type: 'button', class: 'mc-ib', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'mc-notif', onclick: () => togglePop() }, ic('bell'), h('span', { class: 'mc-dot', 'aria-hidden': 'true', hidden: true }));
    refs.pop = h('div', { class: 'mc-pop', id: 'mc-notif', role: 'region', 'aria-label': T('Notifications'), hidden: true });
    refs.themeLight = h('button', { type: 'button', 'aria-label': T('Light theme'), onclick: () => { setTheme('light', true); paintTheme(); } }, ic('sun'));
    refs.themeDark = h('button', { type: 'button', 'aria-label': T('Dark theme'), onclick: () => { setTheme('dark', true); paintTheme(); } }, ic('moon'));
    refs.adv = h('button', { type: 'button', class: 'mc-adv', 'aria-pressed': 'false', 'aria-label': T('Advanced'), title: T('Show all technical tabs'), onclick: () => { const a = A(); if (!a) return; a.setExpert(!a.expert()); } }, h('span', { class: 'mc-adv-label' }, T('Advanced')), h('span', { class: 'mc-sw', 'aria-hidden': 'true' }, h('i')));
    refs.count = h('div', { class: 'mc-sr', role: 'status', 'aria-live': 'polite' });
    topEl.replaceChildren(menuBtn, refs.collapse, refs.crumbs, h('span', { class: 'mc-spacer' }), refs.searchBox, refs.searchBtn, h('div', { class: 'mc-filterwrap' }, refs.filtersBtn, refs.filters),
      h('div', { class: 'mc-popwrap' }, refs.bell, refs.pop), h('div', { class: 'mc-seg', role: 'group', 'aria-label': T('Theme') }, refs.themeLight, refs.themeDark), refs.adv, refs.count);
    paintTheme(); paintPeriod();
  }
  function paintTheme() {
    const d = AIH_HOST.theme() === 'dark';
    refs.themeLight.setAttribute('aria-pressed', String(!d)); refs.themeDark.setAttribute('aria-pressed', String(d));
  }
  function paintPeriod() { const a = A(); const dd = a ? a.days() : 30; refs.period.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-days')) === dd))); }
  function paintCrumbs() {
    document.documentElement.setAttribute('data-group', cur ? cur.split('/')[0] : ''); // Create views have their own project picker: the global one is hidden there (E5 m10)
    const it = cur && tbl.byRoute[cur]; if (!it) { refs.crumbs.replaceChildren(); return; }
    const groups = groupsNow(), g = groups.find((x) => cur.startsWith(x.id + '/')), strip = NAV.tabsFor(cur, groups, visFn(true));
    const crumb = (txt, current) => h('li', null, ic('right', 'sm'), h('span', { 'aria-current': current ? 'page' : null }, txt));
    // group > entry > tab (the tab only when the entry shows a tab strip and the open view is not the entry itself)
    // the entry crumb is skipped when it only repeats the group name (Analytics > Analytics > Tokens)
    const dupe = strip && g && strip.label === g.label;
    const kids = strip ? [dupe ? null : crumb(strip.label, cur === strip.entryRoute), cur !== strip.entryRoute || dupe ? crumb(labelOf(it), true) : null] : [crumb(labelOf(it), true)];
    refs.crumbs.replaceChildren(h('ol', null, h('li', null, g ? g.label : ''), kids));
    paintSubnav();
  }
  // tab strip of the open entry: links between routes (not role=tab), first node of #app
  let subnavEl = null, subnavKey = '';
  function paintSubnav() {
    const strip = cur ? NAV.tabsFor(cur, groupsNow(), visFn(true)) : null;
    if (!strip) { if (subnavEl) { subnavEl.remove(); subnavEl = null; } return; }
    const nav = h('nav', { class: 'mc-subnav', 'aria-label': strip.label + T(' - sections') }, strip.tabs.map((t) => h('a', { href: '#' + t.route, 'aria-current': t.current ? 'page' : null }, t.label)));
    const key = nav.getAttribute('aria-label') + '|' + strip.tabs.map((t) => t.route + (t.current ? '*' : '')).join(',');
    if (subnavEl && subnavEl.parentNode === app) { if (key === subnavKey) return; subnavEl.replaceWith(nav); } else app.prepend(nav);
    subnavEl = nav; subnavKey = key;
  }
  let projKey = '';
  function paintProjects() {
    const a = A(); if (!a) return; const list = a.projects(), v = a.project();
    const key = list.join('\u0001') + '|' + v; if (key === projKey) return; projKey = key;
    refs.project.replaceChildren(h('option', { value: '' }, T('All projects')), ...list.map((p) => h('option', { value: p }, p)));
    refs.project.value = list.includes(v) ? v : '';
  }

  // ---- notifications (existing attention items + pending approvals) ----
  let notifKey = '';
  function paintNotif() {
    const a = A(), list = a ? a.notices() : [];
    const key = JSON.stringify(list); if (key === notifKey) return; notifKey = key;
    const dot = refs.bell.querySelector('.mc-dot'); dot.textContent = String(list.length); dot.hidden = !list.length;
    // m7: the bell counts every attention item (approvals + failed tasks + log health); the Approvals badge only the approvals, so say what the number is made of
    const appr = list.filter((n) => n.sub === 'schvalenia').length;
    const lbl = T('Notifications') + (list.length ? ' (' + list.length + (appr && appr < list.length ? ': ' + appr + T(' waiting for approval') + ' + ' + (list.length - appr) + T(' other alerts') : '') + ')' : '');
    refs.bell.setAttribute('aria-label', lbl); refs.bell.setAttribute('title', lbl);
    refs.pop.replaceChildren(h('h2', null, T('Notifications')), list.length
      ? h('ul', null, list.map((n) => h('li', null, h('a', { href: '#' + (tbl.bySub[n.sub] || { route: NAV.DEFAULT_ROUTE }).route, onclick: () => closePop(false) }, ic(n.icon, 'sm'), h('span', null, n.text)))))
      : h('p', { class: 'mc-empty' }, T('Nothing needs your attention.')));
  }
  function toggleFilters() { const open = !refs.filters.classList.contains('open'); refs.filters.classList.toggle('open', open); refs.filtersBtn.setAttribute('aria-expanded', String(open)); if (open) { const f = refs.filters.querySelector('select'); if (f) f.focus(); } }
  function closeFilters(ret) { if (!refs.filters.classList.contains('open')) return; refs.filters.classList.remove('open'); refs.filtersBtn.setAttribute('aria-expanded', 'false'); if (ret) refs.filtersBtn.focus(); }
  function togglePop() { if (refs.pop.hidden) { refs.pop.hidden = false; refs.bell.setAttribute('aria-expanded', 'true'); const f = refs.pop.querySelector('a'); if (f) f.focus(); } else closePop(true); }
  function closePop(ret) { if (refs.pop.hidden) return; refs.pop.hidden = true; refs.bell.setAttribute('aria-expanded', 'false'); if (ret) refs.bell.focus(); }
  document.addEventListener('click', (e) => { if (!e.target.closest('.mc-filterwrap')) closeFilters(false); if (!refs.pop.hidden && !e.target.closest('.mc-popwrap')) closePop(false); });

  // ---- client-side search: filters rows / cards / nodes of the loaded view (no server call) ----
  const SEARCHABLE = 'tbody tr:not(.ag-sub), .ag-tcard, [data-q]';
  function applyFilter() {
    const q = st.q.trim().toLowerCase(); let n = 0, total = 0;
    app.querySelectorAll(SEARCHABLE).forEach((el) => { total++; const ok = !q || el.textContent.toLowerCase().includes(q); el.hidden = !ok; if (ok) n++; });
    if (A() && A().relayout) A().relayout();
    refs.count.textContent = q ? (total ? n + T(' of ') + total : T('No task matches the filter.')) : '';
  }

  // ---- routes ----
  function show() {
    const loc = { hash: location.hash, search: location.search };
    const r = NAV.resolve(loc, tbl);
    let route = r.route, it = tbl.byRoute[route];
    if (!it || it.host === 'prehlad' || !registered(it)) { route = NAV.DEFAULT_ROUTE; it = tbl.byRoute[route]; }
    if (r.redirected || location.hash.replace(/^#/, '').split('/').slice(0, 2).join('/') !== route) {
      const qs = new URLSearchParams(location.search); qs.delete('sub');
      try { history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + '#' + route); } catch { /* ignore */ }
    }
    const a = A();
    cur = route;
    if (a && !isSimple(it, a.pending()) && !a.expert()) a.setExpert(true, true); // deep link to an advanced view: reveal the advanced mode, as before
    renderSide(); paintCrumbs();
    const name = labelOf(it);
    document.title = name + ' - ' + baseTitle;
    subnavEl = null;
    app.replaceChildren(...window.AIH_VIEWS[it.sub].show());
    paintSubnav();
    refs.adv.setAttribute('aria-pressed', String(a ? a.expert() : false));
    paintPeriod(); paintProjects(); paintNotif(); applyFilter();
  }
  window.AIH_NAVIGATE = (sub) => { const it = tbl.bySub[sub]; if (it) { const to = '#' + it.route; if (location.hash === to) show(); else location.hash = to; } };
  // skip link: focus the main content, never change the route (href="#app" alone would load the default route)
  const skip = document.querySelector('.mc-skip'); if (skip) skip.addEventListener('click', (e) => { e.preventDefault(); app.focus(); });
  window.addEventListener('hashchange', () => { closeDrawer(false); show(); app.focus({ preventScroll: true }); window.scrollTo(0, 0); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (drawerOpen) { e.preventDefault(); closeDrawer(); return; }
      if (!refs.pop.hidden) { e.preventDefault(); closePop(true); return; }
      if (refs.filters.classList.contains('open')) { e.preventDefault(); closeFilters(true); return; }
    } else if (e.key === 'Tab' && drawerOpen) {
      const f = focusables(); if (!f.length) return; const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !(document.activeElement && document.activeElement.isContentEditable)) {
      e.preventDefault(); if (refs.searchBox.offsetParent === null) refs.searchBtn.click(); else refs.search.focus();
    }
  });

  function mount() {
    // concept C (M12): at <= 1100 px the sidebar is the icon rail (labels = aria-label + tooltip) unless the owner expanded it; above 1100 px the stored choice applies. The toggle works in both ranges.
    const mq = window.matchMedia ? window.matchMedia('(max-width: 1100px)') : null;
    const syncSide = () => { const want = lsGet(SIDE) === 'rail' || (mq && mq.matches && lsGet(SIDE) !== 'full'); if (want) root.setAttribute('data-side', 'rail'); else root.removeAttribute('data-side'); if (refs.collapse) { refs.collapse.setAttribute('aria-pressed', String(want)); refs.collapse.setAttribute('aria-label', want ? T('Expand the sidebar') : T('Collapse the sidebar')); } };
    syncSide(); if (mq && mq.addEventListener) mq.addEventListener('change', syncSide);
    buildTop();
    const a = A();
    if (a) a.subscribe(() => {
      const it = cur && tbl.byRoute[cur];
      // leaving the advanced mode on an advanced-only view (or the last approval was decided): go to the overview, as the old tabs did
      // a hidden tab goes to its entry when that is still visible, else to the default route
      if (it && !a.expert() && !isSimple(it, a.pending())) {
        const groups = groupsNow(), ent = NAV.menu(groups, visFn(false)).flatMap((g) => g.entries).find((en) => en.entryRoute === NAV.entryOf(cur, groups));
        location.hash = '#' + (ent ? ent.href : NAV.DEFAULT_ROUTE); return;
      }
      renderSide(); paintNotif(); paintProjects(); paintPeriod(); refs.adv.setAttribute('aria-pressed', String(a.expert())); if (cur) paintCrumbs();
    });
    // a deep link (#tvorba/dizajn/porovnanie) must open at the top, not under the sticky header: no browser scroll restoration, an explicit scroll after the first paint and once more after layout
    try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch { /* old browser */ }
    if (a && typeof a.prefetch === 'function') a.prefetch(); // m7: badges + bell are global, so they must not wait for an AI-team view to be opened first
    show(); window.scrollTo(0, 0); requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  window.AIH_HOST.afterPaint = () => applyFilter();
  window.AIH_HOST.refreshNav = () => { sideKey = ''; renderSide(); }; // a view that registers late (Factory: after the first product exists) shows its sidebar item
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
