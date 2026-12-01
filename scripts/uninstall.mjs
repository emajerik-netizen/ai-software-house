#!/usr/bin/env node
// AI Software House uninstaller. Wrapped by uninstall.sh.
//   node scripts/uninstall.mjs [--dry-run] [--keep-data] [--purge-data]
// Removes only what the install manifest lists. Files you modified are kept and listed.
// settings.json / CLAUDE.md are restored byte-for-byte from the install backup when unchanged since the install,
// otherwise only the AI House entries (marker rule) are removed.
import { readFileSync, writeFileSync, copyFileSync, unlinkSync, rmSync, rmdirSync, mkdirSync, renameSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir, userInfo } from 'node:os';
import { execFileSync } from 'node:child_process';
import { LAUNCH_AGENT_LABEL, launchAgentPath } from './launch-agent.mjs';
import { startupPath } from './startup-win.mjs';
import { sha, readText, removeBlock, MARK_BEGIN, parseArgs, HOOK_MARKER, isInside, STATUSLINE_RE } from './common.mjs';
import { readSettings, stripOurs, serialize, writeAtomic } from './merge-settings.mjs';

const a = parseArgs(process.argv.slice(2));
const DRY = !!a['dry-run'];
const HOME = homedir();
const CLAUDE = join(HOME, '.claude');
const AIH = join(CLAUDE, 'ai-house');
const MANIFEST = join(AIH, 'install-manifest.json');
const SETTINGS = join(CLAUDE, 'settings.json');
const CLAUDE_MD = join(CLAUDE, 'CLAUDE.md');
const log = (s = '') => console.log(s);
const ts = new Date().toISOString().replace(/[:.]/g, '-');
const act = (s, fn) => { log('  ' + s); if (!DRY) fn(); };

let man = null;
try { man = JSON.parse(readFileSync(MANIFEST, 'utf8')); } catch { /* none */ }
log(`AI Software House uninstaller${DRY ? ' (dry run - nothing is changed)' : ''}`);
log(`  target: ${CLAUDE}`);
if (!man) log('  No install manifest found - only AI House hook entries and the CLAUDE.md block will be removed, if present.');

// ---- Control Center: stop a background server first (house.mjs is still present) ----
const house = join(AIH, 'bin', 'house.mjs');
if (existsSync(join(AIH, 'state', 'dashboard.pid.json')) && existsSync(house)) {
  act('Control Center: stopping the background server', () => { try { execFileSync(process.execPath, [house, 'dashboard', '--stop'], { env: { ...process.env, AI_HOUSE_ROOT: AIH }, timeout: 10000, stdio: 'ignore' }); } catch { /* best effort */ } });
}
// ---- settings.json ----
const sCur = readText(SETTINGS);
if (sCur !== null) {
  const orig = man?.settings?.original;
  const unchanged = man && sha(sCur) === man.settings.shaAfter;
  if (unchanged && orig && typeof orig.backup === 'string' && isInside(CLAUDE, resolve(CLAUDE, orig.backup)) && existsSync(join(CLAUDE, orig.backup))) act('settings.json: restored byte-for-byte from the install backup', () => copyFileSync(join(CLAUDE, orig.backup), SETTINGS));
  else if (unchanged && orig && !orig.existed) act('settings.json: removed (it did not exist before the install)', () => unlinkSync(SETTINGS));
  else {
    let cur; try { cur = readSettings(SETTINGS); } catch (e) { console.error('ERROR: ' + e.message); process.exit(1); }
    const next = stripOurs(cur);
    const ours = typeof cur.statusLine?.command === 'string' && STATUSLINE_RE.test(cur.statusLine.command);
    if (ours) { const o = man?.settings?.statusLine?.original; if (o) next.statusLine = o; else delete next.statusLine; }
    act('settings.json: AI House hook entries removed (your other settings are untouched)', () => writeAtomic(SETTINGS, serialize(next)));
  }
} else log('  settings.json: not present');

// ---- CLAUDE.md ----
const mCur = readText(CLAUDE_MD);
if (mCur !== null && mCur.includes(MARK_BEGIN)) {
  const orig = man?.claudeMd?.original;
  const unchanged = man && sha(mCur) === man.claudeMd.shaAfter;
  if (unchanged && orig && typeof orig.backup === 'string' && isInside(CLAUDE, resolve(CLAUDE, orig.backup)) && existsSync(join(CLAUDE, orig.backup))) act('CLAUDE.md: restored byte-for-byte from the install backup', () => copyFileSync(join(CLAUDE, orig.backup), CLAUDE_MD));
  else if (unchanged && orig && !orig.existed) act('CLAUDE.md: removed (it did not exist before the install)', () => unlinkSync(CLAUDE_MD));
  else act('CLAUDE.md: AI House block removed (your text is untouched)', () => writeFileSync(CLAUDE_MD, removeBlock(mCur)));
} else log('  CLAUDE.md: no AI House block');

// ---- manifest files ----
const kept = []; let removed = 0;
for (const f of man?.files || []) {
  if (typeof f.path !== 'string' || !isInside(CLAUDE, resolve(CLAUDE, f.path))) { log('  skipped manifest path outside ~/.claude: ' + String(f.path).slice(0, 80)); continue; }
  const abs = join(CLAUDE, f.path); const cur = readText(abs);
  if (cur === null) continue;
  if (sha(cur) !== f.sha256) { kept.push(f.path); continue; }
  removed++; if (!DRY) unlinkSync(abs);
}
log(`  files: ${removed} removed, ${kept.length} kept because you modified them`);
for (const k of kept) log('    kept: ' + k);

// ---- Control Center: stop a background server, remove the optional LaunchAgent, delete our pid/log files ----
const IS_WIN = process.platform === 'win32';
const LA = IS_WIN ? startupPath(process.env.APPDATA || join(HOME, 'AppData', 'Roaming')) : launchAgentPath(HOME);
if (man?.launchAgent && man.launchAgent.path === LA) {
  const cur = readText(LA);
  if (cur === null) log('  Autostart entry: already gone');
  else if (sha(cur) !== man.launchAgent.sha256) log('  Autostart entry: kept because you modified it: ' + LA);
  else act('Autostart entry removed: ' + LA, () => {
    // unload only for the real user's home (never when a test/other HOME is used) and only if requested not to skip
    if (process.platform === 'darwin' && process.env.AIH_SKIP_LAUNCHCTL !== '1' && HOME === userInfo().homedir) { try { execFileSync('launchctl', ['bootout', `gui/${process.getuid()}/${LAUNCH_AGENT_LABEL}`], { stdio: 'ignore', timeout: 10000 }); } catch { /* not loaded */ } }
    unlinkSync(LA);
  });
}
if (!DRY) { for (const f of ['dashboard.pid.json', 'dashboard.log']) { try { rmSync(join(AIH, 'state', f), { force: true }); } catch { /* ignore */ } } try { rmdirSync(join(AIH, 'state')); } catch { /* not empty or absent */ } }

// ---- data (activity log etc.) ----
const DATA = ['events', 'state', 'manual.json', 'audit.jsonl', 'org.custom.json', 'backups', 'factory-state', 'factory.local.json'];
const present = DATA.filter((d) => existsSync(join(AIH, d)));
if (present.length) {
  if (a['keep-data']) log(`  data kept in place (--keep-data): ${present.join(', ')}`);
  else if (a['purge-data']) act(`data deleted (--purge-data): ${present.join(', ')}`, () => { for (const d of present) rmSync(join(AIH, d), { recursive: true, force: true }); });
  else {
    const dst = join(CLAUDE, 'backups', 'ai-house-data-' + ts);
    act(`data moved to ${dst}: ${present.join(', ')}`, () => { mkdirSync(dst, { recursive: true }); for (const d of present) renameSync(join(AIH, d), join(dst, d)); });
  }
}
if (!DRY) { try { unlinkSync(MANIFEST); } catch { /* none */ } }

// ---- empty folders we created ----
if (!DRY) {
  const dirs = new Set(man?.createdDirs || []);
  for (const d of [...dirs].sort((x, y) => y.length - x.length)) { try { rmdirSync(join(CLAUDE, d)); } catch { /* not empty or gone */ } }
  // folders below ai-house that are now empty
  const prune = (dir) => { try { for (const e of readdirSync(dir)) { const p = join(dir, e); try { if (readdirSync(p).length === 0) rmdirSync(p); else prune(p); } catch { /* file */ } } if (readdirSync(dir).length === 0) rmdirSync(dir); } catch { /* ignore */ } };
  if (man) prune(AIH);
}
log(DRY ? '\nDry run finished. Nothing was changed.' : '\nDone. Open a new Claude Code session. Files you modified were left in place.');
