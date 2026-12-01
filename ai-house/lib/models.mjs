// AI Software House - model availability and the model map. Pure helpers + one probe function (runs the user's own `claude` CLI).
// An agent whose frontmatter model is not available on the user's plan fails with model_not_found / unrecognized_model and
// Claude Code does not fall back by itself, so the installer can detect availability and render each agent's `model:` through a map.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TIERS = ['haiku', 'sonnet', 'opus', 'fable']; // cheapest -> most expensive
export const rank = (m) => TIERS.indexOf(m);

const UNAVAILABLE = /model_not_found|unrecognized_model|may not have access|not have access to (the )?model|issue with the selected model|model .{0,40}(is )?not available/i;

// -> 'available' | 'unavailable' | 'unknown' (anything else, e.g. timeout, offline, login problems: keep the model)
export function classifyProbe({ status, stdout = '', stderr = '', error = null }) {
  const text = String(stdout) + '\n' + String(stderr);
  if (UNAVAILABLE.test(text)) return 'unavailable';
  if (error) return 'unknown';
  return status === 0 ? 'available' : 'unknown';
}

export function probeModel(alias, { bin = 'claude', timeoutMs = 60000 } = {}) {
  // run in a fresh EMPTY directory (no project CLAUDE.md / settings / hooks are picked up) and with the activity log off for this call
  const dir = mkdtempSync(join(tmpdir(), 'aih-probe-'));
  try {
    const r = spawnSync(bin, ['-p', 'Reply OK', '--model', alias], { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], cwd: dir, env: { ...process.env, AI_HOUSE_TELEMETRY: '0' }, windowsHide: true, shell: process.platform === 'win32' && /^[\w.-]+$/.test(bin) && /^[\w.-]+$/.test(alias) }); // Windows: claude is often a .cmd shim, which needs a shell (both values are validated)
    return classifyProbe({ status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error });
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
}

// Unavailable tier -> the best tier below it that is not known to be unavailable. Never maps upwards (never more expensive).
export function buildMap(avail) {
  const map = {};
  for (const t of ['fable', 'opus', 'sonnet']) {
    if (avail?.[t] !== 'unavailable') continue;
    for (let i = rank(t) - 1; i >= 0; i--) if (avail[TIERS[i]] !== 'unavailable') { map[t] = TIERS[i]; break; }
  }
  return map;
}

// { opus: 'sonnet' } style map: keys and values are tiers, the value must be cheaper than the key. Returns a clean copy or throws.
export function cleanMap(map) {
  const out = {};
  for (const [k, v] of Object.entries(map && typeof map === 'object' && !Array.isArray(map) ? map : {})) {
    if (!TIERS.includes(k) || !TIERS.includes(v)) throw new Error(`model map: "${k}=${v}" - use haiku|sonnet|opus|fable`);
    if (rank(v) >= rank(k)) throw new Error(`model map: "${k}=${v}" - a model can only be mapped to a cheaper one`);
    out[k] = v;
  }
  return out;
}

// follows the map (ranks strictly decrease, so it terminates); unknown values such as "inherit" pass through
export function applyMap(model, map = {}) {
  let m = model;
  for (let i = 0; i < 4 && Object.hasOwn(map, m); i++) m = map[m];
  return m;
}

export const frontmatterModel = (text) => { const fm = /^---\n([\s\S]*?)\n---\n/.exec(text); return fm ? ((/^model:\s*(.+)$/m.exec(fm[1]) || [])[1] || '').trim() || null : null; };

// replaces only the `model:` line inside the frontmatter
export function renderAgentModel(text, map) {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text); if (!fm) return text;
  const cur = frontmatterModel(text); if (!cur) return text;
  const next = applyMap(cur, map); if (next === cur) return text;
  const body = fm[1].replace(/^model:.*$/m, () => 'model: ' + next);
  return text.slice(0, fm.index) + '---\n' + body + '\n---\n' + text.slice(fm.index + fm[0].length);
}
