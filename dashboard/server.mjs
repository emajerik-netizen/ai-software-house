#!/usr/bin/env node
// AI Software House - standalone Control Center server (no dependencies). Local only.
//   node server.mjs [--port N] [--no-open] [--pid-file <file>]      port: --port > AIH_PORT > config.dashboard.port > 4520 (0 = random free port)
// Security model: listens on 127.0.0.1 only; Host allowlist (DNS rebinding); POST needs a same-origin Origin (or none),
// Content-Type application/json, body <= 64 KB and the per-start random X-AIH-Token that only the served page receives.
// Extension 4: GET / injects the token ONLY for a real browser navigation (Sec-Fetch-Dest: document + Sec-Fetch-Mode: navigate); every GET / carries the
// non-secret marker <meta name="aih-app" content="control-center"> + X-AIH-Pid (the launcher probe uses those). Every approval decision also needs
// an Origin equal to the dashboard origin AND Sec-Fetch-Site: same-origin. All of this is accident / casual-tamper friction: a program written to imitate a
// browser (it can send any header) is NOT stopped.
// GET /api/agents/<x> (agent prompts, config export) is token-gated as well. GET /api/agents (overview) is deliberately
// tokenless: the page polls it, it only holds aggregated metadata and is reachable from 127.0.0.1 with an allowed Host only.
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
// Demo mode: synthetic data in a throw-away folder, the real ~/.claude/ai-house data is never read, everything is read-only.
if (argv.includes('--help') || argv.includes('-h')) { console.log('Control Center server: node server.mjs [--port N] [--no-open] [--demo] [--pid-file <file>]  (normally started with: aih dashboard)'); process.exit(0); }
const DEMO = argv.includes('--demo') || process.env.AIH_DEMO === '1';
let demoData = null;
if (DEMO) {
  const dir = mkdtempSync(join(tmpdir(), 'aih-demo-'));
  const dd = await import('./demo-data.mjs');
  dd.buildDemo(dir); demoData = { products: dd.DEMO_PRODUCTS, previews: dd.demoPreviews(), details: dd.demoApprovalDetails(), factory: dd.demoFactory(), design: dd.demoDesign() };
  process.env.AI_HOUSE_ROOT = dir; process.env.AI_HOUSE_AGENTS = join(dir, 'agents'); delete process.env.AI_HOUSE_LIB;
  process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  process.on('SIGINT', () => process.exit(0)); process.on('SIGTERM', () => process.exit(0));
}
process.env.AI_HOUSE_ROOT ||= join(homedir(), '.claude', 'ai-house');
process.env.AI_HOUSE_VIA = 'gui';
const ROOT = process.env.AI_HOUSE_ROOT;
const { agentsData, agentsAction, agentsGet, i18n, setDemo, previewFrame, previewImage } = await import('./agents-api.mjs');
setDemo(DEMO, demoData);

const argVal = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : undefined; };
let cfg = {}; try { cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')); } catch { /* defaults */ }
const pick = [argVal('port'), process.env.AIH_PORT, cfg.dashboard?.port, 4520].find((v) => v !== undefined && v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) < 65536);
const PORT = Number(pick);
const PIDFILE = argVal('pid-file');
const OPEN = !argv.includes('--no-open') && cfg.dashboard?.openBrowser !== false;
const TOKEN = randomBytes(24).toString('hex');
const MAX_BODY = 64 * 1024;

const STATIC = {
  '/agenti.js': ['agenti.js', 'text/javascript; charset=utf-8'],
  '/base.css': ['base.css', 'text/css; charset=utf-8'],
  '/agenti.css': ['agenti.css', 'text/css; charset=utf-8'],
  '/shell.js': ['shell.js', 'text/javascript; charset=utf-8'],
  '/preview-view.js': ['preview-view.js', 'text/javascript; charset=utf-8'],
  '/factory-view.js': ['factory-view.js', 'text/javascript; charset=utf-8'],
  '/factory.css': ['factory.css', 'text/css; charset=utf-8'],
  '/design-view.js': ['design-view.js', 'text/javascript; charset=utf-8'],
  '/design.css': ['design.css', 'text/css; charset=utf-8'],
  '/compare-view.js': ['compare-view.js', 'text/javascript; charset=utf-8'],
  // Mission Control (E2-1): tokens, components, icons and navigation model (shared source for both control apps)
  '/mc/tokens.css': ['mc/tokens.css', 'text/css; charset=utf-8'],
  '/mc/mc.css': ['mc/mc.css', 'text/css; charset=utf-8'],
  '/mc/icons.js': ['mc/icons.js', 'text/javascript; charset=utf-8'],
  '/mc/nav-model.js': ['mc/nav-model.js', 'text/javascript; charset=utf-8'],
  // Mission Control v2 graph (WP-B): renderer, model, styles and the vendored ELK layout engine (unmodified, sha256-pinned, see mc/vendor/elk/VENDOR.md)
  '/mc/graph.css': ['mc/graph.css', 'text/css; charset=utf-8'],
  '/mc/graph-model.js': ['mc/graph-model.js', 'text/javascript; charset=utf-8'],
  '/mc/graph.js': ['mc/graph.js', 'text/javascript; charset=utf-8'],
  '/mc/vendor/elk/elk.bundled.js': ['mc/vendor/elk/elk.bundled.js', 'text/javascript; charset=utf-8'],
};
const readStatic = (f) => readFileSync(join(here, f));
const dict = (lang) => { try { return JSON.parse(readFileSync(join(here, 'i18n', lang + '.json'), 'utf8')); } catch { return {}; } };
let actualPort = PORT;
const allowedHosts = () => new Set([`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]);
const tokenOk = (v) => { const a = Buffer.from(String(v || '')); const b = Buffer.from(TOKEN); return a.length === b.length && timingSafeEqual(a, b); };

const SEC = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error('body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('invalid JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const send = (code, obj, type) => {
    res.writeHead(code, { ...SEC, 'X-AIH-Pid': String(process.pid), 'Content-Type': type || 'application/json; charset=utf-8' });
    res.end(type ? obj : JSON.stringify(obj));
  };
  const tt = await i18n(); const LANG = tt.lang(); // language per request (config.language), not once at start
  const E = (k) => tt.t('srv.' + k);
  try {
    if (!allowedHosts().has(req.headers.host || '')) return send(403, { error: E('forbidden') });
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (req.method === 'GET' && p === '/') {
      const nav = String(req.headers['sec-fetch-dest'] || '').toLowerCase() === 'document' && String(req.headers['sec-fetch-mode'] || '').toLowerCase() === 'navigate';
      let html = readFileSync(join(here, 'index.html'), 'utf8').replace('<head>', `<head>\n<meta name="aih-app" content="control-center">${nav ? `\n<meta name="aih-token" content="${TOKEN}">` : ''}`).replace('<html lang="en">', `<html lang="${LANG}">`);
      if (DEMO) html = html.replace('<header class="top">', '<div class="demo-banner" role="status">DEMO DATA \u2013 synthetic, not real telemetry</div>\n<header class="top">');
      return send(200, html, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && Object.hasOwn(STATIC, p)) return send(200, readStatic(STATIC[p][0]), STATIC[p][1]);
    if (req.method === 'GET' && p === '/i18n.js') return send(200, `window.AIH_LANG=${JSON.stringify(LANG)};window.AIH_I18N=${JSON.stringify(LANG === 'en' ? {} : dict(LANG))};`, 'text/javascript; charset=utf-8');
    const m = /^\/i18n\/(en|sk)\.json$/.exec(p);
    if (req.method === 'GET' && m) return send(200, dict(m[1]));
    if (req.method === 'GET' && p === '/api/agents') { const d = await agentsData({ days: url.searchParams.get('days'), fresh: url.searchParams.has('fresh'), lang: url.searchParams.get('lang') }); if (!DEMO) return send(200, d);
      // never show the temporary demo folder: present it as the usual location
      // mask the demo folder in both forms: raw, and JSON-escaped (on Windows backslashes are doubled inside the JSON text)
      const esc = (x) => JSON.stringify(x).slice(1, -1);
      let masked = JSON.stringify({ ...d, demo: true });
      for (const [from, to] of [[join(ROOT, 'agents'), '~/.claude/agents'], [ROOT, '~/.claude/ai-house']]) masked = masked.split(esc(from)).join(to).split(from).join(to);
      return send(200, masked, 'application/json; charset=utf-8'); }
    // preview iframe: no token (the one-time ticket in the URL is the secret); the answer carries exactly previewHeaders() (see agents-api.mjs)
    const pf = /^\/preview-frame\/([^/]*)$/.exec(p);
    if (req.method === 'GET' && pf) {
      const r = await previewFrame(pf[1]);
      res.writeHead(r.status, r.headers); return res.end(r.body);
    }
    // demo mode is read-only; the ONLY allow-list: the preview list, ticket issue (synthetic mockups) and the review call (which answers "demo - read only")
    const demoOk = (req.method === 'GET' && ['/api/agents/previews', '/api/agents/factory', '/api/agents/factory-product', '/api/agents/design', '/api/agents/design-product', '/api/agents/design-compare', '/api/agents/preview-image'].includes(p)) || (req.method === 'POST' && (p === '/api/agents/preview-ticket' || p === '/api/agents/preview-review'));
    if (DEMO && (req.method !== 'GET' || p.startsWith('/api/agents/')) && !demoOk) return send(403, { error: E('demo') });
    // comparison pictures: token-gated, PNG bytes only (magic + sha re-checked against the manifest, <= 5 MB, nothing path-like in an answer); the view turns them into data: URLs (CSP img-src 'self' data:)
    if (req.method === 'GET' && p === '/api/agents/preview-image') {
      if (!tokenOk(req.headers['x-aih-token'])) return send(403, { error: E('token') });
      const img = await previewImage(url.searchParams.get('product'), url.searchParams.get('preview'));
      res.writeHead(200, { ...SEC, 'X-AIH-Pid': String(process.pid), 'Content-Type': 'image/png', 'Content-Length': String(img.buf.length), ETag: '"' + img.sha256 + '"', 'Content-Disposition': 'inline; filename="preview.png"' });
      return res.end(img.buf);
    }
    if (req.method === 'GET' && p.startsWith('/api/agents/')) {
      if (!tokenOk(req.headers['x-aih-token'])) return send(403, { error: E('token') });
      return send(200, await agentsGet(p.slice('/api/agents/'.length), url.searchParams));
    }
    if (req.method === 'POST' && p.startsWith('/api/agents/')) {
      const origin = req.headers.origin;
      if (origin && !allowedHosts().has(origin.replace(/^https?:\/\//, ''))) return send(403, { error: E('forbidden') });
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(415, { error: E('json') });
      if (!tokenOk(req.headers['x-aih-token'])) return send(403, { error: E('token') });
      // every decision made through /api/agents (not only the gui-only kinds): Origin must be present and be the dashboard origin, and Sec-Fetch-Site must be same-origin
      const hdr = (n) => String(req.headers[n] || '');
      let ownOrigin = false; try { const u = new URL(origin || ''); ownOrigin = u.protocol === 'http:' && u.host === req.headers.host; } catch { /* no / bad Origin */ }
      const ctx = { strictOk: ownOrigin && hdr('sec-fetch-site').toLowerCase() === 'same-origin', origin: origin ? 'present' : 'absent', ua: hdr('user-agent'), secFetch: { site: hdr('sec-fetch-site'), mode: hdr('sec-fetch-mode'), dest: hdr('sec-fetch-dest') } };
      return send(200, await agentsAction(p.slice('/api/agents/'.length), await readBody(req), ctx));
    }
    return send(404, { error: E('notfound') });
  } catch (e) {
    const code = e?.status || (e?.code === 'INVALID' ? 400 : 500);
    const known = { 'body too large': 'body', 'invalid JSON': 'badjson', 'unknown action': 'action', 'not found': 'notfound', forbidden: 'forbidden', 'demo mode is read-only': 'demo' }[e?.message];
    return send(code, { error: code === 500 ? E('error') : known ? E(known) : String(e?.message || e), ...(e?.code && /^[A-Z_]{3,30}$/.test(e.code) && code !== 500 ? { code: e.code } : {}) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  actualPort = server.address().port;
  const url = `http://127.0.0.1:${actualPort}/`;
  if (PIDFILE) {
    // written by the --background launcher's child so `dashboard --stop` / re-runs can find the server; removed on exit
    try { mkdirSync(dirname(PIDFILE), { recursive: true }); writeFileSync(PIDFILE, JSON.stringify({ pid: process.pid, port: actualPort, url, started: new Date().toISOString() }) + '\n'); } catch { /* not fatal */ }
    const cleanup = () => { try { const j = JSON.parse(readFileSync(PIDFILE, 'utf8')); if (j.pid === process.pid) rmSync(PIDFILE, { force: true }); } catch { /* gone */ } };
    process.on('exit', cleanup); process.on('SIGTERM', () => process.exit(0)); process.on('SIGINT', () => process.exit(0)); process.on('SIGHUP', () => process.exit(0));
  }
  console.log(`AI Software House Control Center: ${url}  (${DEMO ? 'DEMO MODE - synthetic data, read-only' : 'data: ' + ROOT}; Ctrl+C to stop)`);
  if (OPEN && process.stdout.isTTY) {
    // the url is always http://127.0.0.1:<port>/ ; on Windows it is passed to `cmd /c start "" "<url>"` (nothing else is interpolated)
    const opener = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? [process.env.ComSpec || join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/s', '/c', `start "" "${url}"`]] : ['xdg-open', [url]];
    try { spawn(opener[0], opener[1], { stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: process.platform === 'win32' }).on('error', () => {}).unref(); } catch { /* ignore */ }
  }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Use --port N.` : String(e)); process.exit(1); });
