// AI Software House - environment discovery (Extension 4, slice P1c, plan 5). No network, never installs, never uses npx.
// Only probes from factory/probes.json run, each with FIXED arguments, from a fresh EMPTY temp folder, with a short timeout and a scrubbed environment.
// A binary is resolved to an ABSOLUTE path first; PATH entries that are relative, inside a product folder, inside node_modules or inside a
// temp folder are skipped (so a planted `java` in the project or a `.` in PATH is never executed). Windows: .exe/.com first; .cmd/.bat only under
// Program Files / %ANDROID_HOME% / %JAVA_HOME% and only with a plain path. The resolved path is stored and shown.
import { readFileSync, statSync, lstatSync, mkdtempSync, rmSync, realpathSync, accessSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { pathApi, isInside, pathKey, comSpec } from './platform.mjs';

const here = dirname(fileURLToPath(import.meta.url));
let catalog = null;
export function loadProbes() {
  if (!catalog) catalog = JSON.parse(readFileSync(join(here, '..', 'factory', 'probes.json'), 'utf8'));
  return catalog;
}

const PATHEXT_DEFAULT = '.COM;.EXE;.BAT;.CMD';
const CMD_PATH_CLASS = /^[A-Za-z0-9 _.:\\()-]+$/;
const defaultIsFile = (p, platform) => {
  try { const st = statSync(p); if (!st.isFile()) return false; if (platform === 'win32') return true; accessSync(p, constants.X_OK); return true; } catch { return false; }
};

// -> { path } | { path: null, skipped: [{ dir, reason }] }   (pure given the injected isFile)
export function resolveBinary(name, { env = process.env, platform = process.platform, productRoots = [], tmpDirs = [], extraDirs = [], isFile, home } = {}) {
  const api = pathApi(platform); const skipped = [];
  const isF = isFile || ((p) => defaultIsFile(p, platform));
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,60}$/.test(name)) return { path: null, skipped };
  const pathVar = (platform === 'win32' ? (env.Path ?? env.PATH) : env.PATH) || '';
  const entries = [...extraDirs, ...pathVar.split(platform === 'win32' ? ';' : ':')].map((d) => String(d).replace(/^"(.*)"$/, '$1')).filter((d) => d !== '');
  const roots = productRoots.filter(Boolean); const tmps = tmpDirs.filter(Boolean);
  const pf = platform === 'win32' ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.JAVA_HOME].filter(Boolean) : [];
  const under = (dir, bases) => bases.some((b) => pathKey(dir, platform) === pathKey(b, platform) || isInside(b, dir, platform));
  const seen = new Set();
  for (const dir of entries) {
    if (!api.isAbsolute(dir) || (platform === 'win32' && !/^([A-Za-z]:[\\/]|\\\\)/.test(dir))) { skipped.push({ dir, reason: 'relative' }); continue; }
    const key = pathKey(dir, platform); if (seen.has(key)) continue; seen.add(key);
    const segs = api.resolve(dir).split(/[\\/]/).map((x) => (platform === 'win32' ? x.toLowerCase() : x));
    if (segs.includes('node_modules')) { skipped.push({ dir, reason: 'node_modules' }); continue; }
    if (under(dir, roots)) { skipped.push({ dir, reason: 'project' }); continue; }
    if (under(dir, tmps)) { skipped.push({ dir, reason: 'temp' }); continue; }
    if (platform === 'win32') {
      const exts = (env.PATHEXT || PATHEXT_DEFAULT).split(';').map((x) => x.trim().toLowerCase()).filter(Boolean);
      const order = ['.exe', '.com', ...exts.filter((x) => x === '.cmd' || x === '.bat')];
      for (const ext of order) {
        const full = api.join(dir, name + ext);
        if (!isF(full)) continue;
        if (ext === '.cmd' || ext === '.bat') { if (!under(dir, pf) || !CMD_PATH_CLASS.test(full)) { skipped.push({ dir, reason: 'cmd-not-allowed' }); continue; } }
        return { path: full, skipped };
      }
    } else {
      const full = api.join(dir, name);
      if (isF(full)) return { path: full, skipped };
    }
  }
  return { path: null, skipped };
}

// the environment a probe runs with: no secrets, only what the tools need to find themselves
const KEEP_ENV = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'APPDATA', 'LOCALAPPDATA'];
export const probeEnv = (env = process.env) => Object.fromEntries(KEEP_ENV.filter((k) => env[k] != null).map((k) => [k, env[k]]));

const expand = (tpl, env) => { const m = /^\$\{(\w+)\}(.*)$/.exec(tpl); if (!m) return tpl; const v = env[m[1]]; return v ? v + m[2] : null; };
function realOr(p) { try { return realpathSync.native(p); } catch { return p; } }

// How to execute a resolved binary: Windows .cmd/.bat through the absolute command interpreter with a refused-unsafe-chars check.
export function probeInvocation(binPath, args, { platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(binPath)) {
    if (!CMD_PATH_CLASS.test(binPath) || args.some((a) => /[%!^&|<>"\r\n]/.test(a))) return null;
    return { cmd: comSpec(env), args: ['/d', '/s', '/c', `"${[binPath, ...args].map((x) => `"${x}"`).join(' ')}"`], windowsVerbatimArguments: true };
  }
  return { cmd: binPath, args, windowsVerbatimArguments: false };
}

function runProbe(spec, binPath, { platform, env, cwd, timeoutMs }) {
  const inv = probeInvocation(binPath, spec.args || [], { platform, env });
  if (!inv) return { ok: false, reason: 'unsafe-invocation' };
  const r = spawnSync(inv.cmd, inv.args, { cwd, env: probeEnv(env), encoding: 'utf8', timeout: timeoutMs, shell: false, windowsHide: true, windowsVerbatimArguments: inv.windowsVerbatimArguments, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 20 });
  if (r.error) return { ok: false, reason: r.error.code === 'ETIMEDOUT' ? 'timeout' : 'not-runnable' };
  const text = ((r.stdout || '') + '\n' + (r.stderr || '')).slice(0, 8000);
  if (r.status !== 0) return { ok: false, reason: 'not-runnable' }; // e.g. the macOS /usr/bin/java stub without a JDK
  const m = spec.versionRe ? new RegExp(spec.versionRe).exec(text) : null;
  return { ok: true, version: m ? m[1] : null };
}

// Playwright (and similar): read the version from <productRoot>/node_modules/<pkg>/package.json - never run anything.
function readNodePackage(spec, productRoot) {
  if (!productRoot || typeof spec.package !== 'string' || !/^(@[a-z0-9-]+\/)?[a-z0-9._-]+$/.test(spec.package)) return { ok: false, reason: 'not-found' };
  const f = join(productRoot, 'node_modules', ...spec.package.split('/'), 'package.json');
  try { const st = lstatSync(f); if (!st.isFile() || st.size > 262144) return { ok: false, reason: 'not-found' }; const j = JSON.parse(readFileSync(f, 'utf8')); return typeof j.version === 'string' && /^[0-9][\w.+-]{0,40}$/.test(j.version) ? { ok: true, version: j.version, path: f } : { ok: false, reason: 'not-found' }; } catch { return { ok: false, reason: 'not-found' }; }
}

// Which probes does this product need? -> ids of probes whose appliesTo intersects the product divisions (plus any `extra`).
export function probesFor(divisionIds = [], { all = false } = {}) {
  const { probes } = loadProbes();
  return Object.entries(probes).filter(([, p]) => all || (p.appliesTo || []).some((d) => divisionIds.includes(d))).map(([id]) => id);
}

// -> { host, results[{id,label,required,found,path?,version?,reason?}], missing[{id,label,hint}], ok }   (ok = every REQUIRED probe found)
export function probeEnvironment({ ids, divisionIds = [], productRoot, platform = process.platform, env = process.env, timeoutMs = 10000, lang = 'en', isFile, run = runProbe, tmpDirs } = {}) {
  const { probes } = loadProbes();
  const want = (ids || probesFor(divisionIds)).filter((id) => Object.hasOwn(probes, id));
  const tmpRoot = realOr(tmpdir());
  const cwd = mkdtempSync(join(tmpdir(), 'aih-probe-')); // fresh EMPTY folder: nothing planted in a project can be picked up
  const results = []; const missing = [];
  try {
    const roots = [productRoot, productRoot && realOr(productRoot)].filter(Boolean);
    for (const id of want) {
      const spec = probes[id]; const base = { id, label: (spec.label && (spec.label[lang] || spec.label.en)) || id, required: spec.required === true };
      let r;
      if (spec.kind === 'node-package') { const p = readNodePackage(spec, productRoot); r = p.ok ? { ...base, found: true, version: p.version, path: p.path } : { ...base, found: false, reason: p.reason }; }
      else {
        const extra = (spec.extraDirs || []).map((d) => expand(d, env)).filter(Boolean);
        let hit = null; let why = 'not-found';
        for (const bin of spec.bins || []) {
          const res = resolveBinary(bin, { env, platform, productRoots: roots, tmpDirs: [...(tmpDirs || [tmpRoot, tmpdir()]), cwd], extraDirs: extra, isFile });
          if (!res.path) continue;
          const pr = run(spec, res.path, { platform, env, cwd, timeoutMs });
          if (pr.ok) { hit = { path: res.path, version: pr.version }; break; }
          why = pr.reason || 'not-runnable';
        }
        r = hit ? { ...base, found: true, path: hit.path, version: hit.version } : { ...base, found: false, reason: why };
      }
      results.push(r);
      if (!r.found && r.required) {
        const h = spec.hint || {}; missing.push({ id, label: r.label, hint: { source: h.source || null, version: h.version || 'TO VERIFY', command: (h.command && (h.command[platform] || h.command.linux)) || null, size: h.size || 'TO VERIFY' } });
      }
    }
  } finally { try { rmSync(cwd, { recursive: true, force: true }); } catch { /* ignore */ } }
  return { host: platform, results, missing, ok: missing.length === 0 };
}
