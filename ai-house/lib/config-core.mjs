// AI Software House - shared configuration helpers (no side effects, no I/O except existsSync in projectOf).
// Used by hooks, the CLI, analytics and the dashboard so there is exactly one implementation.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const api = (platform) => (platform === 'win32' ? path.win32 : path.posix);

export const DEFAULT_CONFIG = {
  language: 'en',                 // en | sk
  mode: 'BALANCED',               // ECO | BALANCED | MAX
  orchestration: true,            // global switch for the CEO rules
  activityLog: true,              // global switch for the local activity log (events/*.jsonl)
  graphify: true,                 // Graphify-first (optional third-party tool)
  advisorModel: 'opus',           // model of the cto-advisor agent; a more expensive model is an opt-in
  advisorAutoApprove: false,      // the advisor always needs approval (cannot be enabled from the GUI)
  maxParallelAgents: 3,
  retentionDays: 90,
  disabledProjects: [],           // project keys such as "code/my-app" with orchestration turned off
  projectRoots: [],               // [{ "path": "~/code", "group": "code" }] - folders whose sub-folders are projects
  dashboard: { port: 4520, openBrowser: true },
  nodePath: null,                 // set by the installer
  releaseSkills: {},              // { "<project glob>": "<skill name>" }
};

// Read-compat aliases: older private configs used telemetry / fableAutoApprove.
export function normalizeConfig(raw = {}) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const c = { ...DEFAULT_CONFIG, ...r, dashboard: { ...DEFAULT_CONFIG.dashboard, ...(r.dashboard && typeof r.dashboard === 'object' ? r.dashboard : {}) } };
  c.activityLog = r.activityLog ?? r.telemetry ?? DEFAULT_CONFIG.activityLog;
  c.telemetry = c.activityLog; // alias kept for older readers
  c.advisorAutoApprove = r.advisorAutoApprove ?? r.fableAutoApprove ?? DEFAULT_CONFIG.advisorAutoApprove;
  c.fableAutoApprove = c.advisorAutoApprove;
  if (!Array.isArray(c.projectRoots)) c.projectRoots = [];
  if (!Array.isArray(c.disabledProjects)) c.disabledProjects = [];
  if (c.language !== 'sk') c.language = 'en';
  return c;
}

const expand = (p, home) => (typeof p === 'string' ? p.replace(/^~(?=$|[\\/])/, home) : '');

// [{ path, group }] -> [{ abs, group }] (invalid entries dropped, capped). `platform` selects the path rules (tests use 'win32' on any OS).
export function expandRoots(roots = [], home = homedir(), platform = process.platform) {
  const A = api(platform); const out = [];
  for (const r of (Array.isArray(roots) ? roots : []).slice(0, 20)) {
    const p = typeof r === 'string' ? r : r?.path;
    const abs = expand(p, home);
    if (!abs) continue;
    const base = abs.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'projects';
    out.push({ abs: A.resolve(abs), group: String((typeof r === 'object' && r.group) || base).replace(/[^\w.-]/g, '_') });
  }
  return out;
}

// cwd -> { key: 'group/name', group, name, root }
// 1) below a configured project root -> group/<first sub-folder>
// 2) otherwise the git root name (walk up, max 12 levels) -> other/<name>
// 3) otherwise the last folder name
// Windows: both slash kinds are accepted, drive letters and the file system are case-insensitive (the key keeps the case of the cwd).
export function projectOfWith(cwd = '', roots = [], home = homedir(), platform = process.platform) {
  const A = api(platform); const win = platform === 'win32'; const sep = A.sep;
  const k = (x) => (win ? x.toLowerCase() : x);
  let c = win ? String(cwd || '').replace(/\//g, '\\') : String(cwd || '');
  if (win && /^\\(?!\\)/.test(c)) c = A.resolve(c); // \tmp\x without a drive letter: add the current drive
  for (const r of expandRoots(roots, home, platform)) {
    if (k(c) === k(r.abs) || !k(c).startsWith(k(r.abs) + sep)) continue;
    const name = c.slice(r.abs.length + 1).split(sep)[0];
    if (name) return { key: `${r.group}/${name}`, group: r.group, name, root: A.join(r.abs, name) };
  }
  let dir = c;
  for (let i = 0; i < 12 && dir && dir !== A.dirname(dir); i++) {
    try { if (existsSync(A.join(dir, '.git'))) { const name = dir.split(sep).filter(Boolean).pop() || 'unknown'; return { key: `other/${name}`, group: 'other', name, root: dir }; } } catch { /* ignore */ }
    dir = A.dirname(dir);
  }
  const parts = c.split(sep).filter(Boolean);
  const name = parts[parts.length - 1] || 'unknown';
  return { key: `other/${name}`, group: 'other', name, root: c };
}
