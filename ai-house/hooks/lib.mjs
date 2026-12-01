// AI Software House - shared hook functions (activity log, init, guard).
// Principles: no LLM calls, no network, an error is silent (monitoring never blocks work).
import { appendFileSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { DEFAULT_CONFIG, normalizeConfig, projectOfWith } from '../lib/config-core.mjs';

export const HOME = homedir();
export const ROOT = process.env.AI_HOUSE_ROOT || join(HOME, '.claude', 'ai-house');
export const EVENTS_DIR = join(ROOT, 'events');
export const STATE_DIR = join(ROOT, 'state');
export const CONFIG_FILE = join(ROOT, 'config.json');
export const SCHEMA_VERSION = 1;
export { DEFAULT_CONFIG };

export function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function writeJsonAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, file);
}

export function loadConfig() {
  return normalizeConfig(readJson(CONFIG_FILE, {}));
}

export async function readStdin() {
  let s = '';
  for await (const c of process.stdin) s += c;
  try { return JSON.parse(s || '{}'); } catch { return {}; }
}

// cwd -> { key: 'code/my-app', group, name, root }; driven by config.projectRoots, fallback = git root name.
export function projectOf(cwd = '', cfg = loadConfig()) {
  return projectOfWith(cwd, cfg.projectRoots, HOME);
}

// Per-project override: <project>/.claude/ai-house.json { "orchestration": false, "activityLog": false }
export function projectSettings(root) {
  const s = readJson(join(root || '', '.claude', 'ai-house.json'), {});
  if (s && s.telemetry !== undefined && s.activityLog === undefined) s.activityLog = s.telemetry; // read alias
  return s;
}

const SECRET_RE = [
  /sk-[A-Za-z0-9_-]{16,}/g, /sbp_[A-Za-z0-9]{20,}/g, /gh[pousr]_[A-Za-z0-9]{20,}/g, /github[_]pat[_][A-Za-z0-9_]{20,}/g, /glpat-[A-Za-z0-9_-]{20,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,              // JWT
  /(password|passwd|pwd|secret|token|api[_-]?key|client[_-]?secret)\s*[=:]\s*\S+/gi,
  /(Server|Data Source)=[^;]+;[^\s]*/gi,                                          // connection strings
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,                              // e-mails (personal data)
];
export function sanitize(text, max = 120) {
  if (text == null) return undefined;
  let s = String(text).replace(/\s+/g, ' ').trim();
  for (const re of SECRET_RE) s = s.replace(re, '[hidden]');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function eventId(parts) {
  return createHash('sha1').update(parts.map((p) => String(p ?? '')).join('|')).digest('hex').slice(0, 16);
}

export function monthFile(d = new Date()) {
  return join(EVENTS_DIR, `${d.toISOString().slice(0, 7)}.jsonl`);
}

// One event = one line. appendFileSync with O_APPEND is safe for small lines, also for parallel hooks.
export function emit(ev) {
  try {
    mkdirSync(EVENTS_DIR, { recursive: true });
    const now = new Date();
    const full = { v: SCHEMA_VERSION, ts: now.toISOString(), ...ev };
    if (!full.id) full.id = eventId([full.type, full.session_id, full.agent_id, full.tool_use_id, full.ts]);
    appendFileSync(monthFile(now), JSON.stringify(full) + '\n');
  } catch { /* monitoring must not block work */ }
}

export function heartbeat(name) {
  try { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(join(STATE_DIR, name + '.heartbeat'), new Date().toISOString()); } catch { /* silent */ }
}

export function fileAgeHours(file) {
  try { return (Date.now() - statSync(file).mtimeMs) / 3600000; } catch { return null; }
}

export { existsSync, join };
