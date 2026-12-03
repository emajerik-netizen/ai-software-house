// Mission Control navigation model (PLAN 4.4): ONE data source for both hosts (this Control Center and the companion overview app).
// Pure data + pure functions, no DOM. Labels are English keys (translated by the host with its T()); routes are `#<group>/<view>`.
//   host: 'both' = rendered by the Control Center AND the companion overview app; 'prehlad' = the overview app only (the Control Center does not render it - flagged for the later port).
//   simple: true = visible in simple mode; 'pending' = simple mode shows it only while approvals are pending; falsy = "Pre pokrocilych" only.
//   views: sub-views of one item (the Design Studio tabs): the third part of the route `#tvorba/dizajn/<view>[/<productId>]`; simple: true = also in simple mode, else "Pre pokrocilych".
//   tabOf: '<id of an entry item in the same group>' = this item is a tab of that entry (one level only): it has no menu item of its own, the entry's page shows a tab strip. menuLabel / menuIcon (on an entry) = menu text/icon when it differs from the entry's own.
//   needs: 'factory' = hidden until the host registers a view for it (Tovaren appears with the factory view, E4 / D1').
(function () {
  'use strict';
  const T0 = (s) => s;
  function build(T) {
    T = T || T0;
    return [
      { id: 'praca', label: T('Work'), items: [
        { id: 'prehlad', label: T('Home'), icon: 'dash', host: 'prehlad', simple: true },
        { id: 'kroky', label: T('My steps'), icon: 'todo', host: 'prehlad', simple: true },
        { id: 'kalendar', label: T('Calendar'), icon: 'cal', host: 'prehlad', simple: true },
        { id: 'appky', label: T('Apps'), icon: 'grid', host: 'prehlad', simple: true },
        { id: 'historia', label: T('History'), icon: 'hist', host: 'prehlad', tabOf: 'appky' },
        { id: 'odkazy', label: T('App links'), icon: 'link', host: 'prehlad', tabOf: 'appky' },
      ] },
      { id: 'ai', label: T('AI team'), items: [
        { id: 'prehlad', label: T('Overview'), icon: 'act', host: 'both', simple: true, sub: 'prehlad' },
        { id: 'live', label: T('Live agents'), icon: 'net', host: 'both', sub: 'live' },
        { id: 'org', label: T('Organization'), simpleLabel: T('Organization'), icon: 'users', host: 'both', simple: true, sub: 'org' },
        { id: 'ulohy', label: T('Tasks'), icon: 'tasks', host: 'both', simple: true, sub: 'ulohy', tabOf: 'live' },
        { id: 'sessions', label: T('Sessions'), icon: 'term', host: 'both', sub: 'sessions', tabOf: 'live' },
        { id: 'schvalenia', label: T('Approvals'), icon: 'okc', host: 'both', simple: 'pending', badge: 'approvals', sub: 'schvalenia' },
      ] },
      { id: 'tvorba', label: T('Create'), items: [
        { id: 'tovaren', label: T('Factory'), icon: 'fact', host: 'both', simple: true, needs: 'factory', sub: 'tovaren' },
        { id: 'dizajn', label: T('Design Studio'), icon: 'layers', host: 'both', simple: true, sub: 'nahlad', views: [
          { id: 'prehlad', label: T('Overview'), simple: true },
          { id: 'nahlady', label: T('Previews'), simple: true },
          { id: 'nalezy', label: T('Findings'), simple: true },
          { id: 'kvalita', label: T('Design quality') },
          { id: 'porovnanie', label: T('Comparison') },
        ] },
      ] },
      { id: 'analytika', label: T('Analytics'), items: [
        { id: 'spotreba', label: T('Usage'), icon: 'coin', host: 'both', simple: true, sub: 'spotreba', menuLabel: T('Analytics'), menuIcon: 'bars' },
        { id: 'tokeny', label: T('Tokens and costs'), icon: 'cpu', host: 'both', sub: 'tokeny', tabOf: 'spotreba' },
        { id: 'uspora', label: T('Time savings'), icon: 'clock', host: 'both', sub: 'uspora', tabOf: 'spotreba' },
        { id: 'efektivita', label: T('Efficiency'), icon: 'target', host: 'both', sub: 'efektivita', tabOf: 'spotreba' },
        { id: 'kvalita', label: T('Quality'), icon: 'shield', host: 'both', sub: 'kvalita', tabOf: 'spotreba' },
        { id: 'graphify', label: 'Graphify', icon: 'branch', host: 'both', sub: 'graphify', tabOf: 'spotreba' },
        { id: 'pomocnici', label: T('AI helpers'), icon: 'bot', host: 'prehlad', tabOf: 'spotreba' },
      ] },
      { id: 'system', label: T('System'), items: [
        { id: 'nastavenia', label: T('Settings'), icon: 'set', host: 'both', simple: true, sub: 'nastavenia' },
        { id: 'advisor', label: T('Advisor'), icon: 'bulb', host: 'both', sub: 'fable', tabOf: 'nastavenia' },
      ] },
    ];
  }
  // PLAN 4.4 lists 24 items; the Control Center has 23: "Naklady" is merged into the single "Tokens and costs" view (tokeny), as in simple mode (Spotreba).
  // route <-> sub (the Control Center's own view ids, agenti.js `st.sub`)
  function table(T) {
    const byRoute = {}, bySub = {};
    for (const g of build(T)) for (const it of g.items) { it.route = g.id + '/' + it.id; byRoute[it.route] = it; if (it.sub) bySub[it.sub] = it; }
    return { byRoute, bySub };
  }
  const DEFAULT_ROUTE = 'ai/prehlad';
  // legacy locations -> canonical route. `loc` = { hash, search } as in location.hash / location.search.
  const OLD_HASH = { agenti: 'ai/prehlad', ai: 'ai/prehlad', kalendar: 'praca/kalendar', kroky: 'praca/kroky', appky: 'praca/appky', historia: 'praca/historia', odkazy: 'praca/odkazy', prehlad: 'praca/prehlad', pomocnici: 'analytika/pomocnici' };
  const OLD_SUB = { prehlad: 'ai/prehlad', live: 'ai/live', org: 'ai/org', ulohy: 'ai/ulohy', sessions: 'ai/sessions', schvalenia: 'ai/schvalenia', nahlad: 'tvorba/dizajn', preview: 'tvorba/dizajn', tokeny: 'analytika/tokeny', spotreba: 'analytika/spotreba', uspora: 'analytika/uspora', efektivita: 'analytika/efektivita', graphify: 'analytika/graphify', kvalita: 'analytika/kvalita', nastavenia: 'system/nastavenia', fable: 'system/advisor' };
  const ROUTE_RE = /^[a-z]+\/[a-z-]+(\/[a-z-]+(\/[a-z0-9][a-z0-9-]{0,40})?)?$/; // 4th part (optional): the app of the Design Studio, #tvorba/dizajn/<view>/<productId>
  // Returns { route, from } for a legacy URL, or null when `loc` is already canonical / empty / a companion-app deep link (#app=<folder>&tab=...).
  function redirect(loc) {
    const hash = String((loc && loc.hash) || '').replace(/^#/, '');
    const qs = new URLSearchParams(String((loc && loc.search) || ''));
    if (hash.startsWith('app=')) return null; // the Mac app deep link belongs to the companion app's own router
    if (ROUTE_RE.test(hash)) return null;
    if (Object.hasOwn(OLD_HASH, hash)) return { route: OLD_HASH[hash], from: 'hash' };
    const sub = qs.get('sub');
    if (sub && Object.hasOwn(OLD_SUB, sub)) return { route: OLD_SUB[sub], from: 'sub' };
    return null;
  }
  // The route to show: a canonical hash (possibly with a trailing view part), else a redirect, else the default.
  function resolve(loc, tbl) {
    const hash = String((loc && loc.hash) || '').replace(/^#/, '');
    if (ROUTE_RE.test(hash)) { const two = hash.split('/').slice(0, 2).join('/'); if (tbl.byRoute[two]) return { route: two, view: hash.split('/')[2] || null, redirected: false }; }
    const r = redirect(loc);
    if (r && tbl.byRoute[r.route]) return { route: r.route, view: null, redirected: true };
    return { route: DEFAULT_ROUTE, view: null, redirected: !!hash };
  }
  // ---- entries + tabs (F6): items with `tabOf` are tabs of an entry; the menu lists entries only ----
  const routeOf = (g, it) => g.id + '/' + it.id;
  const findGroup = (route, groups) => groups.find((g) => String(route).startsWith(g.id + '/') && g.items.some((it) => routeOf(g, it) === String(route).split('/').slice(0, 2).join('/')));
  function itemOf(route, groups) { const g = findGroup(route, groups); if (!g) return null; const two = String(route).split('/').slice(0, 2).join('/'); return { g, it: g.items.find((x) => routeOf(g, x) === two) }; }
  // route of the entry the route belongs to (an entry returns itself); unknown route -> null
  function entryOf(route, groups) {
    const f = itemOf(route, groups); if (!f) return null;
    return f.g.id + '/' + (f.it.tabOf || f.it.id);
  }
  // isVisible(item, route) is supplied by the host. Entries with their visible members, in group order.
  function entriesOf(g, isVisible) {
    const out = [];
    for (const e of g.items) {
      if (e.tabOf) continue;
      const members = [e, ...g.items.filter((x) => x.tabOf === e.id)].map((it) => ({ route: routeOf(g, it), item: it })).filter((m) => isVisible(m.item, m.route));
      if (members.length) out.push({ e, members });
    }
    return out;
  }
  function menu(groups, isVisible) {
    isVisible = isVisible || (() => true);
    const res = [];
    for (const g of groups) {
      const entries = entriesOf(g, isVisible).map(({ e, members }) => {
        const entryRoute = routeOf(g, e), single = members.length === 1;
        const first = members[0].item;
        return { entryRoute, href: members[0].route, item: single ? first : e, label: single ? first.label : (e.menuLabel || e.label), icon: single ? first.icon : (e.menuIcon || e.icon), members, single };
      });
      if (entries.length) res.push({ id: g.id, label: g.label, entries });
    }
    return res;
  }
  // the tab strip of a route's entry: null when fewer than 2 members are visible
  function tabsFor(route, groups, isVisible) {
    isVisible = isVisible || (() => true);
    const f = itemOf(route, groups); if (!f) return null;
    const ent = entriesOf(f.g, isVisible).find((x) => x.e.id === (f.it.tabOf || f.it.id));
    if (!ent || ent.members.length < 2) return null;
    const cur = String(route).split('/').slice(0, 2).join('/');
    return { entryRoute: routeOf(f.g, ent.e), label: ent.e.menuLabel || ent.e.label, tabs: ent.members.map((m) => ({ route: m.route, label: m.item.label, current: m.route === cur })) };
  }
  window.AIH_NAV = { build, table, redirect, resolve, entryOf, menu, tabsFor, DEFAULT_ROUTE, OLD_HASH, OLD_SUB };
})();
