// Mission Control icon set: Lucide-style outline icons (24 grid, stroke 1.75), inline SVG, no CDN, no npm dependency.
// Most shapes are hand-drawn for this project; some follow the public Lucide / Feather icon designs (e.g. activity, bell, clock, search, sun, moon,
// folder, layers). Both upstream licences are reproduced here as required:
//
// Lucide - ISC License
//   Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.
//   Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this
//   permission notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES
//   OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF
//   USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
//
// Feather - MIT License
//   Copyright (c) 2013-2017 Cole Bemis
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software
//   without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies
//   or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
//   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
//   WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// API: AIH_ICON(name, className?) -> <svg class="ic ..." aria-hidden="true"> (built with DOMParser from the constant strings below - never from data).
(function () {
  'use strict';
  const P = {
    "dash": "<rect x=\"3\" y=\"3\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"5\" rx=\"1\"/><rect x=\"14\" y=\"12\" width=\"7\" height=\"9\" rx=\"1\"/><rect x=\"3\" y=\"16\" width=\"7\" height=\"5\" rx=\"1\"/>",
    "todo": "<rect x=\"3\" y=\"5\" width=\"6\" height=\"6\" rx=\"1\"/><path d=\"m3 17 2 2 4-4\"/><path d=\"M13 6h8M13 12h8M13 18h8\"/>",
    "cal": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M16 2v4M8 2v4M3 10h18\"/>",
    "grid": "<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/>",
    "hist": "<path d=\"M3 12a9 9 0 1 0 3-6.7L3 8\"/><path d=\"M3 3v5h5\"/><path d=\"M12 7v5l4 2\"/>",
    "link": "<path d=\"M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7\"/><path d=\"M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7\"/>",
    "act": "<path d=\"M22 12h-4l-3 9L9 3l-3 9H2\"/>",
    "net": "<rect x=\"9\" y=\"2\" width=\"6\" height=\"6\" rx=\"1\"/><rect x=\"2\" y=\"16\" width=\"6\" height=\"6\" rx=\"1\"/><rect x=\"16\" y=\"16\" width=\"6\" height=\"6\" rx=\"1\"/><path d=\"M12 8v4M5 16v-4h14v4\"/>",
    "users": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8\"/>",
    "tasks": "<path d=\"m9 11 3 3L22 4\"/><path d=\"M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11\"/>",
    "term": "<path d=\"m4 17 6-6-6-6\"/><path d=\"M12 19h8\"/>",
    "shield": "<path d=\"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z\"/>",
    "okc": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m9 12 2 2 4-4\"/>",
    "fact": "<path d=\"M2 21h20V9l-7 4V9l-7 4V3H2z\"/>",
    "layers": "<path d=\"m12 2 10 5-10 5L2 7z\"/><path d=\"m2 17 10 5 10-5\"/><path d=\"m2 12 10 5 10-5\"/>",
    "bars": "<path d=\"M3 3v18h18\"/><path d=\"M8 17V9M13 17V5M18 17v-6\"/>",
    "coin": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M14.5 9a3 3 0 0 0-5 1.5c0 3 5 1.5 5 4.5a3 3 0 0 1-5 1.5M12 6v2M12 16v2\"/>",
    "clock": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6l4 2\"/>",
    "target": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><circle cx=\"12\" cy=\"12\" r=\"6\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/>",
    "branch": "<circle cx=\"6\" cy=\"5\" r=\"2\"/><circle cx=\"6\" cy=\"19\" r=\"2\"/><circle cx=\"18\" cy=\"9\" r=\"2\"/><path d=\"M6 7v10M18 11c0 4-6 3-12 6\"/>",
    "bot": "<rect x=\"4\" y=\"8\" width=\"16\" height=\"12\" rx=\"2\"/><path d=\"M12 8V4M9 14v1M15 14v1\"/><circle cx=\"12\" cy=\"3\" r=\"1\"/>",
    "set": "<path d=\"M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12\"/><circle cx=\"16\" cy=\"6\" r=\"2\"/><circle cx=\"10\" cy=\"12\" r=\"2\"/><circle cx=\"18\" cy=\"18\" r=\"2\"/>",
    "bulb": "<path d=\"M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2z\"/>",
    "search": "<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"m21 21-4.3-4.3\"/>",
    "bell": "<path d=\"M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9\"/><path d=\"M10 21a2 2 0 0 0 4 0\"/>",
    "sun": "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/>",
    "moon": "<path d=\"M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z\"/>",
    "down": "<path d=\"m6 9 6 6 6-6\"/>",
    "right": "<path d=\"m9 6 6 6-6 6\"/>",
    "x": "<path d=\"M18 6 6 18M6 6l12 12\"/>",
    "menu": "<path d=\"M4 6h16M4 12h16M4 18h16\"/>",
    "panel": "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M9 3v18\"/>",
    "folder": "<path d=\"M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.6 3.9A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z\"/>",
    "warn": "<path d=\"M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z\"/><path d=\"M12 9v4M12 17h.01\"/>",
    "xc": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m15 9-6 6M9 9l6 6\"/>",
    "pause": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M10 15V9M14 15V9\"/>",
    "load": "<path d=\"M21 12a9 9 0 1 1-6.2-8.6\"/>",
    "info": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4M12 8h.01\"/>",
    "pkg": "<path d=\"m7.5 4.3 9 5.2M21 8v8l-9 5-9-5V8l9-5z\"/><path d=\"m3.3 7 8.7 5 8.7-5M12 22V12\"/>",
    "phone": "<rect x=\"5\" y=\"2\" width=\"14\" height=\"20\" rx=\"2\"/><path d=\"M12 18h.01\"/>",
    "mon": "<rect x=\"2\" y=\"3\" width=\"20\" height=\"14\" rx=\"2\"/><path d=\"M8 21h8M12 17v4\"/>",
    "dl": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3\"/>",
    "file": "<path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><path d=\"M14 2v6h6\"/>",
    "up": "<path d=\"m5 12 7-7 7 7M12 19V5\"/>",
    "dn": "<path d=\"m19 12-7 7-7-7M12 5v14\"/>",
    "play": "<path d=\"m6 4 14 8-14 8z\"/>",
    "cpu": "<rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"2\"/><rect x=\"9\" y=\"9\" width=\"6\" height=\"6\"/><path d=\"M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3\"/>",
    "refresh": "<path d=\"M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5\"/>",
    "plus": "<path d=\"M12 5v14M5 12h14\"/>",
    "cmp": "<path d=\"M12 3v18M16 8l4 4-4 4M8 8l-4 4 4 4\"/>",
    "img": "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/><path d=\"m21 15-5-5L5 21\"/>",
    "dots": "<circle cx=\"5\" cy=\"12\" r=\"1\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/>",
    "circ": "<circle cx=\"12\" cy=\"12\" r=\"9\"/>",
    "check": "<path d=\"M20 6 9 17l-5-5\"/>",
    "list": "<path d=\"M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01\"/>",
    "pauseb": "<rect x=\"6\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/><rect x=\"14\" y=\"4\" width=\"4\" height=\"16\" rx=\"1\"/>",
    "left": "<path d=\"m15 6-6 6 6 6\"/>",
    "hex": "<path d=\"M12 2 21 7v10l-9 5-9-5V7z\"/>",
    "full": "<path d=\"M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3\"/>",
    "fit": "<path d=\"M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7\"/>",
    "minimap": "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><rect x=\"12\" y=\"12\" width=\"6\" height=\"6\" rx=\"1\"/>",
    "gate": "<path d=\"M5 21V4M5 4h13l-3 4.5L18 13H5\"/>",
    "minus": "<path d=\"M5 12h14\"/>",
    "arrowr": "<path d=\"M5 12h14M12 5l7 7-7 7\"/>",
  };
  const NS = 'http://www.w3.org/2000/svg';
  const cache = {};
  function parts(name) {
    if (cache[name]) return cache[name];
    const src = Object.hasOwn(P, name) ? P[name] : P.circ;
    const doc = new DOMParser().parseFromString('<svg xmlns="' + NS + '">' + src + '</svg>', 'image/svg+xml');
    return (cache[name] = [...doc.documentElement.childNodes]);
  }
  function icon(name, cls) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : '')); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    for (const n of parts(name)) s.appendChild(document.importNode(n, true));
    return s;
  }
  window.AIH_ICON = icon;
  window.AIH_ICON_NAMES = Object.keys(P);

  // E5 r2 #8: ONE button component - every text action button (.btn / .mc-btn) gets an icon (chosen by its label; a neutral arrow when unknown), added once, no innerHTML.
  const D = window.AIH_I18N || {}, TT = (x) => (Object.hasOwn(D, x) && D[x]) || x;
  const BI = {}; for (const [en, ic] of [['Refresh', 'refresh'], ['Approve', 'okc'], ['Reject', 'xc'], ['Other', 'dots'], ['Rate', 'check'], ['Record', 'plus'], ['Save', 'check'], ['Save settings', 'check'], ['Save weights', 'check'], ['Add task', 'plus'], ['Acknowledge', 'check'], ['Acknowledge all', 'checklist'],
    ['Cancel', 'x'], ['Close', 'x'], ['Hide', 'x'], ['Confirm', 'check'], ['Change', 'set'], ['Disable', 'pause'], ['Enable', 'play'], ['Export configuration', 'dl'], ['Try again', 'refresh'], ['Open approvals', 'shield'], ['Show the findings', 'list'], ['Open the preview', 'img'],
    ['Time savings', 'clock'], ['Start rendering', 'play'], ['Stop rendering', 'pause'], ['Pause', 'pause'], ['Resume', 'play'], ['Restore', 'hist']]) BI[TT(en)] = ic;
  function iconify(root) {
    for (const b of (root || document).querySelectorAll('button.btn, button.mc-btn, a.btn, a.mc-btn')) {
      if (b.querySelector('svg, i, .ic') || b.closest('.mc-seg, .seg, .tabs')) continue;
      const txt = (b.textContent || '').trim(); if (!txt) continue;
      // E5 r4 B2: no default arrow for symbol/number labels (zoom buttons) and anything inside a zoom group; a known label or .pri still gets its icon
      const known = BI[txt] || (/^(Preview|Náhľad)\b/.test(txt) ? 'img' : b.classList.contains('pri') ? 'check' : null);
      if (!known && (!/\p{L}{3,}/u.test(txt) || b.closest('.ag-zoom, [class*="zoom"]'))) continue;
      b.insertBefore(icon(known || 'right', 'sm'), b.firstChild);
    }
    labelCells(root || document);
  }
  // E5 r4 B1/B3: every dashboard data table gets data-label on its cells so CSS can turn it into stacked cards under 720 px (one generic fallback, see mc.css).
  function labelCells(root) {
    for (const t of root.querySelectorAll('.mc-tbl, .ag-table table, .tablewrap table')) {
      if (t.dataset.mcl === String(t.rows.length)) continue;
      const heads = [...(t.tHead ? t.tHead.rows[0].cells : [])].map((c) => (c.textContent || '').trim());
      if (!heads.length) continue;
      t.classList.add('mc-cardable'); t.dataset.mcl = String(t.rows.length);
      for (const tr of t.tBodies[0] ? t.tBodies[0].rows : []) [...tr.cells].forEach((td, i) => { if (heads[i] && td.getAttribute('data-label') !== heads[i]) td.setAttribute('data-label', heads[i]); });
    }
  }
  window.AIH_ICONIFY = iconify;
  let q = 0; const kick = () => { if (q) return; q = requestAnimationFrame(() => { q = 0; iconify(document); }); };
  const start = () => { iconify(document); new MutationObserver(kick).observe(document.body, { childList: true, subtree: true }); };
  if (typeof MutationObserver !== 'undefined' && document.querySelectorAll) { if (document.body) start(); else document.addEventListener('DOMContentLoaded', start); }
})();
