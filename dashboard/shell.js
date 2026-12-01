// Shell for the standalone Control Center: theme toggle + mount of the Agents view (no inline scripts - CSP script-src 'self').
(function () {
  'use strict';
  const KEY = 'aih.theme';
  const root = document.documentElement;
  try { const t = localStorage.getItem(KEY); if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t); } catch { /* no storage */ }
  const qt = new URLSearchParams(location.search).get('theme'); if (qt === 'light' || qt === 'dark') root.setAttribute('data-theme', qt);
  const qw = Number(new URLSearchParams(location.search).get('w')); if (qw >= 280 && qw <= 1200) { root.style.width = qw + 'px'; if (qw < 500) root.style.marginLeft = (500 - qw) / 2 + 'px'; } // narrow-width preview (used for screenshots)
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.addEventListener('click', () => {
    const dark = root.getAttribute('data-theme') === 'dark' || (!root.hasAttribute('data-theme') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = dark ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem(KEY, next); } catch { /* no storage */ }
  });
  if (window.AIH_LANG === 'sk') document.documentElement.lang = 'sk';
  // static texts of index.html: data-i18n (text), data-i18n-aria (aria-label), the page title
  const D = window.AIH_I18N || {}, TR = (s) => (Object.hasOwn(D, s) && D[s]) || s;
  document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = TR(n.getAttribute('data-i18n')); });
  document.querySelectorAll('[data-i18n-aria]').forEach((n) => { n.setAttribute('aria-label', TR(n.getAttribute('data-i18n-aria'))); });
  document.title = TR(document.title);
  const demo = document.querySelector('.demo-banner'); if (demo) demo.textContent = TR(demo.textContent);
  const app = document.getElementById('app');
  if (app && typeof window.viewAgenti === 'function') app.replaceChildren(...window.viewAgenti());
})();
