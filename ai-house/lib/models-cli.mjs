// `aih models` - show / set / detect / reset the role -> model assignment. Used by bin/house.mjs.
//   aih models                               tiers -> model, availability, source, agents
//   aih models set <tier>=<model-id> [...] [--force]
//   aih models detect [--gateway] [--choose-models] [--allow-upgrade]
//   aih models reset                         back to the models written in the agent files (shipped defaults)
//   aih models set-cap <id> vision=yes|no tools=yes|no      record what a (gateway) model can do (config.modelCapabilities)
//   aih models check --tools [--model <id>]  OWNER-RUN, never automatic: one tiny `claude -p` in an empty temp dir; result tools:true|false
//   aih models env                           PRINT ONLY the settings.json env lines that point Claude Code's model aliases at tierModels
// Exit codes: 0 ok (a `check --tools` that ran and recorded true OR false is 0) · 1 refused / failed / inconclusive check · 2 usage error.
// Changes are backed up and audited (manage.mjs) and apply to NEW Claude Code sessions. Texts follow config.language (messages/{en,sk}.json).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, renameSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { TIERS, ALIASES, isModelId, chooseModels, formatTierTable, makeAsk, defaultCapabilities, aliasEnv, ALIAS_ENV_KEYS, buildClaudeInvocation, classifyProbe } from './models.mjs';
import { t, currentLanguage } from './i18n.mjs';
import * as M from './manage.mjs';

const CONFIG_FILE = () => join(M.ROOT, 'config.json');
const readCfg = () => { try { const v = JSON.parse(readFileSync(CONFIG_FILE(), 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
// own small writer (atomic, audited): manage.mjs has no setter for these keys and is not ours to change
function patchConfig(patch, action, by = 'cli') {
  const c = readCfg(); M.audit(action, { keys: Object.keys(patch) }, by);
  const next = { ...c, ...patch }; mkdirSync(M.ROOT, { recursive: true });
  const tmp = CONFIG_FILE() + '.' + process.pid + '.tmp'; writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n'); renameSync(tmp, CONFIG_FILE());
  return next;
}
const YESNO = { yes: true, no: false };

export const modelsUsage = (lang = currentLanguage()) => t('cli.mc.usage', { tiers: TIERS.join(', ') }, lang) + '\n' + t('models.usage.extra', {}, lang);
export const MODELS_USAGE = modelsUsage('en');

export async function modelsCommand({ sub, rest = [], out, error, lang = currentLanguage() }) {
  const L = (k, v) => t(k, v, lang);
  const has = (n) => rest.includes('--' + n);
  const REASONS = { 'changed by hand': 'cli.mc.hand', 'not installed by AI House': 'cli.mc.notours' };
  const show = () => {
    const o = M.tierOverview();
    out.push(L('cli.mc.header', { source: o.source, gw: o.gateway ? ' (' + o.gateway + ')' : '', note: o.checked ? '' : L('cli.mc.notchecked') }));
    for (const tier of TIERS) {
      const m = o.tierModels[tier];
      out.push(`  ${tier.padEnd(9)} ${(m || L('cli.m.shipped')).padEnd(30)} ${m ? (o.availability[m] || L('cli.m.notchecked')).padEnd(12) : ''.padEnd(12)} ${o.agents[tier].join(', ')}`.trimEnd());
      if ((o.alternatives[tier] || []).length) out.push(L('cli.mc.alt', { list: o.alternatives[tier].join(', ') }));
    }
    if (o.custom.length) out.push(L('cli.mc.custom', { list: o.custom.map((c) => `${c.name}=${c.tier}`).join(', ') }));
    if (o.legacy) out.push(L('cli.mc.legacy'));
    out.push(L('cli.mc.change', { tiers: TIERS.join(', ') }));
  };
  const report = (r) => {
    for (const x of r.changed) out.push(`  ${x.name}: ${x.from} -> ${x.to}`);
    for (const x of r.skipped) out.push(L('cli.mc.kept', { name: x.name, model: x.model, reason: REASONS[x.reason] ? L(REASONS[x.reason]) : x.reason }));
    out.push(L('cli.mc.applies', { when: r.restartNeeded === 'a new Claude Code session' ? L('cli.mc.newsession') : r.restartNeeded }));
  };
  if (!sub) { show(); return; }
  if (sub === 'set') {
    const pairs = rest.filter((x) => x.includes('='));
    if (!pairs.length) { error(modelsUsage(lang)); return 2; }
    const o = M.tierOverview(); const next = { ...o.tierModels }; const known = new Set([...ALIASES, ...o.discovered, ...Object.keys(o.availability)]);
    for (const p of pairs) {
      const i = p.indexOf('='); const tier = p.slice(0, i), id = p.slice(i + 1);
      if (!TIERS.includes(tier)) { error(L('cli.mc.e.tier', { tier: tier.slice(0, 20), tiers: TIERS.join('|') })); return 2; }
      if (!isModelId(id)) { error(L('cli.mc.e.id')); return 2; }
      if (!known.has(id) && !/^claude-/.test(id) && !has('force')) { error(L('cli.mc.e.known', { id })); return 2; }
      next[tier] = id;
    }
    report(M.setTierModels(next, 'cli', { modelSource: o.source }));
    return;
  }
  if (sub === 'set-cap') {
    const [id, ...pairs] = rest.filter((x) => !x.startsWith('--'));
    if (!id || !pairs.length) { error(modelsUsage(lang)); return 2; }
    if (!isModelId(id)) { error(L('cli.mc.e.id')); return 2; }
    const upd = {};
    for (const p of pairs) {
      const i = p.indexOf('='); const k = p.slice(0, i), v = p.slice(i + 1);
      if (i < 1 || !['vision', 'tools'].includes(k) || !Object.hasOwn(YESNO, v)) { error(L('models.cap.bad', { pair: p.slice(0, 40) })); return 2; }
      upd[k] = YESNO[v];
    }
    const cfg = readCfg(); const all = cfg.modelCapabilities && typeof cfg.modelCapabilities === 'object' && !Array.isArray(cfg.modelCapabilities) ? cfg.modelCapabilities : {};
    const entry = { ...defaultCapabilities(id), ...(Object.hasOwn(all, id) && all[id] && typeof all[id] === 'object' ? all[id] : {}), ...upd };
    patchConfig({ modelCapabilities: { ...all, [id]: entry } }, 'config.modelCapabilities');
    out.push(L('models.cap.ok', { id, vision: String(entry.vision), tools: String(entry.tools) }));
    return;
  }
  if (sub === 'env') {
    const tm = M.tierOverview().tierModels; const env = aliasEnv(tm);
    if (!Object.keys(env).length) { error(L('models.env.none')); return 1; }
    out.push(L('models.env.head'));
    out.push('"env": {'); const keys = ALIAS_ENV_KEYS.filter((k) => env[k]);
    keys.forEach((k, i) => out.push(`  "${k}": "${env[k]}"${i < keys.length - 1 ? ',' : ''}`));
    out.push('}');
    out.push(L('models.env.note'));
    return;
  }
  if (sub === 'check') {
    if (!has('tools')) { error(modelsUsage(lang)); return 2; }
    const mi = rest.indexOf('--model'); const o = M.tierOverview();
    const id = mi >= 0 ? rest[mi + 1] : (o.tierModels.standard || o.tierModels.top);
    if (!isModelId(id || '')) { error(L('models.check.nomodel')); return 2; }
    const r = checkTools(id);
    if (r.result === 'inconclusive') { error(L('models.check.inconclusive', { why: r.why })); return 1; } // house.mjs prints `out` only on exit 0
    const cfg = readCfg(); const all = cfg.modelCapabilities && typeof cfg.modelCapabilities === 'object' && !Array.isArray(cfg.modelCapabilities) ? cfg.modelCapabilities : {};
    const entry = { ...defaultCapabilities(id), ...(Object.hasOwn(all, id) && all[id] && typeof all[id] === 'object' ? all[id] : {}), tools: r.result === 'true', toolsCheckedAt: new Date().toISOString(), toolsCheckedBy: 'owner' };
    patchConfig({ modelCapabilities: { ...all, [id]: entry } }, 'config.modelCapabilities');
    out.push(L('models.check.run', { id })); out.push(L('models.check.result', { id, tools: r.result }));
    return; // exit 0 = the check ran and the result (true or false) is recorded; 1 = inconclusive, nothing recorded
  }
  if (sub === 'reset') { report(M.setTierModels({}, 'cli')); return; }
  if (sub === 'detect') {
    const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY; const rl = interactive ? makeAsk() : null;
    out.push(L('cli.mc.detecting'));
    let r;
    try {
      r = await chooseModels({ useGateway: has('gateway') ? true : undefined, choose: has('choose-models'), allowUpgrade: has('allow-upgrade'), detect: true, interactive, ask: rl?.ask, log: (s) => out.push(s), advisor: M.readConfigAdvisor(), lang });
    } finally { rl?.close(); }
    if (!r) { out.push(L('cli.mc.none')); return; }
    out.push(L('cli.mc.table')); out.push(formatTierTable(r.tierModels, r.availability, M.tierOverview().agents, lang));
    report(M.setTierModels(r.tierModels, 'cli', { availability: r.availability, modelSource: r.modelSource, gateway: r.gateway, discovered: r.discovered, alternatives: r.alternatives }));
    // gateway: remember which tiers were filled from the pool (plan 4.1) and give new models their capability defaults (gateway ids: unknown)
    const cfg0 = readCfg(); const caps = { ...(cfg0.modelCapabilities && typeof cfg0.modelCapabilities === 'object' ? cfg0.modelCapabilities : {}) };
    for (const m of new Set(Object.values(r.tierModels))) if (!Object.hasOwn(caps, m)) caps[m] = defaultCapabilities(m);
    patchConfig({ modelCapabilities: caps, tierFilled: r.modelSource === 'gateway' ? (r.tierFilled || {}) : undefined }, 'config.detect');
    return;
  }
  error(modelsUsage(lang)); return 2;
}

// ---- tools check (OWNER-RUN; plan 4.2): can this model call a tool at all? ----
// One `claude -p` in a fresh EMPTY directory, only the Read tool allowed, asked to read a file that holds a random token. The token in the
// answer = the model really used the tool. Network or login problems are `inconclusive` (nothing is recorded), never `false`.
export function toolsCheckArgs(id, file) {
  return ['-p', `Read the file ${file} and reply with only the text it contains.`, '--model', id, '--tools', 'Read', '--allowedTools', 'Read', '--permission-mode', 'dontAsk']; // --tools = the ONLY built-in tool available; dontAsk = anything else is denied, never prompted
}
export function checkTools(id, { bin = 'claude', timeoutMs = 120000, platform = process.platform, runner = spawnSync } = {}) {
  const inv = buildClaudeInvocation(toolsCheckArgs(id, 'token.txt'), { bin, platform });
  if (!inv) return { result: 'inconclusive', why: 'unsafe-invocation' };
  const dir = mkdtempSync(join(tmpdir(), 'aih-tools-'));
  const token = 'AIH-' + randomBytes(8).toString('hex');
  try {
    writeFileSync(join(dir, 'token.txt'), token + '\n');
    const r = runner(inv.file, inv.args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], cwd: dir, env: { ...process.env, AI_HOUSE_TELEMETRY: '0' }, windowsHide: true, ...inv.options });
    const cls = classifyProbe({ status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error });
    if (String(r.stdout || '').includes(token)) return { result: 'true' };
    if (cls === 'available') return { result: 'false' }; // it answered, but without the file's content: no working tool call
    return { result: 'inconclusive', why: cls === 'unavailable' ? 'model-unavailable' : r.error ? 'could-not-run' : 'no-answer' };
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
}
