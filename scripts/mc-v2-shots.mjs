#!/usr/bin/env node
// Mission Control v2 / WP-E: screenshot + page-health script (QA tool, never touches real data).
//   node scripts/mc-v2-shots.mjs --out <dir> [--lang sk|en] [--only 02,03] [--no-390] [--full] [--strict]
// 1) starts dashboard/server.mjs --demo (own throw-away AI_HOUSE_ROOT, AIH_DEMO_SET=concept = the dataset of concept C) on a free port,
// 2) launches its OWN headless Chromium (Playwright from the folder named by env AIH_PW_DIR, else the normal `playwright` module resolution) - it never attaches to a running browser,
// 3) captures screens 02-07 (+ drawer states, live 1024 overlay) at 1440 dark / 1440 light / 1024 dark (+ 390 dark as overflow check only),
// 4) writes PNGs named like the concept shots (0X_1440_dark.png ...) and manifest.json (console errors, CSP violations, horizontal overflow,
//    min computed font size, action status per page) into --out, then stops the server.
// Pixel diffs are meant ONLY between two runs of this script (regression after an approved baseline), not against the hand-placed concept shots (plan 6.2).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const flag = (n) => args.includes('--' + n);
if (flag('help') || !opt('out')) { console.log('usage: node scripts/mc-v2-shots.mjs --out <dir> [--lang sk|en] [--only 02,03,...] [--no-390] [--full] [--strict]'); process.exit(flag('help') ? 0 : 2); }
const OUT = resolve(opt('out')); mkdirSync(OUT, { recursive: true });
const LANG = opt('lang', 'sk'); const ONLY = opt('only') ? opt('only').split(',') : null; const STRICT = flag('strict');
// Playwright: AIH_PW_DIR (a folder with `playwright` in node_modules, or the package folder itself), else the ordinary module resolution from this repo / the current folder. Nothing is installed.
const PW_DIR = process.env.AIH_PW_DIR || '(module resolution)';
let chromium;
try {
  const req = createRequire(import.meta.url); const dir = process.env.AIH_PW_DIR;
  ({ chromium } = dir ? (() => { for (const c of [dir, join(dir, 'node_modules', 'playwright')]) { try { return req(c); } catch { /* next */ } } throw new Error('not found in ' + dir); })() : (() => { try { return req('playwright'); } catch { return createRequire(join(process.cwd(), 'noop.js'))('playwright'); } })());
} catch (e) { console.error('Playwright was not found (' + e.message + '). Set AIH_PW_DIR to a folder that contains it (node_modules/playwright), or run `npm i playwright` outside this repo and point AIH_PW_DIR there.'); process.exit(2); }

// ---- screens (route table of the Control Center: shell.js `#<group>/<view>`, expert mode via ?expert=1) ----
// action: optional click to reach a state; selectors are tried in order, a missing one is recorded as "skipped" (screens may still be mid-change), never a failure of the run.
const SCREENS = [
  { id: '02', name: 'ai-overview', hash: 'ai/prehlad' },
  { id: '03', name: 'ai-org', hash: 'ai/org' },
  { id: '04', name: 'ai-live', hash: 'ai/live' },
  { id: '05', name: 'agent-detail', hash: 'ai/live', action: { label: 'open the backend-developer #1 run node (drawer must open)', sel: ['.mc-node[data-id="run:demo-c-live-be1"]'], verify: '.mc-drawer' } },
  { id: '06', name: 'tovaren', hash: 'tvorba/tovaren' },
  { id: '07', name: 'dizajn', hash: 'tvorba/dizajn' },
];
const EXTRA = [ // [file stem, screen id, width, theme, action]; verify = a selector that must be visible afterwards, otherwise the action counts as failed
  ['03-drawer-open', '03', 1440, 'dark', { label: 'org drawer: click the CEO node', sel: ['.mc-node[data-id="ceo"]', '.mc-node[data-id="adv:cto-advisor"]'], verify: '.mc-drawer' }],
  ['04-drawer-open', '04', 1440, 'dark', { label: 'live drawer: click the backend-developer #1 run node', sel: ['.mc-node[data-id="run:demo-c-live-be1"]'], verify: '.mc-drawer' }],
  ['04-overlay', '04', 1024, 'dark', { label: 'live 1024: open the "interventions" overlay chip', sel: ['button.mc-kc.alarm[aria-controls="ag-rail"]'], verify: '#ag-rail' }],
];
const VIEWS = [[1440, 900, 'dark'], [1440, 900, 'light'], [1024, 768, 'dark']];
if (!flag('no-390')) VIEWS.push([390, 844, 'dark']);

// ---- start the demo server ----
function startServer() {
  const env = { ...process.env, AIH_DEMO_SET: 'concept', AIH_DEMO_LANG: LANG };
  delete env.AI_HOUSE_ROOT; delete env.AI_HOUSE_LIB;
  const child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', '0', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((res, rej) => { let buf = ''; const t = setTimeout(() => { child.kill(); rej(new Error('server did not start: ' + buf)); }, 20000);
    const on = (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); res({ child, port: Number(m[1]) }); } };
    child.stdout.on('data', on); child.stderr.on('data', on); child.on('exit', (c) => { clearTimeout(t); rej(new Error('server exited ' + c + ': ' + buf)); }); });
}

// ---- in-page probes ----
const PROBE = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0; };
  let min = Infinity, minSvg = Infinity, small = 0; const smallSamples = []; let texts = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName) || !vis(el)) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize); if (!(fs > 0)) continue; texts++;
    const inSvg = !!el.closest('svg'); if (inSvg) minSvg = Math.min(minSvg, fs); else min = Math.min(min, fs);
    if (fs < 12 && !inSvg) { small++; if (smallSamples.length < 6) smallSamples.push({ fs, text: n.nodeValue.trim().slice(0, 40), el: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '') }); }
  }
  const de = document.documentElement; const over = de.scrollWidth - de.clientWidth; const offenders = [];
  if (over > 1) for (const el of document.body.querySelectorAll('*')) { const r = el.getBoundingClientRect(); if (r.right > de.clientWidth + 1 && r.width > 0 && vis(el) && offenders.length < 6) offenders.push({ el: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : ''), right: Math.round(r.right) }); }
  return { minFontPx: min === Infinity ? null : min, minFontSvgPx: minSvg === Infinity ? null : minSvg, textNodes: texts, belowTwelve: small, belowTwelveSamples: smallSamples,
    scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, overflowX: over > 1, overflowPx: Math.max(0, over), offenders, scrollHeight: de.scrollHeight, theme: de.getAttribute('data-theme'), csp: window.__aihCsp || [], demoBanner: !!document.querySelector('.demo-banner') };
};

const manifest = { tool: 'scripts/mc-v2-shots.mjs', generated: new Date().toISOString(), dataset: 'AIH_DEMO_SET=concept (synthetic)', lang: LANG, playwright: PW_DIR, note: 'SIMULATION/visual capture - not UAT. Pixel diff only between two runs of this script.', pages: [], summary: {} };
let server, browser;
const stop = async () => { try { await browser?.close(); } catch { /* ignore */ } try { server?.child.kill('SIGTERM'); } catch { /* ignore */ } };
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, async () => { await stop(); process.exit(code); }); // the server and the browser never outlive the script
try {
  server = await startServer(); const BASE = `http://127.0.0.1:${server.port}`;
  browser = await chromium.launch({ headless: true }); // its own browser, never connectOverCDP / an existing profile
  const jobs = [];
  for (const sc of SCREENS) for (const [w, h, theme] of VIEWS) jobs.push({ stem: `${sc.id}_${w}_${theme}`, sc, w, h, theme, action: w < 720 ? null : sc.action }); // 390 px shows the list, not the graph: no node to click
  for (const [stem, id, w, theme, action] of EXTRA) { const sc = SCREENS.find((s) => s.id === id); jobs.push({ stem: `${stem}_${w}_${theme}`, sc, w, h: w === 1024 ? 768 : 900, theme, action }); }
  for (const j of jobs) {
    if (ONLY && !ONLY.includes(j.sc.id)) continue;
    const ctx = await browser.newContext({ viewport: { width: j.w, height: j.h }, reducedMotion: 'reduce', colorScheme: j.theme, locale: LANG === 'sk' ? 'sk-SK' : 'en-GB', timezoneId: 'Europe/Bratislava' });
    await ctx.addInitScript(() => { window.__aihCsp = []; document.addEventListener('securitypolicyviolation', (e) => window.__aihCsp.push({ directive: e.violatedDirective, blocked: String(e.blockedURI).slice(0, 80), src: String(e.sourceFile || '').slice(-60), line: e.lineNumber })); });
    const page = await ctx.newPage(); const consoleErrors = [], pageErrors = [], failedReq = [];
    page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /Content.Security.Policy/i.test(m.text()))) consoleErrors.push({ type: m.type(), text: m.text().slice(0, 300) }); });
    page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 300)));
    page.on('requestfailed', (r) => failedReq.push(r.url().replace(BASE, '') + ' ' + (r.failure()?.errorText || '')));
    const rec = { file: j.stem + '.png', screen: j.sc.id, name: j.sc.name, route: '#' + j.sc.hash, width: j.w, height: j.h, theme: j.theme, action: j.action ? { label: j.action.label, status: 'pending' } : null };
    try {
      await page.goto(`${BASE}/?theme=${j.theme}&expert=1#${j.sc.hash}`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForFunction(() => { const a = document.querySelector('#app'); return a && a.children.length > 0 && !/loading|načítav/i.test(a.textContent.slice(0, 60)); }, null, { timeout: 15000 }).catch(() => { rec.waitNote = 'app container did not settle in 15 s'; });
      await page.waitForTimeout(1500); // ELK layout + paint
      if (j.action) {
        let hit = null;
        for (const sel of j.action.sel) {
          const loc = page.locator(sel).first(); if (!(await loc.count())) continue;
          hit = sel; try { await loc.click({ timeout: 3000 }); } catch (e) { try { await loc.dispatchEvent('click'); } catch (e2) { rec.action.error = String(e2.message).split('\n')[0].slice(0, 120); hit = null; } } // SVG graph nodes: a real click, else the DOM click event
          if (hit) break;
        }
        await page.waitForTimeout(700);
        let effect = true; if (hit && j.action.verify) effect = await page.locator(j.action.verify).first().isVisible().catch(() => false);
        rec.action.status = !hit ? (rec.action.error ? 'click-failed' : 'skipped (selector not found)') : effect ? 'clicked' : 'no-effect (' + j.action.verify + ' not visible)'; rec.action.selector = hit;
      }
      Object.assign(rec, await page.evaluate(PROBE));
      // --full: a fixed sidebar (position: fixed) is only as tall as the viewport in a fullPage shot, so the viewport is grown to the page height first (capped at 6000 px)
      if (flag('full')) { const ph = Math.min(6000, Math.max(j.h, await page.evaluate(() => document.documentElement.scrollHeight))); await page.setViewportSize({ width: j.w, height: ph }); await page.waitForTimeout(500); }
      await page.screenshot({ path: join(OUT, j.stem + '.png'), animations: 'disabled' });
      rec.ok = true;
    } catch (e) { rec.ok = false; rec.error = String(e.message).split('\n')[0].slice(0, 200); }
    rec.consoleErrors = consoleErrors; rec.pageErrors = pageErrors; rec.failedRequests = failedReq;
    manifest.pages.push(rec); await ctx.close();
    console.log(`${rec.ok ? 'ok  ' : 'FAIL'} ${j.stem.padEnd(26)} err=${consoleErrors.length + pageErrors.length} csp=${(rec.csp || []).length} overflowX=${rec.overflowX ? rec.overflowPx + 'px' : 'no'} minFont=${rec.minFontPx ?? '-'}${rec.action ? ' action=' + rec.action.status : ''}`);
  }
  const P = manifest.pages;
  manifest.summary = { pages: P.length, failedToCapture: P.filter((p) => !p.ok).length, withConsoleErrors: P.filter((p) => p.consoleErrors.length || p.pageErrors.length).length, withCspViolations: P.filter((p) => (p.csp || []).length).length,
    withHorizontalOverflow: P.filter((p) => p.overflowX).map((p) => p.file), minFontPx: Math.min(...P.map((p) => p.minFontPx ?? Infinity).filter(Number.isFinite)), actionsSkipped: P.filter((p) => p.action && p.action.status !== 'clicked').map((p) => p.file) };
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('\nsummary ' + JSON.stringify(manifest.summary)); console.log('manifest ' + join(OUT, 'manifest.json'));
  await stop();
  if (STRICT && (manifest.summary.failedToCapture || manifest.summary.withConsoleErrors || manifest.summary.withCspViolations || manifest.summary.withHorizontalOverflow.length || manifest.summary.actionsSkipped.length)) process.exit(1); // a skipped / ineffective action is a failure under --strict
} catch (e) { console.error('mc-v2-shots failed: ' + e.message); await stop(); process.exit(2); }
