#!/usr/bin/env node
// AI Software House installer. Wrapped by install.sh.
//   node scripts/install.mjs [--dry-run] [--language en|sk] [--statusline] [--prefix aih-] [--yes] [--force] [--dashboard-autostart[=off]] [--detect-models] [--models-from-gateway] [--choose-models] [--allow-upgrade] [--statusline-node] [--hook-exec]
// Backup -> copy with manifest -> idempotent settings merge -> CLAUDE.md marker block -> optional status line.
// Only the user-scope ~/.claude is touched. HOME is respected (tests use a temporary HOME; on Windows %USERPROFILE%, which os.homedir() reads).
// Windows (beta): run `node scripts\\install.mjs` directly, or via install.cmd / install.ps1. Paths embedded in commands use forward slashes.
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, unlinkSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync, execSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { userInfo } from 'node:os';
import { TIERS, ALIASES, isModelId, isFableFamily, chooseModels, effectiveTierModels, formatTierTable, makeAsk, renderAgentModel, frontmatterModel, withCapabilityDefaults } from '../ai-house/lib/models.mjs';
import { t as msg } from '../ai-house/lib/i18n.mjs';
import { LAUNCH_AGENT_LABEL, launchAgentPath, launchAgentPlist, bootoutCommand } from './launch-agent.mjs';
import { startupPath, startupScript, STARTUP_FILE } from './startup-win.mjs';
import { restoreScriptWin } from './restore-script.mjs';
import { statusLineCommand, toExecFrontmatter } from '../ai-house/lib/platform.mjs';
import { REPO, sha, readText, walk, render, upsertBlock, parseArgs, isInside, toFwd, unsafeEmbeddedChars, STATUSLINE_RE } from './common.mjs';
import { mergeSettings, readSettings, serialize, writeAtomic } from './merge-settings.mjs';

const a = parseArgs(process.argv.slice(2));
const DRY = !!a['dry-run'];
const HOME = homedir();
const CLAUDE = join(HOME, '.claude');
const AIH = join(CLAUDE, 'ai-house');
const SETTINGS = join(CLAUDE, 'settings.json');
const CLAUDE_MD = join(CLAUDE, 'CLAUDE.md');
const MANIFEST = join(AIH, 'install-manifest.json');
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
const log = (s = '') => console.log(s);
const warn = (s) => console.log('WARNING: ' + s);
const die = (s) => { console.error('ERROR: ' + s); process.exit(1); };
const IS_WIN = process.platform === 'win32';
const rel = (abs) => (IS_WIN ? toFwd(abs.slice(CLAUDE.length + 1)) : abs.slice(CLAUDE.length + 1)); // manifest paths always use '/'
const fwd = (p) => (IS_WIN ? toFwd(p) : p);
const ts = new Date().toISOString().replace(/[:.]/g, '-');

// ---- 1. preflight ----
if (IS_WIN) log('NOTE: Windows support is BETA (tested in CI on windows-latest, limited real-world testing). Please report problems: https://github.com/emajerik-netizen/ai-software-house/issues\n');
if (Number(process.versions.node.split('.')[0]) < 18) die(`Node >= 18 is required (found ${process.versions.node}).`);
const cmpVer = (x, y) => { const p = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0); const [A, B] = [p(x), p(y)]; for (let i = 0; i < 3; i++) if ((A[i] || 0) !== (B[i] || 0)) return (A[i] || 0) - (B[i] || 0); return 0; };
let claudeVer = null;
try { claudeVer = (/(\d+\.\d+\.\d+)/.exec((IS_WIN ? execSync('claude --version', { timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }) : execFileSync('claude', ['--version'], { timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] })).toString()) || [])[1] || null; } catch { /* not found */ }
if (!claudeVer) warn('`claude` was not found on PATH - continuing; the hooks only run inside Claude Code.');
else if (cmpVer(claudeVer, pkg.claudeCode.min) < 0 && !a.force) console.warn(`WARNING: Claude Code CLI ${claudeVer} is older than the version AI House was tested with (${pkg.claudeCode.min}). Installing anyway; if hooks misbehave run \`claude update\`. Note: the VS Code extension bundles its own Claude Code – this check looks at the \`claude\` command on PATH.`);
let settings;
try { settings = readSettings(SETTINGS); } catch (e) { die(e.message); }
if (typeof settings !== 'object' || Array.isArray(settings)) die(`${SETTINGS} must contain a JSON object.`);

const oldManifest = (() => { try { return JSON.parse(readFileSync(MANIFEST, 'utf8')); } catch { return null; } })();
const inClaude = (r) => typeof r === 'string' && r !== '' && isInside(CLAUDE, resolve(CLAUDE, r));
const oldFiles = new Map((oldManifest?.files || []).filter((f) => inClaude(f.path)).map((f) => [f.path, f])); // manifest paths outside ~/.claude are ignored
const existingCfg = (() => { try { return JSON.parse(readFileSync(join(AIH, 'config.json'), 'utf8')); } catch { return {}; } })();
const language = a.language === 'sk' || a.language === 'en' ? a.language : (a.language ? die('--language must be en or sk') : (existingCfg.language === 'sk' ? 'sk' : 'en'));
// the advisor model: any valid model id (a gateway model too); a gateway install defaults it to the top tier model after detection (plan 4.1)
const advisorExisting = isModelId(existingCfg.advisorModel) || existingCfg.advisorModel === 'inherit' ? existingCfg.advisorModel : null;
let advisorModel = advisorExisting || 'opus';
const prefix = typeof a.prefix === 'string' ? a.prefix : null;
if (prefix && !/^[a-z][a-z0-9-]{0,20}$/.test(prefix)) die('--prefix must look like aih-');
// ---- 1b. model availability (optional): which models can this plan use? Agents get a model map instead of failing with model_not_found ----
// v0.4: roles (tiers) -> models. With a gateway (ANTHROPIC_BASE_URL) the models are discovered, ranked per role by name heuristics and
// verified with one tiny `claude -p` request each (top 2 per role); without one the Anthropic aliases are probed.
//   --detect-models           probe without asking          --models-from-gateway   use the gateway's models (no probes unless --detect-models)
//   --choose-models           pick every role by hand (interactive only)       --allow-upgrade   accept a stronger/more expensive model for lower roles
let detected = null; // { tierModels, availability, modelSource, gateway, discovered }
const detectFlag = !!a['detect-models'] && a['detect-models'] !== 'off';
const fromGateway = !!a['models-from-gateway'];
const interactiveInstall = !a.yes && !DRY && !!process.stdin.isTTY;
const wantDetect = detectFlag || fromGateway;
if (!DRY && (wantDetect || (interactiveInstall && a['detect-models'] !== 'off'))) {
  if (!claudeVer) { if (wantDetect) warn('model detection skipped: `claude` was not found on PATH.'); }
  else {
    const rl = interactiveInstall ? makeAsk() : null;
    try { detected = await chooseModels({ useGateway: fromGateway ? true : undefined, choose: !!a['choose-models'], allowUpgrade: !!a['allow-upgrade'], detect: detectFlag ? true : 'ask', interactive: interactiveInstall, ask: rl?.ask, log: (s) => console.log(s), advisor: advisorModel, settingsFile: SETTINGS, lang: language }); }
    finally { rl?.close(); }
  }
}
// a gateway has no Claude aliases: unless the owner picked a non-alias advisor, the advisor follows the top tier model
if (detected && detected.modelSource === 'gateway' && detected.tierModels.top && (!advisorExisting || ALIASES.includes(advisorExisting))) {
  if (isFableFamily(detected.tierModels.top)) console.log(`Advisor model kept as "${advisorModel}": the gateway's top model (${detected.tierModels.top}) is Fable-family, which is an opt-in. To use it, set "advisorModel" in config.json by hand after an approval.`);
  else advisorModel = detected.tierModels.top;
}
// config keys written by detection (never a token or a URL with credentials: only the gateway ORIGIN)
function applyDetected(c) {
  c.availableModels = detected.availability; c.tierAlternatives = Object.fromEntries(Object.entries(detected.alternatives || {}).filter(([, l]) => l.length)); c.tierModels = detected.tierModels; c.modelSource = detected.modelSource; delete c.modelMap;
  if (detected.gateway) { c.gateway = detected.gateway; if (detected.discovered?.length) c.discoveredModels = detected.discovered; } else { delete c.gateway; delete c.discoveredModels; }
  if (detected.modelSource === 'gateway') { c.tierFilled = detected.tierFilled || {}; if (!advisorExisting || ALIASES.includes(advisorExisting)) c.advisorModel = advisorModel; } else delete c.tierFilled;
  c.modelCapabilities = withCapabilityDefaults(c.modelCapabilities, Object.values(detected.tierModels)); // Anthropic / claude-* ids: vision + tools true; gateway ids: unknown
}
const tierModels = detected ? detected.tierModels : effectiveTierModels(existingCfg, advisorModel);
const shippedOrg = JSON.parse(readFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), 'utf8'));
const agentTiers = Object.fromEntries((shippedOrg.nodes || []).filter((n) => n.kind === 'agent' && TIERS.includes(n.tier)).map((n) => [n.id, n.tier]));
const baseModels = {};
const NODE = process.execPath;
// these paths are embedded into hook commands and shell scripts; characters that could break quoting are refused
// (Windows: backslashes are fine, they are written as '/'; % and ! are refused because cmd.exe expands them inside quotes)
for (const [what, v] of [['HOME', HOME], ['Node path', NODE]]) { const bad = unsafeEmbeddedChars(v); if (bad) die(`Your ${what} (${v.replace(/[\n\r]/g, '?')}) contains the character ${JSON.stringify(bad)}, which cannot be embedded safely in hook commands. Use a path without quotes, $, backticks${IS_WIN ? ', % or !' : ' or backslashes'}.`); }
// what gets embedded into settings.json commands, launcher scripts and templates: forward slashes on Windows (see docs/INSTALL.md)
const NODEF = fwd(NODE); const AIHF = fwd(AIH);
const vars = { NODE: NODEF, AIH: AIHF, NODE_WIN: NODE.replace(/\//g, '\\'), AIH_WIN: AIH.replace(/\//g, '\\'), ADVISOR_MODEL: advisorModel, LANGUAGE: language === 'sk' ? 'Slovak' : 'English' };
const HOOK_EXEC = IS_WIN || !!a['hook-exec']; // hooks in exec form {command: node, args: [script]}: no shell, so Git Bash and PowerShell behave the same
const NODE_SL = IS_WIN || !!a['statusline-node']; // status line implementation: Node script (Windows, or opt-in everywhere) or the bash wrapper

// ---- 2. build the desired file set ----
const desired = [];        // { abs, content, kind }
const report = { created: [], updated: [], same: [], kept: [], collisions: [], prefixed: [] };
const renamed = {};

function classify(abs, content, kind) {
  const r = rel(abs); const cur = readText(abs);
  const mine = oldFiles.get(r);
  if (cur === null) return 'create';
  if (cur === content) return 'same';
  if (mine && sha(cur) === mine.sha256) return 'update';          // our own earlier version, unmodified
  if (mine) return 'kept';                                         // we installed it, the user modified it
  return kind === 'default' ? 'kept' : 'collision';               // foreign file with the same name
}

function addFile(abs, content, kind, { collisionAlt } = {}) {
  let c = classify(abs, content, kind);
  if (c === 'collision' && prefix && collisionAlt) {
    const alt = collisionAlt();
    report.prefixed.push(`${rel(abs)} -> ${rel(alt.abs)}`);
    renamed[alt.id] = alt.newId;
    const c2 = classify(alt.abs, alt.content, kind);
    desired.push({ abs: alt.abs, content: alt.content, kind, state: c2 });
    report[{ create: 'created', update: 'updated', same: 'same', kept: 'kept', collision: 'collisions' }[c2]].push(rel(alt.abs));
    return;
  }
  if (kind === 'default' && c !== 'create') { report.same.push(rel(abs)); return; } // defaults are never overwritten
  if (c === 'collision') { report.collisions.push(rel(abs)); return; }
  if (c === 'kept') { report.kept.push(rel(abs)); return; }
  desired.push({ abs, content, kind, state: c });
  report[{ create: 'created', update: 'updated', same: 'same' }[c]].push(rel(abs));
}

// agents
for (const f of walk(join(REPO, 'agents')).filter((x) => x.endsWith('.md'))) {
  const id = f.slice(0, -3); const rendered = (HOOK_EXEC ? toExecFrontmatter : (x) => x)(render(readFileSync(join(REPO, 'agents', f), 'utf8'), vars)); baseModels[id] = frontmatterModel(rendered) || 'inherit'; const content = renderAgentModel(rendered, tierModels[agentTiers[id]]);
  addFile(join(CLAUDE, 'agents', f), content, 'agent', { collisionAlt: () => ({ id, newId: prefix + id, abs: join(CLAUDE, 'agents', prefix + f), content: content.replace(/^name:\s*.+$/m, 'name: ' + prefix + id) }) });
}
// skills
for (const f of walk(join(REPO, 'skills'))) {
  const top = f.split('/')[0]; const content = render(readFileSync(join(REPO, 'skills', f), 'utf8'), vars);
  const skillCollides = !oldFiles.has('skills/' + f) && existsSync(join(CLAUDE, 'skills', f)) && readText(join(CLAUDE, 'skills', f)) !== content;
  if (skillCollides && prefix && f.endsWith('SKILL.md')) {
    const nf = prefix + f; addFile(join(CLAUDE, 'skills', f), content, 'skill', { collisionAlt: () => ({ id: top, newId: prefix + top, abs: join(CLAUDE, 'skills', nf), content: content.replace(/^name:\s*.+$/m, 'name: ' + prefix + top) }) });
  } else addFile(join(CLAUDE, 'skills', f), content, 'skill');
}
// ai-house runtime
for (const sub of ['hooks', 'lib', 'bin', 'templates', 'factory']) for (const f of walk(join(REPO, 'ai-house', sub))) if (IS_WIN || !/\.(cmd|ps1)$/.test(f)) addFile(join(AIH, sub, f), render(readFileSync(join(REPO, 'ai-house', sub, f), 'utf8'), vars), 'aih');
for (const f of walk(join(REPO, 'dashboard'))) addFile(join(AIH, 'dashboard', f), readFileSync(join(REPO, 'dashboard', f), 'utf8'), 'aih');
for (const f of ['MANUAL.md', 'METRICS.md', 'PROTOCOL.md']) addFile(join(AIH, 'docs', f), readFileSync(join(REPO, 'docs', f), 'utf8'), 'aih');
if (NODE_SL) addFile(join(AIH, 'statusline.mjs'), render(readFileSync(join(REPO, 'statusline', 'aih-statusline.mjs'), 'utf8'), vars), 'aih');
else addFile(join(AIH, 'statusline.sh'), render(readFileSync(join(REPO, 'statusline', 'aih-statusline.sh'), 'utf8'), vars), 'aih');
addFile(join(AIH, 'models-base.json'), JSON.stringify(baseModels, null, 2) + '\n', 'aih'); // the models the agents ask for before the map is applied
addFile(join(AIH, 'agent-tiers.json'), JSON.stringify(agentTiers, null, 2) + '\n', 'aih'); // the role tier of each shipped agent (custom agents declare theirs in org.custom.json)
// defaults (only if missing)
const cfgDefault = JSON.parse(readFileSync(join(REPO, 'ai-house', 'defaults', 'config.json'), 'utf8'));
cfgDefault.language = language; cfgDefault.advisorModel = advisorModel; cfgDefault.nodePath = NODEF;
if (detected) applyDetected(cfgDefault);
addFile(join(AIH, 'config.json'), JSON.stringify(cfgDefault, null, 2) + '\n', 'default');
let orgText = readFileSync(join(REPO, 'ai-house', 'defaults', 'org.json'), 'utf8');
if (Object.keys(renamed).length) { const o = JSON.parse(orgText); for (const n of o.nodes) { if (renamed[n.id]) n.id = renamed[n.id]; if (renamed[n.reportsTo]) n.reportsTo = renamed[n.reportsTo]; } orgText = JSON.stringify(o, null, 2) + '\n'; }
addFile(join(AIH, 'org.json'), orgText, 'default');
addFile(join(AIH, 'pricing.json'), readFileSync(join(REPO, 'ai-house', 'defaults', 'pricing.json'), 'utf8'), 'default');

// files installed earlier but not shipped any more: remove when unmodified
const desiredRel = new Set(desired.map((d) => rel(d.abs)));
const stale = [...oldFiles.values()].filter((f) => !desiredRel.has(f.path) && !report.same.includes(f.path) && !report.kept.includes(f.path) && readText(join(CLAUDE, f.path)) !== null && sha(readText(join(CLAUDE, f.path))) === f.sha256);

// ---- 2b. optional macOS LaunchAgent for the Control Center (default OFF, user level, 127.0.0.1 only) ----
const AUTOSTART_NAME = IS_WIN ? 'Startup-folder entry' : 'LaunchAgent';
const LA_PATH = IS_WIN ? startupPath(process.env.APPDATA || join(HOME, 'AppData', 'Roaming')) : launchAgentPath(HOME);
const LA_TEXT = IS_WIN ? startupScript({ node: NODE, aih: AIH }) : launchAgentPlist({ node: NODE, aih: AIH });
const oldLA = oldManifest?.launchAgent && oldManifest.launchAgent.path === LA_PATH ? oldManifest.launchAgent : null;
let laAction = 'none'; let laNote = `not installed (default; enable with --dashboard-autostart on macOS and Windows)`;
if (a['dashboard-autostart'] === 'off') {
  if (oldLA && readText(LA_PATH) !== null && sha(readText(LA_PATH)) === oldLA.sha256) { laAction = 'remove'; laNote = 'will be removed'; }
  else laNote = oldLA ? 'left in place (you modified it)' : 'not installed';
} else if (a['dashboard-autostart']) {
  if (process.platform !== 'darwin' && !IS_WIN) { laNote = 'skipped: --dashboard-autostart is available on macOS and Windows (a systemd --user unit for Linux is documented in docs/INSTALL.md)'; }
  else {
    const cur = readText(LA_PATH);
    if (cur === null) { laAction = 'write'; laNote = `will be created: ${LA_PATH}`; }
    else if (cur === LA_TEXT) { laAction = oldLA ? 'keep' : 'adopt'; laNote = 'already installed'; }
    else if (oldLA && sha(cur) === oldLA.sha256) { laAction = 'write'; laNote = 'will be updated'; }
    else laNote = `skipped: ${LA_PATH} exists and was not created by this installer`;
  }
} else if (oldLA) { laAction = 'keep'; laNote = 'installed earlier (kept; remove it with --dashboard-autostart=off)'; }

// ---- 3. status line decision ----
let statusLineCmd = null; let statusNote = 'not changed (re-run with --statusline to enable)';
const wrapperCmd = NODE_SL ? statusLineCommand(process.platform, NODE, `${AIH}/statusline.mjs`) : `bash "${AIHF}/statusline.sh"`;
let chainCmd = null; let originalStatusLine = oldManifest?.settings?.statusLine?.original ?? null;
if (a.statusline) {
  const cur = settings.statusLine;
  if (!cur) { statusLineCmd = wrapperCmd; statusNote = 'enabled (no previous status line)'; }
  else if (typeof cur.command === 'string' && STATUSLINE_RE.test(cur.command)) { statusLineCmd = wrapperCmd; statusNote = 'already enabled'; }
  else {
    let ok = !!a.yes;
    if (!ok && process.stdin.isTTY && !DRY) { const rl = createInterface({ input: process.stdin, output: process.stdout }); ok = await new Promise((res) => rl.question(`You already have a status line (${cur.command || JSON.stringify(cur)}). Chain it behind the AI House wrapper? [y/N] `, (x) => { rl.close(); res(/^y/i.test(x)); })); }
    if (ok && cur.type === 'command' && typeof cur.command === 'string') { statusLineCmd = wrapperCmd; chainCmd = cur.command; originalStatusLine = cur; statusNote = 'enabled; your existing status line is chained'; }
    else statusNote = 'skipped: you already have a status line (confirm with --yes to chain it, or add the snapshot call by hand - see README)';
  }
} else if (settings.statusLine && STATUSLINE_RE.test(String(settings.statusLine.command || ''))) { statusLineCmd = wrapperCmd; statusNote = 'already enabled'; }

// Windows: the status line command is `node "<script>"` (statusLine has no args field), so `node` must resolve from PATH in the shell Claude Code uses
if (IS_WIN && statusLineCmd) { try { execSync('node -v', { stdio: 'ignore', timeout: 8000, windowsHide: true }); } catch { die('The Windows status line runs `node` from your PATH, but `node` was not found on PATH in this terminal. Add Node.js to your PATH (or reinstall Node.js with "Add to PATH"), open a new terminal and run the installer again - or install without --statusline.'); } }

// ---- 4. settings + CLAUDE.md texts ----
const settingsNext = serialize(mergeSettings(settings, { node: NODEF, aih: AIHF, statusLine: statusLineCmd, exec: HOOK_EXEC }));
const settingsCur = readText(SETTINGS);
const blockText = render(readFileSync(join(REPO, 'claude-md', 'block.md'), 'utf8'), vars);
const mdCur = readText(CLAUDE_MD);
const mdNext = upsertBlock(mdCur ?? '', blockText);

// ---- 5. print the plan ----
log(`AI Software House installer${DRY ? ' (dry run - nothing is written)' : ''}`);
log(`  target: ${CLAUDE}`);
log(`  node: ${NODE} · claude: ${claudeVer || 'not found'} · language: ${language} · advisor model: ${advisorModel}`);
log(`  files: ${report.created.length} new, ${report.updated.length} updated, ${report.same.length} unchanged, ${report.kept.length} kept (you modified them), ${report.collisions.length} skipped (name collision)`);
for (const c of report.collisions) log(`    collision, skipped: ${c}  (use --prefix aih- to install under another name)`);
for (const c of report.kept) log(`    kept (modified by you): ${c}`);
for (const c of report.prefixed) log(`    prefixed: ${c}`);
if (stale.length) log(`  obsolete files to remove: ${stale.length}`);
log(`  settings.json: ${settingsCur === settingsNext ? 'unchanged' : 'hooks merged (foreign hooks and permissions untouched)'}`);
log(`  CLAUDE.md: ${mdCur === mdNext ? 'unchanged' : mdCur === null ? 'created with the AI House block' : 'AI House block added/updated between markers'}`);
log(`  status line: ${statusNote}`);
log(`  models: ${detected ? 'detected (table below)' : wantDetect ? 'would be detected with a few tiny requests' : Object.keys(tierModels).length ? 'kept your tier models ' + JSON.stringify(tierModels) : 'not checked (use --detect-models)'}`);
log(`  dashboard autostart (${AUTOSTART_NAME}): ${laNote}`);
if (DRY) { log('\nDry run finished. No file was written.'); process.exit(0); }

// ---- 6. execute ----
const createdDirs = [];
const ensureDir = (d) => { const chain = []; let x = d; while (x.startsWith(CLAUDE) && !existsSync(x)) { chain.unshift(x); x = dirname(x); } for (const c of chain) { mkdirSync(c); createdDirs.push(rel(c)); } };
const backupDir = join(CLAUDE, 'backups', 'ai-house-' + ts);
const backedUp = []; const createdFiles = [];
function backup(abs) {
  if (!existsSync(abs)) return null;
  const dst = join(backupDir, rel(abs)); mkdirSync(dirname(dst), { recursive: true }); copyFileSync(abs, dst); backedUp.push(rel(abs)); return rel(dst);
}
const changing = desired.filter((d) => d.state !== 'same');
for (const d of changing) {
  const existed = existsSync(d.abs);
  if (existed) backup(d.abs); else { ensureDir(dirname(d.abs)); createdFiles.push(rel(d.abs)); }
  writeFileSync(d.abs, d.content);
  if (!IS_WIN && (/\.sh$/.test(d.abs) || /\/ai-house\/bin\/[^/]+$/.test(d.abs))) chmodSync(d.abs, 0o755);
}
for (const s of stale) { backup(join(CLAUDE, s.path)); try { unlinkSync(join(CLAUDE, s.path)); } catch { /* ignore */ } }

// config.json: chain the user's own status line (our own file, so patching is fine)
const cfgPath = join(AIH, 'config.json');
const cfgPatched = !!(chainCmd || detected);
// An existing config.json that is not ours (user-made, or edited since) is backed up first and is claimed in the manifest only if
// this run created it or it still matched the hash we recorded earlier; otherwise uninstall leaves it alone.
const cfgRel = rel(cfgPath); const cfgTextBefore = readText(cfgPath);
const cfgOurs = cfgPatched && cfgTextBefore !== null && (createdFiles.includes(cfgRel) || (oldFiles.has(cfgRel) && oldFiles.get(cfgRel).sha256 === sha(cfgTextBefore)));
if (cfgPatched && cfgTextBefore !== null && !createdFiles.includes(cfgRel)) backup(cfgPath);
if (cfgPatched) { const c = JSON.parse(readFileSync(cfgPath, 'utf8')); if (chainCmd) c.statuslineChain = chainCmd; if (detected) applyDetected(c); writeFileSync(cfgPath, JSON.stringify(c, null, 2) + '\n'); }

// settings.json
const firstOriginal = oldManifest?.settings?.original;
let settingsOriginal = firstOriginal ?? { existed: settingsCur !== null, backup: null };
if (settingsCur !== settingsNext) {
  const bk = backup(SETTINGS);
  if (!firstOriginal) settingsOriginal = { existed: settingsCur !== null, backup: bk };
  else if (settingsCur === null) settingsOriginal = { existed: false, backup: null };
  if (settingsCur === null) createdFiles.push(rel(SETTINGS));
  writeAtomic(SETTINGS, settingsNext);
}
// CLAUDE.md
const mdFirst = oldManifest?.claudeMd?.original;
let mdOriginal = mdFirst ?? { existed: mdCur !== null, backup: null };
if (mdCur !== mdNext) {
  const bk = backup(CLAUDE_MD);
  if (!mdFirst) mdOriginal = { existed: mdCur !== null, backup: bk };
  if (mdCur === null) createdFiles.push(rel(CLAUDE_MD));
  mkdirSync(CLAUDE, { recursive: true });
  writeFileSync(CLAUDE_MD, mdNext);
}

// LaunchAgent (written, never loaded: it starts at the next login, or load it yourself as printed below)
const createdExternal = [];
let launchAgent = oldLA;
if (laAction === 'write') {
  const laExisted = existsSync(LA_PATH);
  mkdirSync(dirname(LA_PATH), { recursive: true }); ensureDir(join(AIH, 'state'));
  writeFileSync(LA_PATH, LA_TEXT); if (!laExisted) createdExternal.push(LA_PATH);
  launchAgent = { path: LA_PATH, sha256: sha(LA_TEXT) };
} else if (laAction === 'adopt') launchAgent = { path: LA_PATH, sha256: sha(LA_TEXT) };
else if (laAction === 'remove') {
  // unload first, but only for the real user's home (never with a test HOME); otherwise print the command
  const real = process.platform === 'darwin' && process.env.AIH_SKIP_LAUNCHCTL !== '1' && HOME === userInfo().homedir;
  if (real) { try { execFileSync('launchctl', ['bootout', `gui/${process.getuid()}/${LAUNCH_AGENT_LABEL}`], { stdio: 'ignore', timeout: 10000 }); } catch { /* not loaded */ } }
  else if (process.platform === 'darwin') log(`  Note: if the LaunchAgent is loaded, unload it with: ${bootoutCommand()}`);
  try { unlinkSync(LA_PATH); } catch { /* gone */ } launchAgent = null;
}

// manifest (no timestamps other than the first install, so a re-run is byte-identical)
const fileEntries = new Map();
for (const d of [...desired]) fileEntries.set(rel(d.abs), { path: rel(d.abs), sha256: sha(d.content), kind: d.kind });
for (const [p, f] of oldFiles) if (!fileEntries.has(p) && !stale.some((s) => s.path === p) && readText(join(CLAUDE, p)) !== null) fileEntries.set(p, f); // kept files stay tracked
if (cfgOurs) fileEntries.set('ai-house/config.json', { path: 'ai-house/config.json', sha256: sha(readFileSync(cfgPath)), kind: 'default' });
const manifest = {
  version: pkg.version, installedAt: oldManifest?.installedAt || new Date().toISOString(), node: NODE, aih: AIH, language,
  files: [...fileEntries.values()].sort((x, y) => x.path.localeCompare(y.path)),
  createdDirs: [...new Set([...(oldManifest?.createdDirs || []), ...createdDirs])],
  settings: { original: settingsOriginal, shaAfter: sha(readFileSync(SETTINGS)), statusLine: { original: originalStatusLine } },
  claudeMd: { original: mdOriginal, shaAfter: sha(readFileSync(CLAUDE_MD)) },
  renamed: { ...(oldManifest?.renamed || {}), ...renamed },
  ...(launchAgent ? { launchAgent } : {}),
};
mkdirSync(AIH, { recursive: true });
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

// restore.sh inside the backup folder (only when something was backed up / created in this run)
if (IS_WIN && (backedUp.length || createdFiles.length || createdExternal.length)) {
  mkdirSync(backupDir, { recursive: true });
  writeFileSync(join(backupDir, 'restore.ps1'), restoreScriptWin({ claude: CLAUDE, backedUp, createdFiles, createdExternal, createdDirs, manifestRel: rel(MANIFEST) }));
  log(`\nBackup: ${backupDir}  (restore.ps1 inside; run: powershell -ExecutionPolicy Bypass -File restore.ps1)`);
} else if (backedUp.length || createdFiles.length || createdExternal.length) {
  mkdirSync(backupDir, { recursive: true });
  const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  const lines = ['#!/bin/bash', '# Generated by the AI Software House installer. Restores the files it overwrote and removes the files it created.', '# It touches only the paths listed below - never whole folders such as ~/.claude/agents or ~/.claude/skills.', 'set -e', `CLAUDE=${q(CLAUDE)}`, 'BK="$(cd "$(dirname "$0")" && pwd)"'];
  for (const p of backedUp) lines.push(`mkdir -p "$(dirname "$CLAUDE"/${q(p)})" && cp -p "$BK"/${q(p)} "$CLAUDE"/${q(p)}`);
  for (const p of createdFiles) lines.push(`rm -f "$CLAUDE"/${q(p)}`);
  for (const p of createdExternal) {
    if (p === LA_PATH) lines.push(process.platform === 'darwin' && process.env.AIH_SKIP_LAUNCHCTL !== '1' && HOME === userInfo().homedir ? `${bootoutCommand()} 2>/dev/null || true` : `echo ${q('If the LaunchAgent is loaded, unload it with: ' + bootoutCommand())}`);
    lines.push(`rm -f ${q(p)}`);
  }
  lines.push(`rm -f "$CLAUDE"/${q(rel(MANIFEST))}`);
  for (const d of [...createdDirs].reverse()) lines.push(`rmdir "$CLAUDE"/${q(d)} 2>/dev/null || true`);
  lines.push('echo "AI House files restored. Open a new Claude Code session."');
  writeFileSync(join(backupDir, 'restore.sh'), lines.join('\n') + '\n'); chmodSync(join(backupDir, 'restore.sh'), 0o755);
  log(`\nBackup: ${backupDir}  (restore.sh inside)`);
}
if (detected) {
  const byTier = Object.fromEntries(TIERS.map((t) => [t, Object.keys(agentTiers).filter((n) => agentTiers[n] === t).map((n) => renamed[n] || n)]));
  log(msg('cli.i.avail', { source: detected.modelSource, gw: detected.gateway ? ', gateway ' + detected.gateway : '' }, language));
  log(formatTierTable(detected.tierModels, detected.availability, byTier, language));
  if (detected.modelSource === 'gateway') log(msg('cli.i.suggestion', {}, language));
  log(msg('cli.i.newsessions', {}, language));
  log(msg('cli.i.unknown', {}, language));
}
log(msg('cli.i.done', {}, language));
if (IS_WIN) {
  log(`  Control Center:  "${join(AIH, 'bin', 'aih.cmd')}" dashboard      (opens it in your browser; stop: aih dashboard --stop)`);
  log(`  Optional:        add ${join(AIH, 'bin')} to your user PATH (Settings > System > About > Advanced system settings > Environment Variables) to type just: aih dashboard`);
} else {
  log(`  Control Center:  ${join(AIH, 'bin', 'aih')} dashboard      (opens it in your browser; stop: aih dashboard --stop)`);
  log(`  Optional alias:  echo 'alias aih="${join(AIH, 'bin', 'aih')}"' >> ~/.zshrc      (or add ${join(AIH, 'bin')} to your PATH)`);
}
log('  Or in Claude Code: /sh-dashboard');
if (launchAgent && laAction !== 'none' && IS_WIN) log(`  Autostart: ${STARTUP_FILE} written to your Startup folder (${LA_PATH}). It starts the Control Center at your next login; remove with --dashboard-autostart=off or the uninstaller.`);
else if (launchAgent && laAction !== 'none') log(`  Autostart: LaunchAgent ${LAUNCH_AGENT_LABEL} written (not loaded). It starts at your next login; to start it now: launchctl bootstrap gui/$(id -u) "${LA_PATH}"`);
if (!a.statusline) log('  Optional: re-run with --statusline to record subscription usage from the status line.');
