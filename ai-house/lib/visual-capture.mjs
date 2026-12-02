// AI Software House - visual capture, browser checks, pixel diff and baselines (Extension 5, phase V; plan 3.1, 3.2, 3.4, 3.7, 3.8, 3.14). Used by design-cli.mjs.
// ZERO new dependencies: Playwright and Chrome are OPTIONAL external tools found at run time (AIH_PLAYWRIGHT_PATH / PLAYWRIGHT env, config.visual.playwrightPath, the product's
// node_modules, or a Chrome / Chromium / Edge binary for plain screenshots). Nothing is ever installed. No browser => a VisualError with blocked:true (BLOCKED, never PASS).
// SECURITY (plan 3.14): only http(s)://127.0.0.1 | localhost | [::1] URLs, or file:// inside the product folder. Every other request of the page is aborted (route guard); a redirect
// off loopback is refused. Fixed temporary profile (Playwright default: a fresh incognito context), timeouts, the browser is always closed/killed.
// RESIDUAL RISKS (SEC-N1): provenance is SELF-ASSERTED by the process that calls the capture runner (tool, fixture name, url): the store cannot prove that a PNG really came from a
// browser, and the fixture name is declared, not verified. Scoring is SCOPED: every browser check row carries the URL it ran on, the scorer keeps the latest run per (id, URL) and the
// WORST status across URLs counts, so a later pass / na / notrun on one URL never hides an earlier fail on another.
// Writer matrix (plan 3.2): `screenshot` only from captureScreen (-> preview.captureArtifactAdd), `diff` + `visual.test` from visualDiff, `a11y.run` / `visual.test` (scope
// responsive|interaction) from runBrowserCheck, the baseline APPROVAL request from baselineRequest; `visual.baseline.set` is written by the Control Center after the owner decides.
import { readFileSync, lstatSync, realpathSync, mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as S from './factory-store.mjs';
import * as P from './preview.mjs';
import * as M from './manage.mjs';
import * as PNG from './png-diff.mjs';
import { computeRev } from './rev.mjs';
import { redactNote } from './redact.mjs';
import { isInside, taskkillArgs, taskkillPath } from './platform.mjs';
import { resolveBinary, loadProbes } from './env-probe.mjs';

const TOOL_CAPTURE = 'house.mjs visual capture';
const TOOL_DIFF = 'house.mjs visual diff';
const DEFAULT_LOCALE = 'en-US'; const UNMEASURED_SCOPE = 'diff:unmeasured';
const emit = (type, meta) => S.emitEvent(type, meta);

export class VisualError extends Error {
  constructor(code, message, vars = {}, { blocked = false } = {}) { super(message); this.name = 'VisualError'; this.code = code; this.vars = vars; this.blocked = blocked; }
}
const verr = (code, message, vars, o) => new VisualError(code, message, vars, o);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
import { createHash } from 'node:crypto';
const shaOf = (b) => createHash('sha256').update(b).digest('hex');

// ---------------------------------------------------------------- inputs
export const NAMED_VIEWPORTS = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1280, height: 800 } };
export const DEFAULT_WIDTHS = [390, 820, 1280];
export const THEME_NAMES = ['light', 'dark'];
const FRAME_OF = (w) => (w < 600 ? 'phone' : w < 1024 ? 'tablet' : 'desktop');
const SCREEN_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const FIXTURE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,59}$/;
const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
const STATE_RE = /^[a-z0-9][a-z0-9-]{0,29}$/;
const ATTR_RE = /^data-[a-z0-9-]{1,30}$/;
const FIXED_TIME = Date.UTC(2026, 0, 15, 10, 0, 0);
export const MAX_CAPTURE_HEIGHT = 4000; export const MAX_VIEWPORTS = 6; export const MAX_URLS = 6;

// "390,820,1280" | "phone,desktop" -> [{ width, height, frame }]
export function parseViewports(v, def = DEFAULT_WIDTHS) {
  const items = v == null || v === '' ? def : (Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  const out = []; const seen = new Set();
  for (const it of items) {
    let w; let h;
    if (Object.hasOwn(NAMED_VIEWPORTS, it)) ({ width: w, height: h } = NAMED_VIEWPORTS[it]);
    else if (/^\d{3,4}$/.test(String(it))) { w = Number(it); h = w <= 500 ? 844 : w <= 900 ? 1180 : 800; if (w < 280 || w > 3840) throw verr('VISUAL_BAD_VIEWPORT', 'a viewport width must be between 280 and 3840 px', { value: String(it) }); }
    else throw verr('VISUAL_BAD_VIEWPORT', 'a viewport is phone, tablet, desktop or a width in px', { value: String(it).slice(0, 12) });
    if (!seen.has(w)) { seen.add(w); out.push({ width: w, height: h, frame: FRAME_OF(w) }); }
  }
  if (!out.length || out.length > MAX_VIEWPORTS) throw verr('VISUAL_BAD_VIEWPORT', `give 1 to ${MAX_VIEWPORTS} viewports`, {});
  return out;
}
export function parseThemes(v, def = THEME_NAMES) {
  const a = v == null || v === '' ? def : [...new Set((Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  if (!a.length || a.some((x) => !THEME_NAMES.includes(x))) throw verr('VISUAL_BAD_THEME', 'themes are light and/or dark', { value: String(v).slice(0, 20) });
  return a;
}

// ---------------------------------------------------------------- URL safety (SSRF): loopback or a file inside the product folder
// token-like path segments (long random / hex strings) are masked in everything that is stored
export const maskPath = (p) => String(p).split('/').map((seg) => (/^[A-Za-z0-9_-]{20,}$/.test(seg) || /^[a-f0-9]{16,}$/i.test(seg) ? '…' : seg)).join('/');
export const isLoopbackHost = (host) => { const h = String(host).toLowerCase(); return h === '127.0.0.1' || h === 'localhost' || h === '[::1]'; };
// -> { href, kind: 'http'|'file', display, port? } or throws VisualError VISUAL_URL_REFUSED
export function validateCaptureUrl(input, { productRoot } = {}) {
  const raw = String(input ?? '').trim();
  const refuse = (why) => verr('VISUAL_URL_REFUSED', 'only http://127.0.0.1, http://localhost or http://[::1] (any port) and files inside the product folder can be captured', { why, url: raw.replace(/[\u0000-\u001f]/g, '').slice(0, 60) });
  if (!raw || raw.length > 2000 || /[\u0000- \u007f"<>\\^`{|}]/.test(raw.replace(/\\/g, '/').replace(/^file:\/\/\/[A-Za-z]:\//, 'file:///'))) throw refuse('invalid-characters');
  let u; try { u = new URL(raw); } catch { throw refuse('not-a-url'); }
  if (u.protocol === 'http:' || u.protocol === 'https:') {
    if (u.username || u.password) throw refuse('credentials-in-url');
    if (!isLoopbackHost(u.hostname)) throw refuse('not-loopback');
    return { href: u.href, kind: 'http', display: u.origin + maskPath(u.pathname) + (u.search ? '?…' : ''), port: u.port || null, portNum: u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80) };
  }
  if (u.protocol === 'file:') {
    if (u.host && u.host !== 'localhost') throw refuse('file-host');
    if (!productRoot) throw refuse('file-needs-product');
    let p; try { p = fileURLToPath(u); } catch { throw refuse('bad-file-url'); }
    let real; try { real = realpathSync.native(p); } catch { throw refuse('file-missing'); }
    let st; try { st = lstatSync(real); } catch { throw refuse('file-missing'); }
    const base = (() => { try { return realpathSync.native(productRoot); } catch { return productRoot; } })();
    if (!st.isFile() || !isInside(base, real)) throw refuse('file-outside-product');
    const rel = real.slice(base.length).replace(/\\/g, '/').replace(/^\/+/, '');
    return { href: pathToFileURL(real).href, kind: 'file', display: 'file:///' + rel, base };
  }
  throw refuse('scheme');
}
// does the page may fetch this URL? (route guard) - data/blob/about always; http(s)/ws(s) loopback only; file only inside `fileBase` when the page itself is a file
export function requestAllowed(urlStr, { fileBase } = {}) {
  let u; try { u = new URL(urlStr); } catch { return false; }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return true;
  if (['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return !u.username && !u.password && isLoopbackHost(u.hostname);
  if (u.protocol === 'file:' && fileBase) { try { const p = realpathSync.native(fileURLToPath(u)); return isInside(fileBase, p); } catch { return false; } }
  return false;
}

// ---------------------------------------------------------------- tool detection (nothing is installed, nothing runs except `--version` of a found browser)
const PW_PACKAGES = new Set(['playwright', 'playwright-core', '@playwright/test']);
const readJson = (f, d = null) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
function pwDirOk(dir) {
  try {
    if (!isAbsolute(dir)) return null; const real = realpathSync.native(dir); const st = lstatSync(real); if (!st.isDirectory()) return null;
    const pj = readJson(join(real, 'package.json')); if (!pj || !PW_PACKAGES.has(pj.name) || typeof pj.version !== 'string' || !/^[0-9][\w.+-]{0,40}$/.test(pj.version)) return null;
    return { dir: real, version: pj.version, pkg: pj.name };
  } catch { return null; }
}
// a configured path may be the package folder, the node_modules folder, or the folder that holds node_modules
export function findPlaywrightPackage(p) {
  if (typeof p !== 'string' || !p) return null;
  for (const c of [p, join(p, 'playwright'), join(p, 'node_modules', 'playwright'), join(p, 'playwright-core'), join(p, 'node_modules', 'playwright-core'), join(p, '@playwright', 'test'), join(p, 'node_modules', '@playwright', 'test')]) { const r = pwDirOk(c); if (r) return r; }
  return null;
}
const CHROME_APPS = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  win32: (env) => [env.ProgramFiles && join(env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'), env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'), env.ProgramFiles && join(env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe')].filter(Boolean),
  linux: [],
};
const CHROME_BINS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome'];
function chromeVersion(bin) {
  try { const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 8000, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], cwd: tmpdir() }); if (r.status !== 0) return null; const m = /([0-9]+(?:\.[0-9]+)+)/.exec(r.stdout || ''); return m ? m[1] : null; } catch { return null; }
}
export function configOf() { return readJson(join(S.aihRoot(), 'config.json'), {}) || {}; }
// -> { playwright: { found, dir?, version?, source? }, chrome: { found, path?, version? }, installHint }
export function detectTools({ env = process.env, productRoot, platform = process.platform, chromeOverride } = {}) {
  let pw = { found: false };
  const cfg = configOf().visual || {};
  const cands = [['env AIH_PLAYWRIGHT_PATH', env.AIH_PLAYWRIGHT_PATH], ['env PLAYWRIGHT', env.PLAYWRIGHT], ['config visual.playwrightPath', cfg.playwrightPath], ['product node_modules', productRoot && join(productRoot, 'node_modules')]];
  for (const [source, p] of cands) { const r = findPlaywrightPackage(p); if (r) { pw = { found: true, ...r, source }; break; } }
  let chrome = { found: false };
  if (chromeOverride !== undefined) chrome = chromeOverride;
  else if (env.AIH_CHROME_PATH === 'off') chrome = { found: false, reason: 'disabled' }; // AIH_CHROME_PATH=off: never look for Chrome (tests, CI)
  else {
    const envBin = env.AIH_CHROME_PATH && isAbsolute(env.AIH_CHROME_PATH) && existsSync(env.AIH_CHROME_PATH) ? env.AIH_CHROME_PATH : null;
    const apps = platform === 'win32' ? CHROME_APPS.win32(env) : CHROME_APPS[platform] || [];
    const fixed = [envBin, ...apps].filter(Boolean).find((f) => { try { return statSync(f).isFile(); } catch { return false; } });
    let path = fixed || null;
    if (!path) for (const b of CHROME_BINS) { const r = resolveBinary(b, { env, platform, productRoots: [productRoot].filter(Boolean), tmpDirs: [tmpdir()] }); if (r.path) { path = r.path; break; } }
    if (path) { const v = chromeVersion(path); chrome = v ? { found: true, path, version: v } : { found: false, reason: 'not-runnable' }; }
  }
  return { playwright: pw, chrome, installHint: installHint(platform) };
}
export function installHint(platform = process.platform) {
  const h = (() => { try { return loadProbes().probes.playwright.hint; } catch { return null; } })();
  const cmd = (h && h.command && (h.command[platform] || h.command.linux)) || 'npm install --save-dev @playwright/test';
  return `${cmd} && npx playwright install chromium   (or set AIH_PLAYWRIGHT_PATH to an existing Playwright folder)`;
}
function requirePlaywright(det) {
  const { dir } = det.playwright; const req = createRequire(join(dir, 'package.json'));
  let mod; try { mod = req(dir); } catch (e) { throw verr('VISUAL_NO_BROWSER', 'Playwright was found but cannot be loaded', { reason: String(e.code || e.message).slice(0, 60) }, { blocked: true }); }
  const chromium = mod.chromium || (mod.default && mod.default.chromium);
  if (!chromium) throw verr('VISUAL_NO_BROWSER', 'the Playwright package has no chromium', {}, { blocked: true });
  return { chromium, version: det.playwright.version };
}

// ---------------------------------------------------------------- a browser session (Playwright). `opts.playwright` = { chromium, version } injects a fake (tests)
async function launch(opts, det) {
  const pw = opts.playwright || (det.playwright.found ? requirePlaywright(det) : null);
  if (!pw) return null;
  let browser;
  try { browser = await pw.chromium.launch({ headless: true, timeout: 30000, chromiumSandbox: true, proxy: { server: 'http://127.0.0.1:9', bypass: 'localhost,127.0.0.1,[::1]' }, /* Playwright forces loopback THROUGH a proxy unless bypass is given; all other hosts go to a dead port */ ...(opts.executablePath ? { executablePath: opts.executablePath } : {}) }); }
  catch (e) { const m = String(e && e.message || e); throw verr('VISUAL_NO_BROWSER', 'Playwright is present but its browser cannot start', { reason: /Executable doesn't exist|install/i.test(m) ? 'browser-not-installed' : m.slice(0, 80).replace(/\s+/g, ' ') }, { blocked: true }); }
  let bv = ''; try { bv = String(await browser.version()); } catch { /* unknown */ }
  return { browser, tool: 'playwright', toolVersion: pw.version || 'unknown', browserName: 'chromium ' + bv };
}
async function closeBrowser(b) {
  if (!b) return;
  let t; try { await Promise.race([b.close(), new Promise((r) => { t = setTimeout(r, 8000); })]); } catch { /* ignore */ } finally { clearTimeout(t); }
  try { const pr = typeof b.process === 'function' ? b.process() : null; if (pr && pr.exitCode === null && typeof pr.kill === 'function') pr.kill('SIGKILL'); } catch { /* ignore */ }
}
const withDeadline = (p, ms, code) => { let t; const dl = new Promise((_, rej) => { t = setTimeout(() => rej(verr(code, 'the browser run took too long and was stopped', { seconds: Math.round(ms / 1000) })), ms); }); return Promise.race([p, dl]).finally(() => clearTimeout(t)); };

// one page under the route guard. -> { page, ctx, errors: {console[], page[], failed[]}, blocked: Set(hosts), requests: {n}, close() }
async function openPage(browser, { viewport, theme, locale, reducedMotion = true, fileBase, themeAttr, timeoutMs }) {
  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: reducedMotion ? 'reduce' : 'no-preference', locale, timezoneId: 'UTC', serviceWorkers: 'block', acceptDownloads: false, permissions: [] });
  const state = { console: [], page: [], failed: [], blocked: new Set(), requests: 0, dialogs: 0 };
  // WebSockets and anything the route handler cannot see: non-loopback sockets are closed (the dead proxy of launch() is the second line of defence)
  if (typeof ctx.routeWebSocket === 'function') { try { await ctx.routeWebSocket(/.*/, (ws) => { if (requestAllowed(ws.url(), { fileBase })) { try { ws.connectToServer(); } catch { /* ignore */ } } else { state.blocked.add('websocket'); try { ws.close(); } catch { /* ignore */ } } }); } catch { /* older Playwright */ } }
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (requestAllowed(u, { fileBase })) { state.requests++; return route.continue(); }
    try { state.blocked.add(new URL(u).host || new URL(u).protocol); } catch { state.blocked.add('invalid'); }
    return route.abort('blockedbyclient');
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(timeoutMs);
  page.on('console', (m) => { if (m.type() === 'error') { let loc = ''; try { loc = m.location().url || ''; } catch { /* none */ } if (!/\/favicon\.ico(?:$|\?)/.test(loc)) state.console.push(redactNote(m.text(), 160)); } });
  page.on('pageerror', (e) => state.page.push(redactNote(String(e && e.message || e), 160)));
  page.on('requestfailed', (r) => { const u = r.url(); if (requestAllowed(u, { fileBase }) && !/\/favicon\.ico(?:$|\?)/.test(u)) state.failed.push((r.failure() && r.failure().errorText || 'failed').slice(0, 40)); });
  page.on('dialog', (d) => { state.dialogs++; d.dismiss().catch(() => {}); });
  let clock = 'unfixed'; try { if (page.clock && typeof page.clock.setFixedTime === 'function') { await page.clock.setFixedTime(FIXED_TIME); clock = 'fixed'; } } catch { /* older Playwright */ }
  return { page, ctx, state, clock, themeAttr, theme, async close() { try { await ctx.close(); } catch { /* ignore */ } } };
}
async function loadInto(pg, url, { timeoutMs }) {
  try { await pg.page.goto(url.href, { waitUntil: 'load', timeout: timeoutMs }); }
  catch (e) {
    if (pg.state.blocked.size) throw verr('VISUAL_URL_REFUSED', 'the page tried to leave loopback (a redirect or a request to another host was aborted)', { why: 'redirect-or-request-off-loopback', url: [...pg.state.blocked][0].slice(0, 40) });
    throw verr('VISUAL_LOAD_FAILED', 'the page did not load', { reason: String(e && e.message || e).split('\n')[0].slice(0, 100), url: url.display });
  }
  if (!requestAllowed(pg.page.url(), { fileBase: url.base })) throw verr('VISUAL_URL_REFUSED', 'the page ended on a host that is not loopback', { why: 'redirect-off-loopback', url: '' });
  if (pg.themeAttr) await pg.page.evaluate(([a, t]) => { document.documentElement.setAttribute(a, t); }, [pg.themeAttr, pg.theme]);
  try { await pg.page.evaluate(() => (document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true)); } catch { /* fonts API missing */ }
  await sleep(150);
}
const fixtureOf = (o) => { const f = String(o.fixture ?? '').trim(); if (!FIXTURE_RE.test(f)) throw verr('VISUAL_FIXTURE_REQUIRED', '--fixture <name> is required: declare which synthetic data the page shows (declared, not verified)', {}); return f; };
const optsCommon = (o) => {
  const locale = o.locale || DEFAULT_LOCALE; if (!LOCALE_RE.test(locale)) throw verr('VISUAL_BAD_OPTION', 'invalid locale', { field: 'locale' });
  const themeAttr = o.themeAttr || null; if (themeAttr && !ATTR_RE.test(themeAttr)) throw verr('VISUAL_BAD_OPTION', 'the theme attribute must look like data-theme', { field: 'theme-attr' });
  const timeoutSec = o.timeout == null || o.timeout === '' ? 30 : Number(o.timeout); if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 300) throw verr('VISUAL_BAD_OPTION', 'the timeout is 1 to 300 seconds', { field: 'timeout' });
  return { locale, themeAttr, timeoutMs: timeoutSec * 1000 };
};
const liveDashboardPorts = () => { const c = configOf(); return new Set([4510, 4520, Number(c.dashboardPort), Number(c.dashboard && c.dashboard.port)].filter((x) => Number.isInteger(x) && x > 0)); };
const urlsOf = (product, v, { max = MAX_URLS, allowPort = false } = {}) => {
  const list = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => x.trim()).filter(Boolean); if (!list.length) throw verr('VISUAL_URL_REQUIRED', '--url is required', {});
  if (list.length > max) throw verr('VISUAL_BAD_OPTION', `at most ${max} URLs`, { field: 'url' });
  const live = liveDashboardPorts();
  return list.map((x) => { const u = validateCaptureUrl(x, { productRoot: baseOf(product) }); if (u.kind === 'http' && live.has(u.portNum) && !allowPort) throw verr('VISUAL_LIVE_PORT', 'this port is the live Control Center / Prehled: capturing it would photograph real data. Use a demo or fixture instance, or let the owner pass --allow-port', { port: u.portNum }); return u; });
};
const baseOf = (product) => (product.productPath === '.' ? product.root : join(product.root, ...product.productPath.split('/')));
const blockedNoBrowser = (det) => verr('VISUAL_NO_BROWSER', 'no browser is available', { reason: 'Playwright and Chrome were not found', hint: det.installHint }, { blocked: true });

// ================================================================ CAPTURE
// Chrome/Edge CLI fallback: one plain PNG, static pages (a loopback server also works). Themes through --blink-settings (ASSUMPTION: Chromium honours preferredColorScheme), non-local DNS blocked.
async function chromeCliShot(chrome, url, { viewport, theme, timeoutMs }) {
  if (url.kind === 'file') throw verr('VISUAL_FILE_NEEDS_PLAYWRIGHT', 'a file:// capture needs Playwright (plain Chrome has no request guard)', { hint: installHint() }, { blocked: true });
  const prof = mkdtempSync(join(tmpdir(), 'aih-chrome-')); const out = join(prof, 'shot.png');
  const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--force-device-scale-factor=1', `--user-data-dir=${join(prof, 'profile')}`,
    `--window-size=${viewport.width},${viewport.height}`, `--blink-settings=preferredColorScheme=${theme === 'dark' ? 1 : 0}`, '--proxy-server=http://127.0.0.1:9', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost', `--screenshot=${out}`, '--virtual-time-budget=4000', url.href];
  const child = spawn(chrome.path, args, { stdio: 'ignore', shell: false, windowsHide: true, detached: process.platform !== 'win32', cwd: prof });
  let timer;
  const killTree = () => { try { if (process.platform === 'win32') spawnSync(taskkillPath(), taskkillArgs(child.pid), { stdio: 'ignore', windowsHide: true, timeout: 5000 }); else process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } };
  try {
    await new Promise((resolve, reject) => { timer = setTimeout(() => { killTree(); reject(verr('VISUAL_TIMEOUT', 'the browser run took too long and was stopped', { seconds: Math.round(timeoutMs / 1000) })); }, timeoutMs + 10000); child.on('exit', () => resolve()); child.on('error', (e) => reject(verr('VISUAL_NO_BROWSER', 'the browser cannot start', { reason: String(e.code || e.message).slice(0, 40) }, { blocked: true }))); });
    let buf; try { buf = readFileSync(out); } catch { throw verr('VISUAL_CAPTURE_FAILED', 'the browser produced no screenshot', {}); }
    return buf;
  } finally { clearTimeout(timer); killTree(); try { rmSync(prof, { recursive: true, force: true }); } catch { /* ignore */ } }
}

// newer = the later capture run (capturedAt, then the numeric id as the tie-break) - NOT simply the highest id
const newerOf = (a, b) => { const ta = String(a.capture && a.capture.capturedAt || ''); const tb = String(b.capture && b.capture.capturedAt || ''); return ta !== tb ? ta > tb : Number(String(a.id).slice(2)) > Number(String(b.id).slice(2)); };
// store one PNG as a screenshot artifact. -> { manifest, deduped }
function storeScreenshot(product, buf, { screen, url, viewport, theme, locale, state, fixture, rev, tool, toolVersion, browser, dpr = 1, clock, themeAttr, mode }) {
  let img = null; try { img = PNG.decodePng(buf); } catch (e) { if (!(e instanceof PNG.PngError) || e.code !== 'PNG_UNSUPPORTED') throw verr('VISUAL_CAPTURE_FAILED', 'the browser produced an unreadable picture', { reason: e.message }); }
  if (img && PNG.isBlank(img)) throw verr('VISUAL_BLANK', 'the capture is blank (one colour only): the page did not render', { screen, theme, width: viewport.width });
  const bm = /(?:chromium|chrome|edge|chrome\/)?\s*([0-9]+)\./i.exec(browser || ''); const browserMajor = bm ? Number(bm[1]) : null;
  // provenance: the recorded size is the size of the PNG that was really stored (decoded), never the requested viewport (a clip can be trimmed by the browser)
  const vpRec = img ? { width: img.width, height: img.height } : { width: viewport.width, height: viewport.height };
  const capture = { tool: TOOL_CAPTURE, engine: tool, toolVersion, browser, url: url.display, viewport: vpRec, ...(img ? { image: { width: img.width, height: img.height } } : {}), requestedViewport: { width: viewport.width, height: viewport.height }, dpr, theme, locale, state, fixture, rev: rev ?? null, capturedAt: new Date().toISOString(),
    env: { os: process.platform, browserMajor }, clock: clock || 'unfixed', mode: mode || 'playwright', ...(themeAttr ? { themeAttr } : {}), fixtureDeclared: true };
  const existing = P.listPreviews(product.id).filter((p) => p.artifact === 'screenshot' && p.screen === screen && !p.supersededBy && p.capture && p.capture.theme === theme && p.capture.viewport.width === viewport.width && p.capture.state === state && p.capture.locale === locale);
  const supersedes = existing.length ? existing.reduce((a, b) => (newerOf(b, a) ? b : a)).id : null;
  return P.captureArtifactAdd({ productId: product.id, buf, artifact: 'screenshot', screen, title: `${screen} ${theme} ${viewport.width}px`, capture, supersedes });
}

// captureScreen(productId, { url, screen, fixture, viewports, themes, locale, state, timeout, themeAttr, playwright?, tools?, env? })
//   -> { captures: [{ previewId, theme, width, sha256, deduped }], tool, browser, rec: { recId, nonce } }    throws VisualError (blocked:true when no browser)
export async function captureScreen(productId, o = {}) {
  const product = S.requireProduct(productId); const screen = String(o.screen ?? '').trim();
  if (!SCREEN_RE.test(screen)) throw verr('VISUAL_BAD_OPTION', 'a screen name is required (letters, digits, space . _ -, max 40)', { field: 'screen' });
  const fixture = fixtureOf(o); const common = optsCommon(o); const [url] = urlsOf(product, o.url, { max: 1, allowPort: o.allowPort === true });
  const state = o.state ? String(o.state) : 'default'; if (!STATE_RE.test(state)) throw verr('VISUAL_BAD_OPTION', 'invalid state name', { field: 'state' });
  const viewports = parseViewports(o.viewports); const themes = parseThemes(o.themes);
  const det = o.tools || detectTools({ env: o.env || process.env, productRoot: baseOf(product) });
  let rev = null; try { rev = computeRev({ root: product.root, productPath: product.productPath, revExclude: S.revExcludeOf(product) }).rev; } catch { rev = null; }
  const captures = []; let meta = null;
  let session = null;
  try {
    try { session = await launch(o, det); } catch (e) { if (!(e instanceof VisualError && e.blocked && det.chrome.found)) throw e; session = null; }
    if (session) {
      meta = { tool: session.tool, toolVersion: session.toolVersion, browser: session.browserName };
      await withDeadline((async () => {
        for (const th of themes) for (const vp of viewports) {
          const pg = await openPage(session.browser, { viewport: vp, theme: th, locale: common.locale, fileBase: url.base, themeAttr: common.themeAttr, timeoutMs: common.timeoutMs });
          try {
            await loadInto(pg, url, common);
            const h = Number(await pg.page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)).catch(() => 0)) || vp.height;
            const clipH = Math.min(MAX_CAPTURE_HEIGHT, Math.max(vp.height, Math.min(h, MAX_CAPTURE_HEIGHT)));
            // fullPage + clip: the clip is in PAGE coordinates, so a page taller than the viewport is really captured down to clipH (without fullPage Playwright trims the clip to the viewport).
            // Scrolled to the top first: sticky headers then sit at the top of the picture, where they belong. The recorded height is the decoded PNG height (storeScreenshot).
            try { await pg.page.evaluate(() => { window.scrollTo(0, 0); }); } catch { /* ignore */ }
            const buf = await pg.page.screenshot({ type: 'png', fullPage: true, clip: { x: 0, y: 0, width: vp.width, height: clipH }, animations: 'disabled', caret: 'hide', timeout: common.timeoutMs });
            const r = storeScreenshot(product, Buffer.from(buf), { screen, url, viewport: { width: vp.width, height: clipH }, theme: th, locale: common.locale, state, fixture, rev, ...meta, clock: pg.clock, themeAttr: common.themeAttr, mode: 'playwright' });
            captures.push({ previewId: r.manifest.id, theme: th, width: vp.width, sha256: r.manifest.sha256, deduped: r.deduped });
            if (!r.deduped) emit('screenshot.captured', { product: productId, screen, theme: th, width: vp.width, bytes: r.manifest.bytes, tool: meta.tool });
          } finally { await pg.close(); }
        }
      })(), common.timeoutMs * themes.length * viewports.length + 20000, 'VISUAL_TIMEOUT');
    } else if (det.chrome.found) {
      meta = { tool: 'chrome-cli', toolVersion: det.chrome.version, browser: 'chrome ' + det.chrome.version };
      for (const th of themes) for (const vp of viewports) {
        const buf = await chromeCliShot(det.chrome, url, { viewport: vp, theme: th, timeoutMs: common.timeoutMs });
        const r = storeScreenshot(product, buf, { screen, url, viewport: vp, theme: th, locale: common.locale, state, fixture, rev, ...meta, clock: 'unfixed', mode: 'chrome-cli' });
        captures.push({ previewId: r.manifest.id, theme: th, width: vp.width, sha256: r.manifest.sha256, deduped: r.deduped });
        if (!r.deduped) emit('screenshot.captured', { product: productId, screen, theme: th, width: vp.width, bytes: r.manifest.bytes, tool: meta.tool });
      }
    } else throw blockedNoBrowser(det);
  } finally { if (session) await closeBrowser(session.browser); }
  const rec = S.appendRecord(productId, { type: 'visual.capture', writer: 'cli', tool: TOOL_CAPTURE, screen, url: url.display, fixture, state, locale: common.locale, engine: meta.tool, toolVersion: meta.toolVersion, browser: meta.browser, rev, captures: captures.map((c) => ({ previewId: c.previewId, theme: c.theme, width: c.width, sha256: c.sha256 })) });
  return { captures, ...meta, screen, url: url.display, rev, ...rec };
}

// ================================================================ BROWSER CHECKS (Playwright only: they need keyboard, computed style, animations)
// Page scripts: self-contained (they are serialised into the page).
const PAGE_INIT = () => {
  const SEL = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [role=switch], [contenteditable=""], [contenteditable=true], audio[controls], video[controls]';
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden],[inert]'); };
  const dis = (el) => { try { return el.matches(':disabled') || !!el.closest('fieldset:disabled'); } catch { return false; } };
  const desc = (el) => { const t = el.tagName.toLowerCase(); const id = el.id ? '#' + el.id : ''; const cl = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + c).join(''); const tx = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 24); return (t + id + cl + (tx ? ' "' + tx + '"' : '')).slice(0, 80); };
  // focus-indicator judge (self-contained: serialised into the page). A snapshot of the control AND its parent + grandparent (a :focus-within ring lives on an ancestor) is taken BEFORE
  // any focus; after Tab the AFTER snapshot is compared with it. A change counts only when it is big enough to see: an outline of >= 2 px (or the browser's own auto ring) that was not
  // there before, a box-shadow ring (blur + spread >= 2 px) that is new, a colour change with a contrast ratio >= 1.25 (border / background / text) or a new underline.
  // A ring that an `overflow: hidden|clip|auto|scroll` ancestor cuts off (the ring sticks out of that ancestor's box) does not count.
  const snap = (el) => { const c = getComputedStyle(el); return { os: c.outlineStyle, ow: parseFloat(c.outlineWidth) || 0, oc: c.outlineColor, oo: parseFloat(c.outlineOffset) || 0, bs: c.boxShadow, bw: (parseFloat(c.borderTopWidth) || 0) + (parseFloat(c.borderBottomWidth) || 0) + (parseFloat(c.borderLeftWidth) || 0) + (parseFloat(c.borderRightWidth) || 0), bc: [c.borderTopColor, c.borderRightColor, c.borderBottomColor, c.borderLeftColor].join('|'), bg: c.backgroundColor, fg: c.color, td: c.textDecorationLine }; };
  const trio = (el) => [el, el.parentElement, el.parentElement && el.parentElement.parentElement].map((x) => (x && x !== document.body && x !== document.documentElement ? x : null));
  const snaps3 = (el) => trio(el).map((x) => (x ? snap(x) : null));
  const col = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(parseFloat); return { r: p[0] || 0, g: p[1] || 0, b: p[2] || 0, a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (x, y) => { const a = lum(x); const b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  // does a colour string change visibly? unparsable colours that differ count as changed (cannot be measured: benefit of the doubt only when they really differ)
  const colorMoved = (x, y) => { if (x === y) return false; const a = col(x); const b = col(y); if (!a || !b) return true; if (a.a < 0.05 && b.a < 0.05) return false; if (a.a < 0.05 || b.a < 0.05) return Math.max(a.a, b.a) >= 0.15; return ratio(a, b) >= 1.25; };
  const shadowExtent = (v) => { if (!v || v === 'none') return 0; let best = 0; for (const one of v.split(/,(?![^(]*\))/)) { const n = (one.replace(/rgba?\([^)]*\)/g, '').match(/-?\d+(?:\.\d+)?px/g) || []).map(parseFloat); best = Math.max(best, Math.abs(n[2] || 0) + Math.abs(n[3] || 0), Math.abs(n[0] || 0), Math.abs(n[1] || 0)); } return best; };
  const outlineOf = (a) => (a.os === 'auto' ? Math.max(2, a.ow) : a.os !== 'none' && a.os !== 'hidden' && (col(a.oc) ? col(a.oc).a > 0 : true) && a.ow >= 2 ? a.ow : 0);
  // returns { ring: px sticking out (0 for a colour-only change) , visible: bool }
  const compare = (b, a) => {
    if (!b) { const w = outlineOf(a); return { visible: w > 0, ring: Math.max(0, w + a.oo) }; }
    const w = outlineOf(a); const outlineNew = w > 0 && (b.os !== a.os || b.ow !== a.ow || b.oc !== a.oc || b.oo !== a.oo);
    const sh = shadowExtent(a.bs); const shadowNew = a.bs !== b.bs && sh >= 2;
    const ringed = outlineNew || shadowNew; const ring = Math.max(outlineNew ? Math.max(0, w + a.oo) : 0, shadowNew ? sh : 0);
    const colors = (a.bw > 0 && a.bc.split('|').some((x, i) => colorMoved(b.bc.split('|')[i], x))) || colorMoved(b.bg, a.bg) || colorMoved(b.fg, a.fg) || (/underline/.test(a.td) && !/underline/.test(b.td));
    return { visible: ringed || colors, ring, ringed, colors };
  };
  const clipped = (el, ring) => {
    if (!(ring > 0)) return false; const r = el.getBoundingClientRect();
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const o = getComputedStyle(p); if (![o.overflowX, o.overflowY].some((v) => v !== 'visible')) continue;
      const q = p.getBoundingClientRect();
      if ((o.overflowX !== 'visible' && (r.left - ring < q.left - 0.5 || r.right + ring > q.right + 0.5)) || (o.overflowY !== 'visible' && (r.top - ring < q.top - 0.5 || r.bottom + ring > q.bottom + 0.5))) return true;
    }
    return false;
  };
  const els = [...document.querySelectorAll(SEL)].filter((el) => el.getAttribute('tabindex') !== '-1' && !dis(el) && vis(el));
  const forms = [...document.forms];
  const info = els.map((el) => ({ desc: desc(el), tabbable: el.tabIndex >= 0, group: el.type === 'radio' && el.name ? 'radio:' + forms.indexOf(el.form) + ':' + el.name : null, inlineLink: el.tagName === 'A' && getComputedStyle(el).display === 'inline', w: Math.round(el.getBoundingClientRect().width * 10) / 10, h: Math.round(el.getBoundingClientRect().height * 10) / 10,
    lw: el.labels && el.labels[0] ? Math.round(el.labels[0].getBoundingClientRect().width) : 0, lh: el.labels && el.labels[0] ? Math.round(el.labels[0].getBoundingClientRect().height) : 0 }));
  window.__aih = { els, snaps: els.map(snaps3), snaps3, trio, compare, clipped, snap, desc };
  return info;
};
const PAGE_FOCUS = () => {
  const a = document.activeElement; const s = window.__aih;
  if (!a || a === document.body || a === document.documentElement) return { idx: -2 };
  const idx = s.els.indexOf(a); const after = s.snaps3(a); const owners = s.trio(a); const before = idx >= 0 ? s.snaps[idx] : [null, null, null];
  let visible = false; let cut = false;
  for (let i = 0; i < 3; i++) {
    if (!owners[i] || !after[i]) continue;
    const c = s.compare(before[i], after[i]); if (!c.visible) continue;
    // a ring that is cut off by an overflow:hidden ancestor does not count; a colour change still does
    if (c.ringed !== false && !c.colors && s.clipped(owners[i], c.ring)) { cut = true; continue; }
    visible = true;
  }
  return { idx, desc: s.desc(a) + (!visible && cut ? ' (ring clipped)' : ''), indicator: visible };
};
const PAGE_STATIC = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const desc = (el) => { const t = el.tagName.toLowerCase(); return (t + (el.id ? '#' + el.id : '') + (el.getAttribute('name') ? '[' + el.getAttribute('name') + ']' : '')).slice(0, 60); };
  const txt = (el) => (el ? (el.textContent || '').trim() : '');
  const named = (el) => (el.labels && [...el.labels].some((l) => txt(l))) || !!(el.getAttribute('aria-label') || '').trim() || (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).some((id) => txt(document.getElementById(id))) || !!(el.getAttribute('title') || '').trim();
  const fields = [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea')].filter(vis);
  const imgs = [...document.querySelectorAll('img, [role=img], input[type=image]')].filter((el) => !(el.getAttribute('aria-hidden') === 'true' || ['presentation', 'none'].includes(el.getAttribute('role'))));
  const imgBad = imgs.filter((el) => (el.tagName === 'IMG' || el.tagName === 'INPUT') ? !el.hasAttribute('alt') : !named(el));
  const anims = (document.getAnimations ? document.getAnimations() : []).filter((a) => a.playState === 'running').map((a) => String(a.animationName || a.transitionProperty || a.id || a.constructor.name).slice(0, 40));
  return { labels: { applicable: fields.length, failed: fields.filter((el) => !named(el)).map(desc).slice(0, 10) }, imgs: { applicable: imgs.length, failed: imgBad.map(desc).slice(0, 10) }, running: anims.slice(0, 10), runningTotal: anims.length };
};
const PAGE_LAYOUT = () => {
  const de = document.documentElement; const b = document.body;
  const sw = Math.max(de.scrollWidth, b ? b.scrollWidth : 0);
  const text = b ? (b.innerText || '').trim().length : 0;
  return { overflow: sw > window.innerWidth + 1, scrollWidth: sw, innerWidth: window.innerWidth, nonBlank: text > 0 || (b ? b.querySelectorAll('img,svg,canvas,video,input,button').length > 0 : false) };
};
const PAGE_BUTTONS = () => {
  const SKIP = /delete|remove|logout|log out|sign out|destroy|erase|clear|reset|revoke|approve|reject|decline|confirm|pay|purchase|buy|order|send|publish|deploy|release|merge|submit|save|cancel|archive|leave|kick|ban|trash|\bbin\b|unsubscribe|disable|close account|zmaza|odstr|odhl|vymaz|zamiet|schval|potvrd|zaplat|odosla|publik|ulo[zž]|zru[sš]|odobr|archiv|smaz|vyhod|zahod|kosa|vypn/i;
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const label = (el) => ((el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.id || '').trim().replace(/\s+/g, ' ').slice(0, 30)) || el.tagName.toLowerCase();
  const btns = [...document.querySelectorAll('button, [role=button], input[type=button], input[type=submit]')].filter((el) => vis(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.hasAttribute('data-aih-skip'));
  window.__aihBtns = btns;
  const named = (el) => !!((el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.value || '').trim());
  return btns.map((el, i) => ({ i, label: label(el), risky: SKIP.test(label(el) + ' ' + (el.className || '') + ' ' + (el.id || '')) || !named(el) || !!el.closest('form') || el.type === 'submit' }));
};
const PAGE_CLICK_ARM = () => { window.__aihMut = 0; const mo = new MutationObserver((l) => { window.__aihMut += l.length; }); mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); window.__aihMo = mo; return true; };
const PAGE_CLICK_READ = () => { const n = window.__aihMut || 0; try { window.__aihMo.disconnect(); } catch { /* none */ } return n; };

// measure one a11y frame -> raw measurement (pure data)
async function measureA11yFrame(pg, vp) {
  const base = await pg.page.evaluate(PAGE_STATIC);
  const info = await pg.page.evaluate(PAGE_INIT);
  const tabbableN = info.filter((x) => x.tabbable).length; const cap = Math.min(250, tabbableN + 3);
  const visited = new Set(); const walk = [];
  try { await pg.page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.scrollTo(0, 0); }); } catch { /* ignore */ }
  for (let i = 0; i < cap; i++) {
    await pg.page.keyboard.press('Tab'); await sleep(60); // a focus transition must have run before the after-snapshot
    const r = await pg.page.evaluate(PAGE_FOCUS);
    if (r.idx === -2) break;
    const key = r.idx >= 0 ? 'i' + r.idx : 'x' + r.desc; if (visited.has(key)) break; visited.add(key); walk.push(r);
  }
  const reachedIdx = new Set(walk.filter((w) => w.idx >= 0).map((w) => w.idx)); const reachedGroups = new Set(info.filter((x, i) => x.group && reachedIdx.has(i)).map((x) => x.group));
  const unreachable = info.filter((x, i) => !reachedIdx.has(i) && !(x.group && reachedGroups.has(x.group))).map((x) => x.desc);
  const noIndicator = walk.filter((w) => !w.indicator).map((w) => w.desc);
  const phone = vp.width <= 500;
  const small = phone ? info.filter((x) => !x.inlineLink && !(Math.max(x.w, x.lw) >= 24 && Math.max(x.h, x.lh) >= 24)).map((x) => `${x.desc} ${x.w}x${x.h}`) : null;
  return { frame: vp.frame, width: vp.width, theme: pg.theme, interactive: info.length, tabbable: tabbableN, focused: walk.length, unreachable, noIndicator, labels: base.labels, imgs: base.imgs, running: base.running, targets: phone ? { applicable: info.filter((x) => !x.inlineLink).length, failed: small } : null };
}
const cut = (list, n = 3) => redactNote(list.slice(0, n).join(', '), 160) + (list.length > n ? ` (+${list.length - n})` : '');
const where = (f) => `${f.theme}@${f.width}`;
// pure: raw frames -> checks[] (ids and categories are the ones the scorer and the accessibility gate expect)
export function judgeA11y(frames) {
  const row = (id, status, detail) => ({ id, category: 'a11y', status, ...(detail ? { detail: String(detail).slice(0, 200) } : {}) });
  if (!frames.length) return ['focus-visible', 'keyboard-reach', 'input-labels', 'img-alt', 'touch-targets', 'reduced-motion'].map((id) => row(id, 'notrun', 'no frame was measured'));
  const out = []; const sumN = (f) => frames.reduce((n, x) => n + f(x), 0);
  const focused = sumN((f) => f.focused); const noInd = frames.filter((f) => f.noIndicator.length);
  out.push(!focused ? row('focus-visible', frames.some((f) => f.interactive) ? 'fail' : 'na', frames.some((f) => f.interactive) ? 'Tab never moved the focus onto a control' : 'no focusable control on the page') : noInd.length ? row('focus-visible', 'fail', `${sumN((f) => f.noIndicator.length)} of ${focused} without a visible focus: ${cut(noInd[0].noIndicator)} (${where(noInd[0])})`) : row('focus-visible', 'pass', `${focused} focus stops checked`));
  const unr = frames.filter((f) => f.unreachable.length); const nInt = sumN((f) => f.interactive);
  out.push(!nInt ? row('keyboard-reach', 'na', 'no interactive element') : unr.length ? row('keyboard-reach', 'fail', `${sumN((f) => f.unreachable.length)} not reachable with Tab: ${cut(unr[0].unreachable)} (${where(unr[0])})`) : row('keyboard-reach', 'pass', `${nInt} controls reached`));
  const lab = frames.filter((f) => f.labels.failed.length); const nLab = sumN((f) => f.labels.applicable);
  out.push(!nLab ? row('input-labels', 'na', 'no form field') : lab.length ? row('input-labels', 'fail', `${sumN((f) => f.labels.failed.length)} of ${nLab} without a label: ${cut(lab[0].labels.failed)}`) : row('input-labels', 'pass', `${nLab} fields labelled`));
  const alt = frames.filter((f) => f.imgs.failed.length); const nImg = sumN((f) => f.imgs.applicable);
  out.push(!nImg ? row('img-alt', 'na', 'no image') : alt.length ? row('img-alt', 'fail', `${sumN((f) => f.imgs.failed.length)} of ${nImg} without alt: ${cut(alt[0].imgs.failed)}`) : row('img-alt', 'pass', `${nImg} images`));
  const ph = frames.filter((f) => f.targets);
  if (!ph.length) out.push(row('touch-targets', 'notrun', 'needs a phone-width frame (390 px): add --frames phone'));
  else { const bad = ph.filter((f) => f.targets.failed.length); const nT = ph.reduce((n, f) => n + f.targets.applicable, 0); out.push(!nT ? row('touch-targets', 'na', 'no touch target') : bad.length ? row('touch-targets', 'fail', `${bad.reduce((n, f) => n + f.targets.failed.length, 0)} of ${nT} under 24x24 px: ${cut(bad[0].targets.failed)} (${where(bad[0])})`) : row('touch-targets', 'pass', `${nT} targets >= 24x24 px`)); }
  const mot = frames.filter((f) => f.running.length);
  out.push(mot.length ? row('reduced-motion', 'fail', `animation still running with reduced motion: ${cut(mot[0].running)} (${where(mot[0])})`) : row('reduced-motion', 'pass', `no running animation in ${frames.length} frames`));
  return out;
}
export function judgeResponsive(frames) {
  const row = (id, status, detail) => ({ id, category: 'responsive', status, ...(detail ? { detail: String(detail).slice(0, 200) } : {}) });
  if (!frames.length) return [row('no-horizontal-overflow', 'notrun', 'no frame measured'), row('themes-render', 'notrun', 'no frame measured')];
  const over = frames.filter((f) => f.overflow); const errs = frames.filter((f) => f.errors.length || !f.nonBlank);
  return [
    over.length ? row('no-horizontal-overflow', 'fail', `${over.length} of ${frames.length} frames overflow: ${cut(over.map((f) => `${f.theme}@${f.width} (${f.scrollWidth}px)`))}`) : row('no-horizontal-overflow', 'pass', `${frames.length} frames (${[...new Set(frames.map((f) => f.width))].join('/')} px, ${[...new Set(frames.map((f) => f.theme))].join('+')})`),
    errs.length ? row('themes-render', 'fail', `${errs.length} of ${frames.length} frames: ${errs[0].nonBlank ? cut(errs[0].errors, 1) : 'empty page'} (${where(errs[0])})`) : row('themes-render', 'pass', `${frames.length} frames render without console errors`),
  ];
}
export function judgeInteraction(w) {
  const row = (id, status, detail) => ({ id, category: 'interaction', status, ...(detail ? { detail: String(detail).slice(0, 200) } : {}) });
  const errs = w.errors || []; const noEffect = (w.buttons || []).filter((b) => b.clicked && !b.effect);
  return [
    errs.length ? row('console-errors', 'fail', `${errs.length} console or page errors: ${cut(errs, 2)}`) : row('console-errors', 'pass', `Tab walk of ${w.tabStops} stops and ${(w.buttons || []).filter((b) => b.clicked).length} clicks: no console errors`),
    !(w.buttons || []).some((b) => b.clicked) ? row('buttons-have-effect', 'na', (w.buttons || []).length ? 'no button was clicked (clicks are opt-in: --clicks; submit, form, unlabelled and risky buttons are always skipped)' : 'no button on the page') : noEffect.length ? row('buttons-have-effect', 'fail', `${noEffect.length} of ${(w.buttons || []).filter((b) => b.clicked).length} buttons changed nothing: ${cut(noEffect.map((b) => '"' + b.label + '"'))}`) : row('buttons-have-effect', 'pass', `${(w.buttons || []).filter((b) => b.clicked).length} buttons changed the page or sent a request`),
  ];
}
const summaryOf = (checks) => ({ passed: checks.filter((c) => c.status === 'pass').length, failed: checks.filter((c) => c.status === 'fail').length, notRun: checks.filter((c) => c.status === 'notrun').length, na: checks.filter((c) => c.status === 'na').length });

async function measureInteraction(pg, url, { clicks, timeoutMs }) {
  await loadInto(pg, url, { timeoutMs });
  const info = await pg.page.evaluate(PAGE_INIT); const n = Math.min(60, info.filter((x) => x.tabbable).length + 1); let stops = 0;
  for (let i = 0; i < n; i++) { await pg.page.keyboard.press('Tab'); const r = await pg.page.evaluate(PAGE_FOCUS); if (r.idx === -2) break; stops++; }
  const buttons = (await pg.page.evaluate(PAGE_BUTTONS)).slice(0, 25).map((b) => ({ ...b, clicked: false, effect: false }));
  if (clicks) for (const b of buttons) {
    if (b.risky) { b.skipped = 'risky'; continue; }
    try {
      await pg.page.evaluate(PAGE_CLICK_ARM); const req0 = pg.state.requests; const url0 = pg.page.url();
      await pg.page.evaluate((i) => { const el = (window.__aihBtns || [])[i]; if (el) { el.scrollIntoView({ block: 'center' }); el.click(); } }, b.i);
      await sleep(350); const mut = await pg.page.evaluate(PAGE_CLICK_READ); b.clicked = true; b.effect = mut > 0 || pg.state.requests > req0 || pg.page.url() !== url0;
      if (pg.page.url() !== url0) { await loadInto(pg, url, { timeoutMs }); await pg.page.evaluate(PAGE_BUTTONS); }
    } catch (e) { if (e instanceof VisualError) throw e; b.skipped = 'click-failed'; }
  }
  return { tabStops: stops, buttons, errors: [...pg.state.console, ...pg.state.page, ...pg.state.failed.map((x) => 'request failed: ' + x)], blocked: pg.state.blocked.size };
}

// runBrowserCheck(productId, 'a11y'|'responsive'|'interaction', { url (comma list), frames|viewports, themes, locale, timeout, themeAttr, clicks, playwright?, tools?, env? })
//   -> { check, checks, summary, frames, urls, tool, browser, recId, nonce }       throws VisualError (blocked:true without Playwright)
export async function runBrowserCheck(productId, kind, o = {}) {
  if (!['a11y', 'responsive', 'interaction'].includes(kind)) throw verr('VISUAL_BAD_OPTION', 'unknown browser check', { field: 'check' });
  const product = S.requireProduct(productId); const common = optsCommon(o); const urls = urlsOf(product, o.url, { allowPort: o.allowPort === true });
  const defaults = kind === 'a11y' ? ['phone', 'desktop'] : kind === 'responsive' ? DEFAULT_WIDTHS : ['desktop'];
  const viewports = parseViewports(o.frames || o.viewports, defaults); const themes = parseThemes(o.themes, kind === 'interaction' ? ['light'] : THEME_NAMES);
  const det = o.tools || detectTools({ env: o.env || process.env, productRoot: baseOf(product) });
  const session = await launch(o, det);
  if (!session) throw blockedNoBrowser(det);
  const frames = []; const interactions = [];
  try {
    await withDeadline((async () => {
      for (const url of urls) for (const th of themes) for (const vp of viewports) {
        if (kind === 'interaction' && vp !== viewports[0]) continue;
        const pg = await openPage(session.browser, { viewport: vp, theme: th, locale: common.locale, reducedMotion: kind !== 'interaction', fileBase: url.base, themeAttr: common.themeAttr, timeoutMs: common.timeoutMs });
        try {
          if (kind === 'interaction') { interactions.push({ ...(await measureInteraction(pg, url, { clicks: o.clicks === true, timeoutMs: common.timeoutMs })), url: url.display, href: url.href, theme: th, width: vp.width }); continue; }
          await loadInto(pg, url, common);
          if (kind === 'a11y') { await sleep(600); frames.push({ ...(await measureA11yFrame(pg, vp)), url: url.display, href: url.href, theme: th }); }
          else { const l = await pg.page.evaluate(PAGE_LAYOUT); frames.push({ frame: vp.frame, width: vp.width, theme: th, url: url.display, href: url.href, ...l, errors: [...pg.state.console, ...pg.state.page, ...pg.state.failed.map((x) => 'request failed: ' + x)] }); }
        } finally { await pg.close(); }
      }
    })(), common.timeoutMs * urls.length * themes.length * viewports.length + 60000, 'VISUAL_TIMEOUT');
  } finally { await closeBrowser(session.browser); }
  // judged PER (full URL x theme x frame): the scope of a row is sha256 of the FULL href (hash and query included; the masked display is NOT the identity) + theme + width.
  // The scorer keeps the latest run per (id, scope) and the worst status across scopes counts, so only a re-measurement of the same url+theme+frame can replace a measured fail.
  const checks = []; const scopeOf = (href, theme, width) => createHash('sha256').update(String(href)).digest('hex').slice(0, 16) + '|' + theme + '|' + width;
  for (const url of urls) for (const th of themes) for (const vp of viewports) {
    const mine = (x) => x.href === url.href && x.theme === th && x.width === vp.width; let rows;
    if (kind === 'interaction' && vp !== viewports[0]) continue;
    if (kind === 'a11y') rows = judgeA11y(frames.filter(mine));
    else if (kind === 'responsive') rows = judgeResponsive(frames.filter(mine));
    else { const it = interactions.filter(mine); rows = judgeInteraction({ tabStops: it.reduce((n, x) => n + x.tabStops, 0), buttons: it.flatMap((x) => x.buttons), errors: it.flatMap((x) => x.errors) }); }
    for (const r of rows) checks.push({ ...r, scope: scopeOf(url.href, th, vp.width) });
  }
  const s = summaryOf(checks); const tool = `house.mjs design check ${kind}`;
  const common2 = { tool, scope: 'browser', engine: session.tool, toolVersion: session.toolVersion, browser: session.browserName, urls: urls.map((u) => u.display), frames: viewports.map((v) => v.width), themes, checks, summary: s };
  const rec = S.appendRecord(productId, kind === 'a11y' ? { type: 'a11y.run', writer: 'cli', ...common2 } : { type: 'visual.test', writer: 'cli', ...common2, scope: kind, verdict: s.failed ? 'FAIL' : s.passed ? 'PASS' : 'NA' });
  if (kind === 'a11y') emit('accessibility.test.completed', { product: productId, passed: s.passed, failed: s.failed, notRun: s.notRun, scope: 'browser' });
  else emit('visual.test.completed', { product: productId, scope: kind, verdict: s.failed ? 'fail' : 'pass', passed: s.passed, failed: s.failed });
  return { check: kind, checks, summary: s, frames, interactions, urls: urls.map((u) => u.display), tool: session.tool, browser: session.browserName, ...rec };
}

// ================================================================ BASELINES + DIFF (pure Node, no browser)
const keyOf = (m) => `${m.capture.theme}|${m.capture.viewport.width}|${m.capture.state || 'default'}|${m.capture.locale || ''}`;
const sameEnv = (a, b) => a && b && a.os === b.os && a.browserMajor === b.browserMajor;
const fileSha = (productId, m) => { try { const { dir } = P.getPreview(productId, m.id); return shaOf(readFileSync(join(dir, m.file))); } catch { return null; } };
const readPng = (productId, m) => { const { dir } = P.getPreview(productId, m.id); return readFileSync(join(dir, m.file)); };
// approved baselines per key: only an APPROVED design approval of stage baseline decided in the Control Center (gui) or in the chat with the owner's quote, bound to the screenshot's sha256 (subject.rev)
// -> Map key -> { manifest, approval }       (a screenshot that changed on disk or was re-captured with another sha is not a baseline)
export function approvedBaselines(productId, screen, { previews: given } = {}) {
  const out = new Map(); const previews = given || P.listPreviews(productId);
  const aps = M.manual().approvals.filter((a) => a.kind === 'design' && a.status === 'APPROVED' && (a.decidedVia === 'gui' || (a.decidedVia === 'chat' && !!a.decisionQuote)) && a.subject && a.subject.stage === 'baseline' && a.subject.productId === productId && a.subject.previewId && a.subject.rev)
    .sort((a, b) => String(a.decidedAt).localeCompare(String(b.decidedAt)));
  for (const a of aps) {
    const m = previews.find((p) => p.id === a.subject.previewId); if (!m || m.artifact !== 'screenshot' || !m.capture || m.sha256 !== a.subject.rev || fileSha(productId, m) !== m.sha256) continue;
    if (screen && String(m.screen).toLowerCase() !== String(screen).toLowerCase()) continue;
    out.set(m.screen.toLowerCase() + '|' + keyOf(m), { manifest: m, approval: a });
  }
  return out;
}

// baselineRequest(productId, { preview, reason }) -> { approvalId, previewId, created }   (the owner decides in the Control Center; chat cannot decide a baseline)
export function baselineRequest(productId, { preview, reason } = {}) {
  S.requireProduct(productId);
  if (!P.PREVIEW_ID_RE.test(String(preview ?? ''))) throw verr('VISUAL_BAD_OPTION', '--preview p-NNN is required', { field: 'preview' });
  const { manifest: m } = P.getPreview(productId, preview);
  if (m.artifact !== 'screenshot' || !m.capture) throw verr('VISUAL_NOT_A_SCREENSHOT', 'a baseline must be a real capture of the screen (artifact screenshot)', { id: preview });
  if (fileSha(productId, m) !== m.sha256) throw verr('VISUAL_SHA_MISMATCH', 'the screenshot file changed on disk; capture it again', { id: preview });
  const dup = M.manual().approvals.find((a) => a.kind === 'design' && a.status === 'PENDING' && a.subject && a.subject.stage === 'baseline' && a.subject.productId === productId && a.subject.previewId === preview && a.subject.rev === m.sha256);
  if (dup) return { approvalId: dup.id, previewId: preview, created: false, manifest: m };
  const why = redactNote(reason || '', 300) || `The owner confirms that ${m.screen} (${m.capture.theme}, ${m.capture.viewport.width} px) looks right; later captures are compared with it.`;
  const a = M.approvalRequest({ kind: 'design', title: `Baseline ${m.screen} ${m.capture.theme} ${m.capture.viewport.width}px (${m.id})`.slice(0, 150), reason: why, benefit: 'Later captures of this screen are compared pixel by pixel with this approved look.', risks: 'The approved picture becomes the reference: a wrong baseline hides real regressions.', requestedBy: 'visual-baseline', subject: { productId, previewId: m.id, rev: m.sha256, stage: 'baseline' } });
  const rec = S.appendRecord(productId, { type: 'visual.baseline.requested', writer: 'cli', previewId: m.id, sha256: m.sha256, approvalId: a.id, screen: m.screen, theme: m.capture.theme, width: m.capture.viewport.width });
  return { approvalId: a.id, previewId: m.id, created: true, manifest: m, ...rec };
}

// visualDiff(productId, { screen, baseline, tolerance, thresholdPct, ignore, theme, viewport })
//   -> { results: [{ key, status: 'pass'|'fail'|'notrun'|'na', reason?, ... }], checks, rec, blocked? }
export function visualDiff(productId, o = {}) {
  const product = S.requireProduct(productId); const screen = String(o.screen ?? '').trim();
  if (!SCREEN_RE.test(screen)) throw verr('VISUAL_BAD_OPTION', 'a screen name is required (--screen)', { field: 'screen' });
  const tolerance = o.tolerance == null || o.tolerance === '' ? 0 : Number(o.tolerance); if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) throw verr('VISUAL_BAD_OPTION', 'tolerance is a whole number from 0 to 255', { field: 'tolerance' });
  const cfgPct = Number(configOf().visual && configOf().visual.diffThresholdPct);
  const thresholdPct = o.thresholdPct == null || o.thresholdPct === '' ? (Number.isFinite(cfgPct) ? cfgPct : 0.1) : Number(o.thresholdPct); if (!(thresholdPct >= 0 && thresholdPct <= 100)) throw verr('VISUAL_BAD_OPTION', 'threshold is a percentage from 0 to 100', { field: 'threshold' });
  let ignore; try { ignore = PNG.parseIgnore(o.ignore); } catch (e) { throw verr('VISUAL_BAD_OPTION', e.message, { field: 'ignore' }); }
  const shots = P.listPreviews(productId).filter((p) => p.artifact === 'screenshot' && p.capture && String(p.screen).toLowerCase() === screen.toLowerCase());
  if (!shots.length) throw verr('VISUAL_NO_SCREENSHOT', 'there is no screenshot of this screen: run `visual capture` first', { screen });
  const baselines = approvedBaselines(productId, screen);
  let wanted = null;
  if (o.baseline) {
    if (!P.PREVIEW_ID_RE.test(String(o.baseline))) throw verr('VISUAL_BAD_OPTION', 'invalid preview id', { field: 'baseline' });
    wanted = [...baselines.values()].find((b) => b.manifest.id === o.baseline);
    if (!wanted) throw verr('VISUAL_BASELINE_NOT_APPROVED', 'this screenshot is not an approved baseline (the owner approves it in the Control Center: `visual baseline-request`)', { id: o.baseline }, { blocked: true });
  }
  // newest screenshot per key (a later capture of the same key supersedes the earlier one)
  const newest = new Map(); for (const m of shots) { const k = keyOf(m); const cur = newest.get(k); if (!cur || newerOf(m, cur)) newest.set(k, m); }
  const results = []; const checks = [];
  for (const [k, cand] of [...newest.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (o.theme && cand.capture.theme !== o.theme) continue; if (o.viewport && String(cand.capture.viewport.width) !== String(o.viewport)) continue;
    const label = `${cand.screen}:${cand.capture.theme}:${cand.capture.viewport.width}${cand.capture.state && cand.capture.state !== 'default' ? ':' + cand.capture.state : ''}${cand.capture.locale && cand.capture.locale !== DEFAULT_LOCALE ? ':' + cand.capture.locale : ''}`; const id = `visual-diff:${label}`;
    const b = wanted ? (keyOf(wanted.manifest) === k ? wanted : null) : baselines.get(cand.screen.toLowerCase() + '|' + k);
    const res = { key: label, candidate: { previewId: cand.id, sha256: cand.sha256 } };
    // unmeasured rows live in their OWN scope: they can never replace an earlier measured result of the same id
    const nr = (reason, detail) => { Object.assign(res, { status: 'notrun', reason }); checks.push({ id, category: 'visual', status: 'notrun', scope: UNMEASURED_SCOPE, detail: detail || reason }); results.push(res); };
    if (!b) { nr('no-approved-baseline', 'no approved baseline for this screen/theme/viewport (visual baseline-request)'); continue; }
    res.baseline = { previewId: b.manifest.id, sha256: b.manifest.sha256, approvalId: b.approval.id };
    if (!sameEnv(b.manifest.capture.env, cand.capture.env)) { nr('baseline-mismatch-env', `baseline from another browser/OS (${JSON.stringify(b.manifest.capture.env)} vs ${JSON.stringify(cand.capture.env)})`); continue; }
    if (b.manifest.id === cand.id) { nr('no-new-capture', 'the newest capture is the baseline itself: nothing new was compared (capture the screen again)'); continue; }
    const cmp = PNG.comparePng(readPng(productId, b.manifest), readPng(productId, cand), { tolerance, ignore, thresholdPct });
    if (cmp.verdict === 'na') { Object.assign(res, { status: 'na', reason: cmp.reason, detail: cmp.detail }); checks.push({ id, category: 'visual', status: 'na', scope: UNMEASURED_SCOPE, detail: cmp.reason + ': ' + String(cmp.detail).slice(0, 100) }); results.push(res); continue; }
    Object.assign(res, { status: cmp.verdict, reason: cmp.reason, mismatched: cmp.mismatched, compared: cmp.compared, ratioPct: cmp.ratioPct, thresholdPct, tolerance, regions: cmp.regions.slice(0, 8), ...(cmp.size ? { size: cmp.size } : {}) });
    if (cmp.diffPng) {
      const d = P.captureArtifactAdd({ productId, buf: cmp.diffPng, artifact: 'diff', screen: cand.screen, title: `diff ${label} ${b.manifest.id} vs ${cand.id}`, capture: { tool: TOOL_DIFF, theme: cand.capture.theme, viewport: cand.capture.viewport, state: cand.capture.state }, extra: { diffOf: { baseline: b.manifest.id, candidate: cand.id, mismatched: cmp.mismatched, ratioPct: cmp.ratioPct, thresholdPct, tolerance, regions: cmp.regions.slice(0, 8) } } });
      res.diffPreviewId = d.manifest.id;
    }
    checks.push({ id, category: 'visual', status: cmp.verdict, detail: cmp.reason === 'size-mismatch' ? `size differs: ${cmp.size.a.join('x')} vs ${cmp.size.b.join('x')}` : `${cmp.ratioPct}% of ${cmp.compared} px differ (limit ${thresholdPct}%)` });
    results.push(res);
    emit('visual.test.completed', { product: productId, screen: cand.screen, mismatchRatio: cmp.ratioPct / 100, threshold: thresholdPct / 100, verdict: cmp.verdict });
  }
  if (!results.length) throw verr('VISUAL_NO_SCREENSHOT', 'no screenshot matches the filter', { screen });
  const measured = results.some((r) => r.status === 'pass' || r.status === 'fail');
  if (!measured) return { results, checks, product: product.id, screen, blocked: (results.find((r) => r.status === 'notrun') || results[0]).reason || 'nothing-compared', rec: null }; // nothing was measured (notrun / na only) is never a pass: the CLI exits 1 BLOCKED
  const s = summaryOf(checks);
  const rec = S.appendRecord(productId, { type: 'visual.test', writer: 'cli', tool: TOOL_DIFF, scope: 'diff', screen, checks, summary: s, verdict: s.failed ? 'FAIL' : 'PASS', tolerance, thresholdPct, ignore, results: results.map((r) => ({ key: r.key, status: r.status, reason: r.reason, baseline: r.baseline, candidate: r.candidate, mismatched: r.mismatched, compared: r.compared, ratioPct: r.ratioPct, diffPreviewId: r.diffPreviewId })) });
  return { results, checks, summary: s, screen, blocked: null, rec };
}

export const _internal = { keyOf, sameEnv, summaryOf };
