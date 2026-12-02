// AI Software House - product revision ("rev"), Extension 4 slice P1c, plan 3.5. Computed by the CLI only (the dashboard never spawns git).
// rev = sha256 over the sorted list of "<path>\0<kind>:<hash>" of the product files. Which files count:
//   git mode  : every TRACKED file always counts (a name like lib/ or bin/ never hides tracked source); only untracked, not-ignored files go
//               through the exclude rules below. Only `.git` and `.ai-house` (the tool's own state) are never counted.
//   walk mode : every file except the exclude rules below.
// Exclude rules: UNIVERSAL names (.gradle .kotlin .idea .vs .cxx TestResults node_modules DerivedData) at any depth; ANCHORED output names
// (build dist out at the product root; build next to a Gradle/Maven build file; bin obj next to a .NET project/solution file); profile
// revExclude entries (a name = any depth, "/name" or "a/b" = anchored to the product root, a glob without "/" = any segment).
// The two modes therefore need not agree on the same tree, so every record stores the mode (`revMode`); a mode change is "rev-mode-changed", not "stale".
// Entries come from lstat: regular file -> sha256(content) (size is checked on lstat BEFORE reading) · symlink -> its link text (never followed)
// · gitlink (submodule) -> its commit sha · a path git lists but the disk lacks -> "deleted" · FIFO / device / directory -> skipped.
// Git is used only for `ls-files` and `rev-parse`, hardened: fsmonitor and untracked cache off, an EMPTY hooks path, no optional locks, no prompts,
// a timeout, and an environment scrubbed of GIT_* variables. Git is skipped (walk mode) when .gitignore / .git/info/exclude is not a regular file.
// More than MAX_FILES files or MAX_BYTES bytes -> rev "too-large". `beat` (optional) is called regularly so a caller can keep a heartbeat alive.
import { readdirSync, lstatSync, readlinkSync, openSync, readSync, closeSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { resolveBinary } from './env-probe.mjs';

export const ALWAYS_EXCL = ['.git', '.ai-house'];
export const UNIVERSAL_EXCL = ['.gradle', '.kotlin', '.idea', '.vs', '.cxx', 'TestResults', 'node_modules', 'DerivedData'];
export const AMBIGUOUS_EXCL = ['build', 'bin', 'obj', 'dist', 'out'];
export const EXCL = [...ALWAYS_EXCL, ...UNIVERSAL_EXCL, ...AMBIGUOUS_EXCL];
export const MAX_FILES = 50000;
export const MAX_BYTES = 1024 * 1024 * 1024;
export const TOO_LARGE = 'too-large';
const GIT_TIMEOUT_MS = 10000; // per git call; beat() runs after each call. Nested .gitignore files / core.excludesFile are not checked (reading them needs another git call): the cap bounds a hostile one.
const BEAT_EVERY = 400;
const BUILD_MARK = /^(?:build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|pom\.xml|CMakeLists\.txt)$/;
const DOTNET_MARK = /\.(?:cs|fs|vb|vcx)proj$|\.sln$|^Directory\.Build\./;

export const globToRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
// extra entries: "name" (any path segment) · glob without "/" (any segment) · "/name" or "a/b" (anchored prefix of the product-relative path)
// opts.dir: the product folder (needed to look at the siblings of build / bin / obj)
export function makeExcluder(extra = [], { dir } = {}) {
  const names = new Set(); const globs = []; const prefixes = []; const cache = new Map();
  for (const e of [...UNIVERSAL_EXCL, ...(Array.isArray(extra) ? extra : [])]) {
    const s = String(e).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, (m) => (m ? '/' : '')).replace(/\/+$/, ''); if (!s) continue;
    if (s.startsWith('/')) { const a = s.slice(1); if (a) prefixes.push(a); } else if (s.includes('/')) prefixes.push(s); else if (/[*?]/.test(s)) globs.push(globToRe(s)); else names.add(s);
  }
  const siblings = (parentRel) => {
    if (!dir) return [];
    if (!cache.has(parentRel)) { let l = []; try { l = readdirSync(parentRel ? join(dir, ...parentRel.split('/')) : dir); } catch { /* none */ } cache.set(parentRel, l); }
    return cache.get(parentRel);
  };
  return (rel) => {
    const segs = rel.split('/');
    if (segs.some((x) => ALWAYS_EXCL.includes(x) || names.has(x) || globs.some((g) => g.test(x)))) return true;
    for (let i = 0; i < segs.length; i++) {
      const x = segs[i]; if (!AMBIGUOUS_EXCL.includes(x)) continue;
      if (i === 0 && (x === 'build' || x === 'dist' || x === 'out')) return true;
      const parent = segs.slice(0, i).join('/');
      if (x === 'build' && siblings(parent).some((n) => BUILD_MARK.test(n))) return true;
      if ((x === 'bin' || x === 'obj') && siblings(parent).some((n) => DOTNET_MARK.test(n))) return true;
    }
    return prefixes.some((p) => rel === p || rel.startsWith(p + '/'));
  };
}
// the tool's own state is never part of the rev, tracked or not
const isOwnState = (rel) => rel.split('/').some((x) => ALWAYS_EXCL.includes(x));

export function hashFile(full, size) {
  const h = createHash('sha256'); const fd = openSync(full, 'r'); const buf = Buffer.allocUnsafe(1 << 16);
  try { let left = size; while (left > 0) { const n = readSync(fd, buf, 0, Math.min(buf.length, left), null); if (!n) break; h.update(buf.subarray(0, n)); left -= n; } } finally { closeSync(fd); }
  return h.digest('hex');
}
// one entry; returns null (skip), { tooLarge: true } or { entry, bytes }. `room` = bytes still allowed: the size is checked on lstat BEFORE hashing.
function entryOf(dir, rel, gitlinks, room) {
  const full = join(dir, ...rel.split('/'));
  if (gitlinks && gitlinks.has(rel)) return { entry: `${rel}\0gitlink:${gitlinks.get(rel)}`, bytes: 0 };
  let st; try { st = lstatSync(full); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { entry: `${rel}\0deleted`, bytes: 0 }; return { entry: `${rel}\0unreadable`, bytes: 0 }; }
  if (st.isSymbolicLink()) { let l = ''; try { l = readlinkSync(full); } catch { /* ignore */ } return { entry: `${rel}\0link:${l}`, bytes: 0 }; }
  if (!st.isFile()) return null;
  if (st.size > room) return { tooLarge: true, bytes: st.size };
  return { entry: `${rel}\0file:${hashFile(full, st.size)}`, bytes: st.size };
}

function walk(dir, excluded, out, state, beat) {
  const walkDir = (abs, relBase) => {
    let names; try { names = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      const rel = relBase ? relBase + '/' + d.name : d.name;
      if (excluded(rel)) continue;
      if (d.isDirectory()) { walkDir(join(abs, d.name), rel); if (state.tooLarge) return; continue; }
      if (d.isSymbolicLink() || d.isFile()) {
        if (++state.files > state.maxFiles) { state.tooLarge = true; return; }
        if (beat && state.files % BEAT_EVERY === 0) beat();
        let st; try { st = lstatSync(join(abs, d.name)); } catch { continue; }
        if (st.isFile()) { state.bytes += st.size; if (state.bytes > state.maxBytes) { state.tooLarge = true; return; } }
        out.push(rel);
      }
    }
  };
  walkDir(dir, '');
}

function gitEnv() {
  const e = {}; for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k) && v != null) e[k] = v;
  return { ...e, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1' };
}
// only `ls-files` and `rev-parse` are ever passed here
function git(gitBin, cwd, hooksDir, args) {
  if (!['ls-files', 'rev-parse'].includes(args[0])) throw new Error('git subcommand not allowed');
  const r = spawnSync(gitBin, ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.hooksPath=' + hooksDir, '--no-optional-locks', ...args], { cwd, env: gitEnv(), encoding: 'buffer', timeout: GIT_TIMEOUT_MS, maxBuffer: 512 * 1024 * 1024, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error || r.status !== 0) return null;
  return r.stdout;
}
// git reads the ignore files itself; a FIFO / device / symlink there could hang or leak, so those make us fall back to the walk (S-F4)
function ignoreFilesPlain(root, dir) {
  const list = [join(dir, '.gitignore'), join(root, '.gitignore'), join(root, '.git', 'info', 'exclude')];
  for (const f of list) { let st; try { st = lstatSync(f); } catch { continue; } if (!st.isFile()) return false; }
  return true;
}
const splitZ = (buf) => buf.toString('utf8').split('\0').filter(Boolean).map((x) => x.replace(/\\/g, '/'));

// -> { rev, mode: 'git'|'walk', files, bytes, ... }   rev === 'too-large' when a limit is hit.
export function computeRev({ root, productPath = '.', revExclude = [], useGit = true, gitBin, maxFiles = MAX_FILES, maxBytes = MAX_BYTES, beat } = {}) {
  const dir = productPath && productPath !== '.' ? join(root, ...productPath.split('/')) : root;
  const excluded = makeExcluder(revExclude, { dir });
  let rels = null; let mode = 'walk'; let gitlinks = null; let hooks = null;
  const state = { files: 0, bytes: 0, tooLarge: false, maxFiles, maxBytes };
  if (useGit && ignoreFilesPlain(root, dir)) {
    const bin = gitBin || resolveBinary('git', { productRoots: [root, safeReal(root)], tmpDirs: [tmpdir(), safeReal(tmpdir())] }).path;
    if (bin) {
      hooks = mkdtempSync(join(tmpdir(), 'aih-nohooks-'));
      try {
        const inside = git(bin, dir, hooks, ['rev-parse', '--is-inside-work-tree']); if (beat) beat();
        if (inside && inside.toString().trim() === 'true') {
          const tracked = git(bin, dir, hooks, ['ls-files', '-z', '--cached', '--', '.']); if (beat) beat(); // relative to the product folder
          const others = tracked && git(bin, dir, hooks, ['ls-files', '-z', '--others', '--exclude-standard', '--', '.']); if (beat) beat();
          const stage = git(bin, dir, hooks, ['ls-files', '-s', '-z', '--', '.']); if (beat) beat();
          if (beat) beat();
          if (tracked && others) {
            mode = 'git';
            const t = splitZ(tracked).filter((x) => !isOwnState(x)); const o = splitZ(others).filter((x) => !excluded(x));
            rels = [...new Set([...t, ...o])];
            if (stage) { gitlinks = new Map(); for (const l of stage.toString('utf8').split('\0')) { const m = /^160000 ([0-9a-f]{40,64}) \d\t(.+)$/.exec(l); if (m) gitlinks.set(m[2].replace(/\\/g, '/'), m[1]); } }
            if (rels.length > maxFiles) state.tooLarge = true;
          }
        }
      } finally { try { rmSync(hooks, { recursive: true, force: true }); } catch { /* ignore */ } }
    }
  }
  if (!rels) { rels = []; walk(dir, excluded, rels, state, beat); }
  if (state.tooLarge) return { rev: TOO_LARGE, mode, files: rels.length, bytes: state.bytes };
  rels.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries = []; let bytes = 0; let i = 0;
  for (const rel of rels) {
    if (beat && ++i % BEAT_EVERY === 0) beat();
    const e = entryOf(dir, rel, gitlinks, maxBytes - bytes); if (!e) continue;
    if (e.tooLarge) return { rev: TOO_LARGE, mode, files: rels.length, bytes: bytes + e.bytes };
    bytes += e.bytes;
    entries.push(e.entry);
  }
  return { rev: createHash('sha256').update(entries.join('\n')).digest('hex'), mode, files: entries.length, bytes };
}
function safeReal(p) { try { return realpathSync.native(p); } catch { return p; } }
