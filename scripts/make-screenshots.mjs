#!/usr/bin/env node
// Generates docs/screenshots/*.png from the synthetic demo dashboard with headless Chrome (macOS/Linux).
//   node scripts/make-screenshots.mjs [--chrome "<path to Chrome/Chromium>"]
// Only the synthetic demo data is shown (house.mjs dashboard --demo); no real data is read.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(REPO, 'docs', 'screenshots');
const argChrome = process.argv.includes('--chrome') ? process.argv[process.argv.indexOf('--chrome') + 1] : null;
const CHROME = [argChrome, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
if (!CHROME) { console.error('Chrome/Chromium not found - pass --chrome <path>'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
const PORT = 4598;
const server = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', String(PORT), '--no-open'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

const SHOTS = [
  // simple mode (default): overview, tasks, team, usage, settings; "Advanced" views are reached with ?sub= (which switches Advanced on)
  ['01-overview', 'prehlad'], ['02-live-agents', 'live'], ['03-organization', 'org', null, 'tree'], ['13-design-studio', '#tvorba/dizajn/nahlady'], ['04-tokens-cost', 'tokeny'],
  ['05-time-savings', 'uspora'], ['06-effectiveness', 'efektivita'], ['07-approvals', 'schvalenia'], ['08-settings', 'nastavenia'],
  ['10-tasks', 'ulohy'], ['11-usage', 'spotreba'], ['12-overview-advanced', 'prehlad', null, null, 1],
];
function shot(name, theme, w, h, sub, sel, mode, expert) {
  // Chrome headless has a minimum window width (~500 px): for the mobile shot the page is forced to w px with ?w= and the image is cropped
  const win = Math.max(w, 500);
  const url = sub.startsWith('#') ? `http://127.0.0.1:${PORT}/?theme=${theme}${w < 600 ? '&w=' + w : ''}${sub}` // a Mission Control route (hash)
    : `http://127.0.0.1:${PORT}/?sub=${sub}&theme=${theme}${sel ? '&sel=' + sel : ''}${mode ? '&mode=' + mode : ''}${expert ? '&expert=1' : ''}${w < 600 ? '&w=' + w : ''}`;
  const file = join(OUT, `${name}-${theme}${w < 600 ? '-mobile' : ''}.png`);
  const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--window-size=${win},${h}`, '--virtual-time-budget=9000', `--screenshot=${file}`, url], { stdio: 'ignore', timeout: 60000 });
  if (w < win && r.status === 0) spawnSync('sips', ['--cropToHeightWidth', String(h), String(w), file], { stdio: 'ignore' });
  console.log(r.status === 0 ? 'ok  ' : 'FAIL', file);
}
for (const theme of ['dark', 'light']) for (const [n, sub, sel, mode, expert] of SHOTS) shot(n, theme, 1440, 900, sub, sel, mode, expert);
shot('09-overview', 'dark', 390, 844, 'prehlad');
server.kill();
// one Slovak shot (config.language = sk): a second demo server with AIH_DEMO_LANG=sk
const skServer = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--demo', '--port', String(PORT + 1), '--no-open'], { stdio: 'ignore', env: { ...process.env, AIH_DEMO_LANG: 'sk' } });
await new Promise((r) => setTimeout(r, 2500));
{
  const file = join(OUT, '14-overview-sk.png');
  const r = spawnSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,900', '--virtual-time-budget=9000', `--screenshot=${file}`, `http://127.0.0.1:${PORT + 1}/?sub=prehlad&theme=dark`], { stdio: 'ignore', timeout: 60000 });
  console.log(r.status === 0 ? 'ok  ' : 'FAIL', file);
}
skServer.kill();
