// AI Software House - role-based model selection (tiers), model availability probing and optional gateway discovery.
// Pure helpers + two I/O functions: probeModel (runs the user's own `claude` CLI) and fetchGatewayModels (GET {base}/v1/models).
//
// Why: an agent whose frontmatter model is not available fails with model_not_found / unrecognized_model and Claude Code does not fall
// back by itself. Each shipped agent has a role TIER (top | senior | standard | light); config.tierModels maps a tier to a model id
// and the installer / `aih models` render every agent's `model:` from its tier. Models can be the Anthropic aliases
// (haiku | sonnet | opus | fable) or - when Claude Code talks to a gateway via ANTHROPIC_BASE_URL - any model id the gateway offers.
//
// Secrets: ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are only used in memory for the one discovery request. They are never logged,
// returned, stored in config / manifest / audit, nor included in error messages. Only the gateway ORIGIN (no credentials, path or query) is kept.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import path, { join } from 'node:path';
import { createInterface } from 'node:readline';
import { unsafeEmbeddedChars, comSpec } from './platform.mjs';
import { t as msg, currentLanguage } from './i18n.mjs'; // `msg` (not `t`): `t` is used for tiers in this file

export const ALIASES = ['haiku', 'sonnet', 'opus', 'fable']; // cheapest -> most expensive
export const TIERS = ['top', 'senior', 'standard', 'light']; // strongest -> lightest
export const MODEL_ID_RE = /^[A-Za-z0-9][\w.:\/@-]{0,119}$/; // must start alphanumeric: never an option-looking value such as --dangerously-...
export const isModelId = (v) => typeof v === 'string' && MODEL_ID_RE.test(v);
export const rank = (m) => ALIASES.indexOf(m);

export const defaultTierModels = (advisor = 'opus') => ({ top: isModelId(advisor) && advisor !== 'inherit' ? advisor : 'opus', senior: 'opus', standard: 'sonnet', light: 'haiku' });

// { top: 'x', ... } -> clean copy; throws on an unknown tier or an invalid model id
export function cleanTierModels(map) {
  const out = {};
  for (const [k, v] of Object.entries(map && typeof map === 'object' && !Array.isArray(map) ? map : {})) {
    if (!TIERS.includes(k)) throw new Error(`tier "${k}" - use ${TIERS.join('|')}`);
    if (!isModelId(v)) throw new Error(`model id "${String(v).slice(0, 40)}" for ${k} - letters, digits and . _ : / @ - only (max 120)`);
    out[k] = v;
  }
  return out;
}

// ---- legacy model map (v0.2 / v0.3: { opus: 'sonnet' }) - kept only to migrate old installs ----
export function cleanMap(map) {
  const out = {};
  for (const [k, v] of Object.entries(map && typeof map === 'object' && !Array.isArray(map) ? map : {})) {
    if (!ALIASES.includes(k) || !ALIASES.includes(v)) throw new Error(`model map: "${k}=${v}" - use haiku|sonnet|opus|fable`);
    if (rank(v) >= rank(k)) throw new Error(`model map: "${k}=${v}" - a model can only be mapped to a cheaper one`);
    out[k] = v;
  }
  return out;
}
export function applyMap(model, map = {}) { let m = model; for (let i = 0; i < 4 && Object.hasOwn(map, m); i++) m = map[m]; return m; }

// The tier models that are in force for a config: config.tierModels, else migrated from a legacy modelMap, else {} (agents keep their shipped model).
export function effectiveTierModels(cfg, advisor) {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  if (c.tierModels && typeof c.tierModels === 'object' && !Array.isArray(c.tierModels)) {
    const out = {}; for (const t of TIERS) if (isModelId(c.tierModels[t])) out[t] = c.tierModels[t]; return out;
  }
  let legacy = {}; try { legacy = cleanMap(c.modelMap); } catch { legacy = {}; }
  if (!Object.keys(legacy).length) return {};
  const d = defaultTierModels(advisor ?? c.advisorModel);
  return Object.fromEntries(TIERS.map((t) => [t, applyMap(d[t], legacy)]));
}
export const isLegacyConfig = (cfg) => !!cfg && !cfg.tierModels && cfg.modelMap && typeof cfg.modelMap === 'object' && Object.keys(cfg.modelMap).length > 0;

// ---- probe ----
const UNAVAILABLE = /model_not_found|unrecognized_model|may not have access|not have access to (the )?model|issue with the selected model|model .{0,40}(is )?not available|unknown model|invalid model/i;

// -> 'available' | 'unavailable' | 'unknown' (anything else, e.g. timeout, offline, login problems: keep the model)
export function classifyProbe({ status, stdout = '', stderr = '', error = null }) {
  const text = String(stdout) + '\n' + String(stderr);
  if (UNAVAILABLE.test(text)) return 'unavailable';
  if (error) return 'unknown';
  return status === 0 ? 'available' : 'unknown';
}

// Windows: find `<name>.exe` / `<name>.cmd` on PATH (first match wins, .exe before .cmd per directory). null when not found.
function findOnWindowsPath(name, env, exists) {
  const dirs = String(env.PATH ?? env.Path ?? '').split(';').map((d) => d.replace(/^"|"$/g, '')).filter(Boolean);
  for (const d of dirs) for (const ext of ['.exe', '.cmd']) { const f = path.win32.join(d, name + ext); if (exists(f)) return f; }
  return null;
}

// How to run `claude -p "Reply OK" --model <id>` WITHOUT `shell: true` (Node DEP0190: args + shell). Pure - the platform is a parameter.
//   POSIX / found .exe / not found: { file, args }.
//   Windows .cmd shim: { file: %ComSpec%, args: ['/d','/s','/c','"<one quoted command line>"'], windowsVerbatimArguments: true }.
// null = refuse (invalid model id or a path with characters that cannot be quoted safely).
export function probeInvocation(id, { bin = 'claude', platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (!isModelId(id)) return null;
  const args = ['-p', 'Reply OK', '--model', id];
  if (platform !== 'win32') return { file: bin, args, options: {} };
  let full = bin;
  if (!/[\\/]/.test(bin) && !/\.(exe|cmd|bat)$/i.test(bin)) full = findOnWindowsPath(bin, env, exists) || bin;
  if (!/\.(cmd|bat)$/i.test(full)) return { file: full, args, options: {} };
  if (unsafeEmbeddedChars(full, 'win32') || /[&^|<>]/.test(full)) return null;
  const line = `"${full}" -p "Reply OK" --model "${id}"`;
  return { file: comSpec(env), args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

export function probeModel(id, { bin = 'claude', timeoutMs = 60000, platform = process.platform } = {}) {
  const inv = probeInvocation(id, { bin, platform });
  if (!inv) return 'unknown';
  // run in a fresh EMPTY directory (no project CLAUDE.md / settings / hooks are picked up) and with the activity log off for this call
  const dir = mkdtempSync(join(tmpdir(), 'aih-probe-'));
  try {
    const r = spawnSync(inv.file, inv.args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], cwd: dir, env: { ...process.env, AI_HOUSE_TELEMETRY: '0' }, windowsHide: true, ...inv.options });
    return classifyProbe({ status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error });
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
}

// ---- gateway discovery ----
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

// https://user:pw@host:8080/x/?token=1#h -> https://host:8080/x (credentials, query and fragment dropped). null if not an http(s) URL.
export function sanitizeBaseUrl(u) {
  let x; try { x = new URL(String(u).trim()); } catch { return null; }
  if (x.protocol !== 'http:' && x.protocol !== 'https:') return null;
  x.username = ''; x.password = ''; x.search = ''; x.hash = '';
  return (x.origin + x.pathname).replace(/\/+$/, '');
}
export const isPlainHttpRemote = (u) => { try { const x = new URL(u); return x.protocol === 'http:' && !(x.hostname === 'localhost' || x.hostname === '[::1]' || x.hostname === '::1' || /^127\./.test(x.hostname)); } catch { return false; } };
export const gatewayOrigin = (u) => { try { return new URL(u).origin; } catch { return null; } };

// A gateway is "configured" when ANTHROPIC_BASE_URL (process env first, then `env` in ~/.claude/settings.json) points anywhere but api.anthropic.com.
// The returned object holds the credentials in memory only - never log or serialize it.
export function gatewayConfig({ env = process.env, settingsFile = join(homedir(), '.claude', 'settings.json') } = {}) {
  const fromSettings = (readJson(settingsFile) || {}).env;
  const se = fromSettings && typeof fromSettings === 'object' && !Array.isArray(fromSettings) ? fromSettings : {};
  // URL and credentials come from the SAME source: the process environment when it sets ANTHROPIC_BASE_URL, else settings.json `env`
  // (a credential for one endpoint is never sent to the URL of another)
  const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const src = clean(env.ANTHROPIC_BASE_URL) ? env : se;
  const pick = (k) => clean(src[k]);
  const baseUrl = sanitizeBaseUrl(pick('ANTHROPIC_BASE_URL') || '');
  if (!baseUrl) return null;
  let host = ''; try { host = new URL(baseUrl).hostname; } catch { /* ignore */ }
  if (host === 'api.anthropic.com') return null;
  const gw = { baseUrl, origin: gatewayOrigin(baseUrl) };
  Object.defineProperty(gw, 'apiKey', { value: pick('ANTHROPIC_API_KEY'), enumerable: false });
  Object.defineProperty(gw, 'authToken', { value: pick('ANTHROPIC_AUTH_TOKEN'), enumerable: false });
  return gw;
}

// Anthropic format { data: [{ id, display_name }] } and OpenAI format { data: [{ id }] } (also a bare array). Ids are validated, deduped, capped.
export function parseModelList(json) {
  const arr = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  const seen = new Set(); const out = [];
  for (const x of arr) {
    const id = typeof x === 'string' ? x : x?.id; if (!isModelId(id) || seen.has(id)) continue;
    seen.add(id); out.push({ id, name: typeof x?.display_name === 'string' ? x.display_name.slice(0, 80) : undefined });
    if (out.length >= 500) break;
  }
  return out;
}

const MAX_BODY = 2 * 1024 * 1024; // the model list is small; anything above 2 MB is refused
// -> { ok: true, models: [{id,name?}] } | { ok: false, error: 'timeout' | 'HTTP 401' | 'network error' | 'invalid response' | ... } (the error never contains the URL or a token)
export async function fetchGatewayModels(gw, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  if (!gw?.baseUrl || typeof fetchImpl !== 'function') return { ok: false, error: 'no gateway' };
  const url = /\/v1$/.test(gw.baseUrl) ? gw.baseUrl + '/models' : gw.baseUrl + '/v1/models';
  const headers = { accept: 'application/json', 'anthropic-version': '2023-06-01' };
  // an auth token wins: only `Authorization: Bearer`; an API key alone goes as x-api-key (and Bearer, which OpenAI-style gateways expect)
  if (gw.authToken) headers.authorization = 'Bearer ' + gw.authToken;
  else if (gw.apiKey) { headers['x-api-key'] = gw.apiKey; headers.authorization = 'Bearer ' + gw.apiKey; }
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal: ac.signal });
    if (res.status >= 300) return { ok: false, error: 'HTTP ' + res.status };
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BODY) { try { ac.abort(); } catch { /* ignore */ } return { ok: false, error: 'response too large' }; }
    let json;
    try {
      let text;
      if (res.body && typeof res.body.getReader === 'function') { // stream with a hard cap, never buffer an unbounded body
        const reader = res.body.getReader(); const parts = []; let size = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_BODY) { try { await reader.cancel(); } catch { /* ignore */ } return { ok: false, error: 'response too large' }; } parts.push(value); }
        text = Buffer.concat(parts).toString('utf8');
      } else { text = await res.text(); if (text.length > MAX_BODY) return { ok: false, error: 'response too large' }; }
      json = JSON.parse(text);
    } catch { return { ok: false, error: 'invalid response' }; }
    const models = parseModelList(json);
    return models.length ? { ok: true, models } : { ok: false, error: 'no models in the response' };
  } catch (e) {
    return { ok: false, error: e?.name === 'AbortError' ? 'timeout' : 'network error' };
  } finally { clearTimeout(timer); }
}

// ---- tier suggestion from model NAMES (a SUGGESTION - transparent heuristics, shown to the owner) ----
// 1. excluded (not chat models): embed* | whisper | tts | image | dall-e | moderation | rerank | speech | audio | stable-diffusion | sdxl
// 2. class by name tokens (checked in this order):
//      low  : haiku, flash, mini, small, lite, nano, 8b                      -> light tier
//      high : opus, fable, ultra, 405b (word score 30) · r1, reason* (25) · pro, large (20)  -> top / senior
//      mid  : sonnet, 70b, plus, medium                                      -> standard (senior if there is no high model)
// 3. rank inside a class: capability word score, then parameter size (e.g. 70b), then the version number (newer first), then the id.
export const EXCLUDED_RE = /embed|whisper|(^|[^a-z0-9])tts([^a-z0-9]|$)|image|dall-?e|moderation|rerank|speech|audio|stable-diffusion|sdxl/i;
const tokensOf = (id) => String(id).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const WORDS = [
  ['low', 12, (t) => t === 'haiku'], ['low', 11, (t) => t === 'flash'], ['low', 8, (t) => t === 'mini' || t === 'nano' || t === 'lite'], ['low', 7, (t) => t === 'small' || t === '8b'],
  ['high', 30, (t) => ['opus', 'fable', 'ultra', '405b'].includes(t)], ['high', 25, (t) => t === 'r1' || t.startsWith('reason')], ['high', 20, (t) => t === 'pro' || t === 'large'],
  ['mid', 12, (t) => t === 'sonnet'], ['mid', 11, (t) => t === '70b'], ['mid', 10, (t) => t === 'plus' || t === 'medium'],
];
export function classifyModelId(id) {
  const s = String(id); if (!isModelId(s) || EXCLUDED_RE.test(s)) return { cls: null, score: 0 };
  const toks = tokensOf(s);
  for (const cls of ['low', 'high', 'mid']) {
    let word = 0; for (const [c, w, f] of WORDS) if (c === cls && toks.some(f)) word = Math.max(word, w);
    if (!word) continue;
    const size = Math.max(0, ...toks.map((t) => (/^(\d+(?:\.\d+)?)b$/.exec(t) || [])[1]).filter(Boolean).map(Number));
    const ver = (() => { const m = /(?<![0-9])(\d{1,2})(?:[.-](\d{1,2}))?(?![0-9])/.exec(s.toLowerCase().replace(/\d+(?:\.\d+)?b\b/g, '').replace(/\d{6,}/g, '')); return m ? Number(m[1]) + (m[2] ? Number(m[2]) / 100 : 0) : 0; })();
    return { cls, score: word * 1000 + Math.min(size, 999) + ver };
  }
  return { cls: null, score: 0 };
}
// ids -> { top: [ids...], senior: [...], standard: [...], light: [...] } ordered best-first (the caller probes the first 2 of each)
export function rankTiers(ids) {
  const by = { high: [], mid: [], low: [] };
  for (const id of new Set(ids)) { const c = classifyModelId(id); if (c.cls) by[c.cls].push({ id, score: c.score }); }
  for (const k of Object.keys(by)) by[k].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const H = by.high.map((x) => x.id), Mi = by.mid.map((x) => x.id), L = by.low.map((x) => x.id);
  return { top: [...H, ...Mi], senior: [...H.slice(1), ...H.slice(0, 1), ...Mi], standard: Mi, light: L };
}
export const suggestTiers = (ids) => Object.fromEntries(Object.entries(rankTiers(ids)).map(([t, l]) => [t, l[0] || null]));

// ---- selection ----
// prefs: { tier: [ids in preference order] } · pool: every candidate, cheapest first · availability: { id: 'available'|'unavailable'|'unknown' }
// Per tier: first usable id of its own list; else the nearest LOWER tier's first usable id; else (only with upgrade:true) the cheapest usable
// candidate overall - a more expensive model, which `blocked` reports instead when upgrade is false. Never upgrades on its own.
export function resolveTiers({ prefs, pool = [], availability = {}, upgrade = false }) {
  const ok = (id) => availability[id] !== 'unavailable';
  const first = (l = []) => l.find(ok);
  const tierModels = {}, upgraded = {}, blocked = {};
  TIERS.forEach((t, i) => {
    let m = first(prefs[t]);
    for (let j = i + 1; j < TIERS.length && !m; j++) m = first(prefs[TIERS[j]]);
    if (m) { tierModels[t] = m; return; }
    const up = pool.find(ok); if (!up) return;
    if (upgrade) { tierModels[t] = up; upgraded[t] = up; } else blocked[t] = up;
  });
  return { tierModels, upgraded, blocked };
}

export const anthropicPrefs = (advisor = 'opus') => { const d = defaultTierModels(advisor); return { top: [d.top], senior: [d.senior], standard: [d.standard], light: [d.light] }; };

// ---- interactive helpers ----
export function makeAsk() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return { ask: (q) => new Promise((res) => rl.question(q, res)), close: () => rl.close() };
}
const yn = async (ask, q, def, lang = 'en') => { const sk = lang === 'sk'; const a = String(await ask(q + (sk ? (def ? ' [Á/n] ' : ' [á/N] ') : (def ? ' [Y/n] ' : ' [y/N] ')))).trim(); return a === '' ? def : sk ? /^(a|á|y)/i.test(a) : /^y/i.test(a); };

// Detect models and assign them to roles. Returns null when nothing should change, else
//   { tierModels, availability, modelSource: 'anthropic'|'gateway', gateway: origin|null, discovered: [ids], blocked: {tier: id} }
// detect: true (probe without asking) | 'ask' (ask when interactive) | false (never probe)
// useGateway: true (list the gateway's models; no prompt) | undefined (when a gateway is configured: detect=true uses it, 'ask' asks once)
export async function chooseModels({ useGateway, choose = false, allowUpgrade = false, detect = 'ask', interactive = false, ask, log = () => {}, env = process.env, settingsFile, advisor = 'opus', probeFn = probeModel, listFn = fetchGatewayModels, probeTimeoutMs = 60000, lang = currentLanguage() } = {}) {
  const gw = gatewayConfig({ env, settingsFile });
  const M = (k, v) => msg(k, v, lang);
  if (useGateway && !gw) log(M('cli.m.nogw'));
  let wantGw = !!(gw && (useGateway === true || detect === true));
  if (gw && !wantGw && detect === 'ask' && interactive && ask) {
    wantGw = await yn(ask, M('cli.m.gwq', { origin: gw.origin }), true, lang);
    if (!wantGw) return null;
    detect = true;
  }
  let source = 'anthropic', list = [];
  if (wantGw) {
    if (isPlainHttpRemote(gw.baseUrl)) log(M('cli.m.warnhttp', { origin: gw.origin }));
    log(M('cli.m.listing', { origin: gw.origin }));
    const r = await listFn(gw);
    if (r.ok) { source = 'gateway'; list = r.models.map((m) => m.id); log(M('cli.m.found', { n: list.length })); }
    else log(M('cli.m.listfail', { err: r.error }));
  }
  let prefs, pool;
  if (source === 'gateway') {
    const ranked = rankTiers(list);
    prefs = Object.fromEntries(TIERS.map((t) => [t, ranked[t].slice(0, 2)]));
    if (choose && interactive && ask) {
      log(M('cli.m.suggest'));
      for (const t of TIERS) {
        const sug = prefs[t][0] || '';
        for (;;) {
          const a = String(await ask(`  ${t.padEnd(8)} [${sug || 'none'}]: `)).trim();
          if (!a) { prefs[t] = sug ? [sug] : []; break; }
          if (!isModelId(a)) { log(M('cli.m.badid')); continue; }
          if (!list.includes(a)) log(M('cli.m.notlisted'));
          prefs[t] = [a]; break;
        }
      }
    } else if (choose) log(M('cli.m.chooseNoTty'));
    // pool: cheapest first (light -> top), deduped; used only for the "stronger model" case
    pool = [...new Set([...TIERS].reverse().flatMap((t) => prefs[t]))];
  } else {
    if (detect === 'ask') {
      if (!interactive || !ask) return null;
      if (!(await yn(ask, M('cli.m.anthq'), false, lang))) return null;
    } else if (detect !== true) return null;
    prefs = anthropicPrefs(advisor); pool = [...ALIASES];
  }
  const availability = {};
  const doProbe = source === 'anthropic' || detect === true;
  if (doProbe) {
    const ids = source === 'anthropic' ? ALIASES : [...new Set(TIERS.flatMap((t) => prefs[t]))];
    log(M(ids.length === 1 ? 'cli.m.check1' : 'cli.m.checkN', { n: ids.length, s: Math.round(probeTimeoutMs / 1000) }));
    for (const id of ids) { availability[id] = probeFn(id, { timeoutMs: probeTimeoutMs }); log(`  ${id.padEnd(28)} ${availability[id]}`); }
  }
  let r = resolveTiers({ prefs, pool, availability });
  const blockedTiers = Object.keys(r.blocked);
  if (blockedTiers.length) {
    const use = [...new Set(Object.values(r.blocked))].join(', ');
    let yes = allowUpgrade;
    if (!yes && interactive && ask) yes = await yn(ask, M('cli.m.upq', { use, tiers: blockedTiers.join(', ') }), false, lang);
    if (yes) r = resolveTiers({ prefs, pool, availability, upgrade: true });
    else log(M('cli.m.upblock', { use, tiers: blockedTiers.join(', ') }));
  }
  // the other usable candidates of each tier's own list (what the CEO may try once after a model_not_found)
  const alternatives = Object.fromEntries(TIERS.map((t) => [t, (prefs[t] || []).filter((id) => id !== r.tierModels[t] && availability[id] !== 'unavailable')]));
  return { alternatives, tierModels: r.tierModels, availability, modelSource: source, gateway: source === 'gateway' ? gw.origin : null, discovered: source === 'gateway' ? list.filter((id) => !EXCLUDED_RE.test(id)).slice(0, 200) : [], blocked: r.blocked, upgraded: r.upgraded };
}

// text table: tier -> model (status) [+ agents]
export function formatTierTable(tierModels, availability = {}, agentsByTier = {}, lang = currentLanguage()) {
  const rows = TIERS.map((t) => { const m = tierModels[t]; return `  ${t.padEnd(9)} ${(m || msg('cli.m.shipped', {}, lang)).padEnd(30)} ${m ? (availability[m] || msg('cli.m.notchecked', {}, lang)).padEnd(12) : ''.padEnd(12)} ${(agentsByTier[t] || []).join(', ')}`.trimEnd(); });
  return rows.join('\n');
}

export const frontmatterModel = (text) => { const fm = /^---\n([\s\S]*?)\n---\n/.exec(text); return fm ? ((/^model:\s*(.+)$/m.exec(fm[1]) || [])[1] || '').trim() || null : null; };

// replaces only the `model:` line inside the frontmatter (a model id, e.g. "sonnet" or a gateway id)
export function renderAgentModel(text, model) {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text); if (!fm || !model) return text;
  const cur = frontmatterModel(text); if (!cur || cur === model || !isModelId(model)) return text;
  const body = fm[1].replace(/^model:.*$/m, () => 'model: ' + model);
  return text.slice(0, fm.index) + '---\n' + body + '\n---\n' + text.slice(fm.index + fm[0].length);
}
