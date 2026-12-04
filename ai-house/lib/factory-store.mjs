// AI Software House - factory store (Extension 4, slice P1a). Per-machine product state under <AI_HOUSE_ROOT>/factory-state/.
// No network, no shell, no dependencies. All writes go through this module (the CLI, later the exec runner and the dashboard server).
//
// Layout (<S> = <AI_HOUSE_ROOT>/factory-state):
//   <S>/index.json            [{ id, name, root, productPath, projectKey, createdAt, archived }]   (index.lock = writer lock)
//   <S>/<id>/product.json     schema 3 (see newProduct; optional boolean designOnly = registered only for design previews, display-only, not part of the plan)
//   <S>/<id>/gates.jsonl      append-only hash chain, one JSON record per line (see appendRecord / analyzeChain)
//   <S>/<id>/.lock            single writer lock for this product (pid + ts, stale after 30 s)
//   <project>/.ai-house/      readable summary snapshot written by exportSummary(); NEVER read back by this code.
//
// Threat model: the hash chain detects accidental / naive edits; it is not a signature (anyone who can write the file can recompute it).
import { readFileSync, writeFileSync, mkdirSync, openSync, closeSync, writeSync, fsyncSync, renameSync, existsSync, statSync, lstatSync,
  realpathSync, unlinkSync, readSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pathApi, pathKey, isInside, toFwd } from './platform.mjs';
import { t } from './i18n.mjs';
import { computeRev } from './rev.mjs';
import { emit as hookEmit, ROOT as HOOK_ROOT } from '../hooks/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export const SCHEMA = 3;
export const GENESIS = '0'.repeat(64);
export const PRODUCT_ID_RE = /^prd-[a-f0-9]{8}$/;
export const GATE_ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
export const REC_ID_RE = /^[A-Za-z0-9][\w.-]{5,79}$/;
const SLUG_RE = /^[a-z][a-z0-9-]{0,30}$/;
const AGENT_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;
const LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4'];
export const PRODUCT_STATUSES = ['active', 'paused', 'archived'];
export const EXPORT_DIR_NAME = '.ai-house';
const STALE_MS = 30000;
const MAX_RECORD_BYTES = 256 * 1024;

export class StoreError extends Error {
  constructor(code, message, vars = {}) { super(message); this.name = 'StoreError'; this.code = code; this.vars = vars; }
}
const err = (code, message, vars) => new StoreError(code, message, vars);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// ---------- locations (resolved lazily: tests and the CLI set AI_HOUSE_ROOT / HOME before the call) ----------
// Telemetry of the deterministic steps (exec, env, gates): best-effort, never blocks, no model involved (llm:false), source 'cli' like preview-cli. The event
// goes to the events folder of THIS ai-house root only (an in-process caller with a different AI_HOUSE_ROOT than the hook library loaded with writes nothing).
export function emitEvent(type, meta = {}) {
  try {
    if (HOOK_ROOT !== aihRoot()) return;
    hookEmit({ type, llm: false, meta: { ...meta, llm: false }, session_id: process.env.CLAUDE_CODE_SESSION_ID, source: 'cli', quality: 'MEASURED' });
  } catch { /* silent */ }
}
export const aihRoot = () => process.env.AI_HOUSE_ROOT || join(homedir(), '.claude', 'ai-house');
export const storeRoot = () => join(aihRoot(), 'factory-state');
export const assertProductId = (id) => { if (typeof id !== 'string' || !PRODUCT_ID_RE.test(id)) throw err('INVALID_ID', 'invalid product id', { id: String(id).slice(0, 40) }); return id; };
export const productDir = (id) => join(storeRoot(), assertProductId(id));
const indexFile = () => join(storeRoot(), 'index.json');
const productFile = (id) => join(productDir(id), 'product.json');
const gatesFile = (id) => join(productDir(id), 'gates.jsonl');

// ---------- small fs helpers ----------
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const RETRY = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY']); // Windows reports EPERM / EACCES for a file that is being deleted

function writeFileSynced(file, data, mode = 0o600) {
  const fd = openSync(file, 'w', mode);
  try { writeSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
}
// Atomic write: temp file in the same directory + rename (retried on Windows when the target is briefly busy).
export function writeAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  writeFileSynced(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  for (let i = 0; ; i++) {
    try { renameSync(tmp, file); return; } catch (e) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { try { unlinkSync(tmp); } catch { /* ignore */ } throw e; }
      sleepSync(5 * (i + 1));
    }
  }
}
function readJsonStrict(file, fallback, code) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(text); } catch { throw err(code, 'the file is not valid JSON - refusing to overwrite it', { file: file.split(/[\\/]/).slice(-2).join('/') }); }
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// ---------- writer lock (openSync 'wx', pid + ts, stale after 30 s, retry with backoff) ----------
export function acquireLock(lockPath, { staleMs = STALE_MS, timeoutMs = 20000 } = {}) {
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 });
  const token = randomBytes(8).toString('hex'); const start = Date.now(); let delay = 3;
  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx', 0o600);
      try { writeSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now(), token })); } finally { closeSync(fd); }
      return token;
    } catch (e) { if (!RETRY.has(e.code)) throw e; }
    tryStealStale(lockPath, staleMs);
    if (Date.now() - start > timeoutMs) throw err('LOCK_TIMEOUT', 'could not get the writer lock in time', {});
    sleepSync(delay + Math.floor(Math.random() * delay)); delay = Math.min(delay * 2, 80);
  }
}
function readLockInfo(lockPath) {
  try { const raw = readFileSync(lockPath, 'utf8'); try { const j = JSON.parse(raw); if (j && Number.isFinite(j.ts)) return j; } catch { /* being written */ } return { ts: statSync(lockPath).mtimeMs, pid: null, token: null }; } catch { return null; }
}
// Stealing is serialized by a short-lived mutex (<lock>.steal, 'wx', itself stolen by mtime after 5 s). Inside the mutex the lock is
// re-read and removed only if it is still stale, so a fresh lock taken by someone else is never removed and never "put back".
function tryStealStale(lockPath, staleMs) {
  const info0 = readLockInfo(lockPath); if (!info0) return;
  const stale = (i) => { const age = Date.now() - i.ts; return age > staleMs || (i.pid != null && age > 1000 && !pidAlive(i.pid)); };
  if (!stale(info0)) return;
  const mutex = lockPath + '.steal';
  let fd;
  try { fd = openSync(mutex, 'wx', 0o600); } catch (e) {
    if (!RETRY.has(e.code)) throw e;
    try { if (Date.now() - statSync(mutex).mtimeMs > 5000) unlinkSync(mutex); } catch { /* ignore */ }
    return;
  }
  try { closeSync(fd); } catch { /* ignore */ }
  try {
    const info = readLockInfo(lockPath);
    if (info && stale(info)) { try { unlinkSync(lockPath); } catch { /* already gone */ } }
  } finally { try { unlinkSync(mutex); } catch { /* ignore */ } }
}
export function releaseLock(lockPath, token) {
  const info = readLockInfo(lockPath);
  if (!info || info.token !== token) return; // gone, replaced after a stale steal, or the new owner has not written its token yet: never remove somebody else's lock
  try { unlinkSync(lockPath); } catch { /* already gone */ }
}
export function withFileLock(lockPath, fn, opts) {
  const token = acquireLock(lockPath, opts);
  try { return fn(); } finally { releaseLock(lockPath, token); }
}
export const withProductLock = (id, fn, opts) => { const dir = productDir(id); if (!existsSync(dir)) throw err('NOT_FOUND', 'product does not exist', { id }); return withFileLock(join(dir, '.lock'), fn, opts); };
const withIndexLock = (fn) => withFileLock(join(storeRoot(), 'index.lock'), fn);

// ---------- canonical JSON + hashing ----------
export function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}
export const hashRecord = (rec, prevHash) => { const { hash, ...rest } = rec; return sha256(prevHash + '\n' + canonical(rest)); };
export const newNonce = () => randomBytes(16).toString('hex');
export const nonceHash = (nonce) => sha256(String(nonce));
export const newRecId = () => 'R-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + randomBytes(4).toString('hex');

// ---------- path rules (pure; tested with Windows-style paths on every OS) ----------
// Returns null when the (already realpath'ed) project root is acceptable, else a reason code.
export function rootPathProblem(realPath, { home, claudeDirs, aihRoot: aih, platform = process.platform } = {}) {
  const api = pathApi(platform);
  if (typeof realPath !== 'string' || !realPath || !api.isAbsolute(realPath) || (platform === 'win32' && !/^([A-Za-z]:[\\/]|\\\\)/.test(realPath))) return 'not-absolute'; // Windows: a drive or UNC path (a bare "\\dir" is relative to the current drive)
  const p = api.resolve(realPath);
  if (api.parse(p).root === p) return 'filesystem-root';
  const homes = (Array.isArray(home) ? home : [home]).filter(Boolean);
  for (const h of homes) {
    if (pathKey(p, platform) === pathKey(h, platform) || isInside(p, h, platform)) return 'home'; // HOME itself or an ancestor of it (/Users)
    const claude = api.join(h, '.claude');
    if (pathKey(p, platform) === pathKey(claude, platform) || isInside(claude, p, platform)) return 'under-claude';
  }
  for (const claude of [].concat(claudeDirs || [])) if (claude && (pathKey(p, platform) === pathKey(claude, platform) || isInside(claude, p, platform))) return 'under-claude'; // realpath of ~/.claude (symlinked dotfiles)
  for (const a of [].concat(aih || [])) if (a && (pathKey(p, platform) === pathKey(a, platform) || isInside(a, p, platform))) return 'under-ai-house';
  return null;
}
// productPath: "." or a relative path inside the root (forward slashes, no "..", no drive / UNC / absolute part).
export function normalizeProductPath(input) {
  const raw = input == null || input === '' ? '.' : String(input);
  if (/[\u0000-\u001f]/.test(raw)) throw err('INVALID_PRODUCT_PATH', 'invalid product path', {});
  const s = toFwd(raw);
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) throw err('INVALID_PRODUCT_PATH', 'the product path must be relative to the project root', {});
  const segs = s.split('/').filter((x) => x !== '' && x !== '.');
  if (segs.some((x) => x === '..')) throw err('INVALID_PRODUCT_PATH', 'the product path must stay inside the project root', {});
  return segs.length ? segs.join('/') : '.';
}
// the same folder must not be registered twice: compared case-insensitively on Windows and macOS (their default file systems are)
const keyOf = (root, productPath, platform = process.platform) => { const k = pathKey(root, platform) + '::' + productPath; return platform === 'win32' || platform === 'darwin' ? k.toLowerCase() : k; };
const realOr = (p) => { try { return realpathSync.native(p); } catch { return p; } };
const rootCtx = (platform) => { const home = homedir(); return { home: [home, realOr(home)], claudeDirs: [realOr(join(home, '.claude'))], aihRoot: [aihRoot(), realOr(aihRoot())], platform }; };

// ---------- product data ----------
const str = (v, max) => { if (v == null) return ''; return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max); };
const slugList = (v, label, max = 10) => {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (arr.length > max || arr.some((x) => typeof x !== 'string' || !SLUG_RE.test(x))) throw err('INVALID_FIELD', 'invalid list', { field: label });
  return [...new Set(arr)];
};
function newProduct({ id, name, root, productPath, projectKey, targets, divisions, level, ui, designOnly, now }) {
  return { schema: SCHEMA, id, name, root, productPath, projectKey: projectKey || null, divisions, targets, level: level || null, phase: 'new', status: 'active', version: '0.0.0', team: [], ui: !!ui, designOnly: !!designOnly, authDataPii: false, planLocked: null, consumedApprovals: [], chainHead: null,
    commandsProposed: null, commandsLocked: null, commandsHash: null, buildDefHash: null, buildDefFiles: [], lockedBy: null, createdAt: now, updatedAt: now };
}
// ---------- plan binding (security fix M2): level, ui, authDataPii and targets are part of what the owner approves ----------
export const planInputsOf = (p) => ({ level: p?.level || null, ui: !!p?.ui, authDataPii: !!p?.authDataPii, targets: [...new Set(p?.targets || [])].sort() });
// the plan values readiness and the gate CLI use: the LOCKED plan when there is one, else the product's current fields (one rule, CR-14)
export const planContext = (p) => { const plan = p && p.planLocked; return { level: (plan && plan.level) || (p && p.level) || null, ui: plan ? !!plan.ui : !!(p && p.ui), authDataPii: plan ? !!plan.authDataPii : !!(p && p.authDataPii) }; };
export const hashPlan = (p) => sha256(canonical(planInputsOf(p)));
// after any change of those fields: a lock made for the old values is void (needs a new plan approval). Returns true when a lock was cleared.
function voidLockIfPlanChanged(p) {
  if (!p.planLocked || p.planLocked.planHash === hashPlan(p)) return false;
  p.commandsLocked = null; p.lockedBy = null; p.planLocked = null; return true;
}
// Fields settable through `product set` / updateProduct, each validated. Commands, status 'archived' and ids are never set here.
const parseBool = (v, field) => { if (v === true || v === 'true' || v === '1' || v === 'yes') return true; if (v === false || v === 'false' || v === '0' || v === 'no') return false; throw err('INVALID_FIELD', field + ' must be true or false', { field }); };
const SETTERS = {
  name: (v) => { const s = str(v, 80); if (!s) throw err('INVALID_FIELD', 'the name is empty', { field: 'name' }); return s; },
  level: (v) => { if (v === null || v === '' || v === 'none') return null; if (!LEVELS.includes(v)) throw err('INVALID_FIELD', 'level must be L0-L4', { field: 'level' }); return v; },
  phase: (v) => { if (!SLUG_RE.test(String(v))) throw err('INVALID_FIELD', 'phase must be a lowercase word', { field: 'phase' }); return String(v); },
  status: (v) => { if (!['active', 'paused'].includes(v)) throw err('INVALID_FIELD', 'status must be active or paused (use archive for the rest)', { field: 'status' }); return v; },
  version: (v) => { const s = str(v, 30); if (!/^[0-9A-Za-z][\w.+-]{0,29}$/.test(s)) throw err('INVALID_FIELD', 'invalid version', { field: 'version' }); return s; },
  targets: (v) => slugList(v, 'targets'),
  divisions: (v) => slugList(v, 'divisions'),
  ui: (v) => parseBool(v, 'ui'),
  designOnly: (v) => parseBool(v, 'designOnly'),
  team: (v) => { const a = Array.isArray(v) ? v : String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean); if (a.length > 30 || a.some((x) => !AGENT_RE.test(String(x)))) throw err('INVALID_FIELD', 'invalid team list', { field: 'team' }); return [...new Set(a)]; },
};
export const SETTABLE_FIELDS = Object.keys(SETTERS);

export function readIndex() {
  const j = readJsonStrict(indexFile(), [], 'INDEX_CORRUPT');
  if (!Array.isArray(j)) throw err('INDEX_CORRUPT', 'index.json is not a list - refusing to overwrite it', {});
  return j;
}
export function getProduct(id) {
  assertProductId(id);
  const p = readJsonStrict(productFile(id), null, 'PRODUCT_CORRUPT');
  return p && typeof p === 'object' && p.id === id ? p : null;
}
export const requireProduct = (id) => getProduct(id) || (() => { throw err('NOT_FOUND', 'product does not exist', { id }); })();
export function listProducts({ includeArchived = false } = {}) {
  return readIndex().filter((e) => includeArchived || !e.archived);
}

// product init. Rules: existing directory, realpath, not "/", not HOME, not under ~/.claude (nor inside AI House itself),
// one product per (root, productPath); a duplicate NAME only warns. Returns { product, warnings, record }.
export function productInit({ name, root, productPath, projectKey, targets, divisions, level, ui, designOnly, platform = process.platform } = {}) {
  const nm = SETTERS.name(name);
  if (typeof root !== 'string' || !root) throw err('PATH_REJECTED', 'the project folder is missing', { reason: 'missing' });
  let real;
  try { if (!statSync(root).isDirectory()) throw err('PATH_REJECTED', 'not a directory', { reason: 'not-a-directory' }); real = realpathSync.native(root); }
  catch (e) { if (e instanceof StoreError) throw e; throw err('PATH_REJECTED', 'the project folder does not exist', { reason: 'not-found' }); }
  const why = rootPathProblem(real, rootCtx(platform));
  if (why) throw err('PATH_REJECTED', 'this folder cannot be a product root: ' + why, { reason: why });
  const pp = normalizeProductPath(productPath);
  if (pp !== '.') {
    let sub;
    try { if (!statSync(join(real, pp)).isDirectory()) throw new Error('x'); sub = realpathSync.native(join(real, pp)); } catch { throw err('PATH_REJECTED', 'the product path is not a folder inside the root', { reason: 'product-path-not-found' }); }
    if (!isInside(real, sub, platform)) throw err('PATH_REJECTED', 'the product path leaves the project root', { reason: 'product-path-outside' });
    const subWhy = rootPathProblem(sub, rootCtx(platform));
    if (subWhy) throw err('PATH_REJECTED', 'this folder cannot be a product folder: ' + subWhy, { reason: subWhy });
  }
  const key = keyOf(real, pp);
  const now = new Date().toISOString();
  const made = withIndexLock(() => {
    const idx = readIndex();
    const dupPath = idx.find((e) => !e.archived && keyOf(e.root, e.productPath) === key);
    if (dupPath) throw err('DUPLICATE_PATH', 'a product already exists for this folder', { id: dupPath.id, name: dupPath.name });
    const warnings = [];
    const dupName = idx.find((e) => !e.archived && e.name.toLowerCase() === nm.toLowerCase());
    if (dupName) warnings.push({ code: 'DUPLICATE_NAME', id: dupName.id, name: dupName.name });
    let id; do { id = 'prd-' + randomBytes(4).toString('hex'); } while (idx.some((e) => e.id === id) || existsSync(join(storeRoot(), id)));
    const product = newProduct({ id, name: nm, root: real, productPath: pp, projectKey: str(projectKey, 120) || null, targets: targets == null ? [] : slugList(targets, 'targets'),
      divisions: divisions == null ? [] : slugList(divisions, 'divisions'), level: level == null ? null : SETTERS.level(level), ui: ui == null ? false : SETTERS.ui(ui), designOnly: designOnly == null ? false : SETTERS.designOnly(designOnly), now });
    mkdirSync(join(storeRoot(), id), { recursive: true, mode: 0o700 });
    writeAtomic(productFile(id), product);
    idx.push({ id, name: nm, root: real, productPath: pp, projectKey: product.projectKey, createdAt: now, archived: false });
    writeAtomic(indexFile(), idx);
    return { product, warnings };
  });
  const record = appendRecord(made.product.id, { type: 'product.created', writer: 'cli', name: nm, productPath: pp });
  return { ...made, record };
}

// Mutates product.json and appends a chain record under ONE lock acquisition.
function mutateProduct(id, type, fn, extra = {}) {
  return withProductLock(id, () => {
    const p = requireProduct(id); const before = JSON.stringify(p);
    const r = fn(p) || [];
    const changed = Array.isArray(r) ? r : r.changed; const more = Array.isArray(r) ? {} : r.extra;
    const pre = { type, writer: 'cli', fields: changed, ...extra, ...more };
    if (Buffer.byteLength(JSON.stringify(pre)) > MAX_RECORD_BYTES) throw err('RECORD_TOO_LARGE', 'the record is too large', {});
    if (JSON.stringify(p) !== before) { p.updatedAt = new Date().toISOString(); writeAtomic(productFile(id), p); }
    const record = appendUnlocked(id, { type, writer: 'cli', fields: changed, ...extra, ...more });
    return { product: p, record };
  });
}
export function updateProduct(id, patch = {}) {
  const keys = Object.keys(patch);
  if (!keys.length) throw err('INVALID_FIELD', 'nothing to change', { field: '-' });
  for (const k of keys) if (!Object.hasOwn(SETTERS, k)) throw err('INVALID_FIELD', 'this field cannot be set', { field: String(k).slice(0, 30) });
  const clean = Object.fromEntries(keys.map((k) => [k, SETTERS[k](patch[k])])); // validate before taking the lock
  let lockCleared = false;
  const res = mutateProduct(id, 'product.updated', (p) => {
    if (p.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id });
    for (const [k, v] of Object.entries(clean)) p[k] = v;
    lockCleared = voidLockIfPlanChanged(p);
    return lockCleared ? { changed: Object.keys(clean), extra: { lockCleared: true } } : Object.keys(clean);
  });
  return { ...res, lockCleared };
}
// `team plan --product` stores the plan inputs it was run with (level, ui, authDataPii) so the plan approval can bind them. Voids a lock when they change.
export function setPlanInputs(id, { level, ui, authDataPii } = {}) {
  const clean = {};
  if (level !== undefined) clean.level = SETTERS.level(level);
  if (ui !== undefined) clean.ui = SETTERS.ui(ui);
  if (authDataPii !== undefined) clean.authDataPii = authDataPii === true;
  let lockCleared = false; let changedKeys = [];
  const res = mutateProduct(id, 'product.planinputs', (p) => {
    if (p.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id });
    for (const [k, v] of Object.entries(clean)) if (JSON.stringify(p[k] ?? null) !== JSON.stringify(v)) { p[k] = v; changedKeys.push(k); }
    lockCleared = voidLockIfPlanChanged(p);
    return { changed: changedKeys, extra: lockCleared ? { lockCleared: true } : {} };
  });
  return { ...res, lockCleared, changed: changedKeys, planHash: hashPlan(res.product) };
}
export function archiveProduct(id) {
  const res = mutateProduct(id, 'product.archived', (p) => { if (p.status === 'archived') throw err('ARCHIVED', 'the product is already archived', { id }); p.status = 'archived'; p.archivedAt = new Date().toISOString(); return ['status']; });
  withIndexLock(() => { const idx = readIndex(); const e = idx.find((x) => x.id === id); if (e && !e.archived) { e.archived = true; writeAtomic(indexFile(), idx); } });
  return res;
}

// ---------- command locking (ARCHITECTURE-PLAN 3.1, the store's part) ----------
// commandsProposed = { <gate>: { argv: [..], standard: bool, line?: "plain-language line" } }. `standard` = the argv equals a profile
// default; the store RECOMPUTES it from divisions.json (setCommandsProposed and lockCommands) - a flag supplied by the proposer is ignored.
export function cleanCommands(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw err('INVALID_COMMANDS', 'commands must be an object { gate: {argv} }', {});
  const out = {}; const gates = Object.keys(map);
  if (!gates.length || gates.length > 30) throw err('INVALID_COMMANDS', 'between 1 and 30 gates expected', {});
  for (const g of gates.sort()) {
    const c = map[g];
    if (!GATE_ID_RE.test(g)) throw err('INVALID_COMMANDS', 'invalid gate id', { gate: g.slice(0, 30) });
    const argv = c && c.argv;
    if (!Array.isArray(argv) || !argv.length || argv.length > 64 || argv.some((a) => typeof a !== 'string' || !a || a.length > 1000 || /[\u0000\r\n]/.test(a))) throw err('INVALID_COMMANDS', 'argv must be 1-64 non-empty single-line strings', { gate: g });
    out[g] = { argv: [...argv], standard: c.standard === true, line: str(c.line, 200) };
  }
  return out;
}
export const hashCommands = (map) => sha256(canonical(cleanCommands(map)));
export function setCommandsProposed(id, commands) {
  const clean = cleanCommands(commands); // the `standard` flag stays as supplied (it is part of the approved hash); lockCommands ignores it and recomputes
  return mutateProduct(id, 'commands.proposed', (p) => { if (p.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id }); p.commandsProposed = clean; return ['commandsProposed']; }, { commandsHash: hashCommands(clean) });
}
// `approval` is the stored approval object (manage.mjs). Succeeds only for an APPROVED plan approval bound to this product and to the
// hash of the CURRENT proposal. A plan approval recorded in the chat (decidedVia != gui) may lock only profile-standard commands.
export function lockCommands(id, approval, { writer = 'cli' } = {}) {
  return mutateProduct(id, 'commands.locked', (p) => {
    if (p.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id });
    if (!p.commandsProposed || !Object.keys(p.commandsProposed).length) throw err('NO_PROPOSAL', 'there are no proposed commands to lock', { id });
    const a = approval;
    if (!a || typeof a !== 'object') throw err('NO_APPROVAL', 'a plan approval is required', {});
    if (a.status !== 'APPROVED') throw err('APPROVAL_NOT_APPROVED', 'the plan approval is not APPROVED', { status: String(a.status) });
    if (a.kind !== 'plan') throw err('APPROVAL_WRONG_KIND', 'the approval is not a plan approval', { kind: String(a.kind) });
    if (!a.subject || a.subject.productId !== id) throw err('APPROVAL_WRONG_PRODUCT', 'the approval belongs to another product', {});
    if (a.consumedBy || (p.consumedApprovals || []).includes(String(a.id))) throw err('APPROVAL_CONSUMED', 'this approval was already used to lock commands - request a new plan approval', {});
    const h = hashCommands(p.commandsProposed);
    const ph = hashPlan(p);
    if (a.subject.planHash !== ph) throw err('PLAN_HASH_MISMATCH', 'the approval does not cover the current level / ui / auth-data-pii / targets (they changed or were not part of the approval)', {});
    if (a.subject.commandsHash !== h) throw err('APPROVAL_HASH_MISMATCH', 'the approval does not match the proposed commands (they changed after approval)', {});
    const via = a.decidedVia === 'gui' ? 'gui' : 'chat';
    // "standard" is computed HERE from the division profiles (exact argv match); a `standard` flag in the proposal is ignored (A1 review, MEDIUM)
    const custom = Object.entries(p.commandsProposed).filter(([g, c]) => !isStandardArgv(p, g, c.argv)).map(([g]) => g);
    if (via !== 'gui' && custom.length) throw err('CHAT_CUSTOM_REFUSED', 'custom commands need an approval from the Control Center', { gates: custom.join(', ') });
    p.commandsLocked = Object.fromEntries(Object.entries(p.commandsProposed).map(([g, c]) => [g, [...c.argv]]));
    p.commandsHash = h; p.lockedBy = { approvalId: String(a.id), via, at: new Date().toISOString() };
    p.planLocked = { ...planInputsOf(p), planHash: ph }; // read by readiness (P1c): the values the owner approved
    p.consumedApprovals = [...(p.consumedApprovals || []), String(a.id)].slice(-200);
    return { changed: ['commandsLocked'], extra: { commandsHash: h, planHash: ph, approvalId: String(a.id), via } };
  }, { writer });
}

// `product lock --standard` (plan 3.1 step 4): re-lock after scaffolding / a build-definition change WITHOUT a new approval - only when the plan the owner approved is
// unchanged (planLocked.planHash = the current plan) and EVERY command is profile-standard (the store recomputes that; a custom command needs a new plan approval via the GUI).
// The commands that apply are the current proposal when there is one, else the locked ones; the build-definition hash is recorded anew.
export function relockStandard(id, { hash, files }) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || !Array.isArray(files) || files.length > 300 || files.some((f) => typeof f !== 'string' || f.length > 300)) throw err('INVALID_FIELD', 'invalid build definition', { field: 'buildDefHash' });
  return mutateProduct(id, 'commands.relocked', (p) => {
    if (p.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id });
    if (!p.commandsLocked || !p.planLocked || !p.lockedBy) throw err('RELOCK_NOT_LOCKED', 'the commands were never locked with an approval - lock them with a plan approval first', { id });
    if (p.planLocked.planHash !== hashPlan(p)) throw err('PLAN_HASH_MISMATCH', 'the approval does not cover the current level / ui / auth-data-pii / targets (they changed or were not part of the approval)', {});
    const useProposal = !!(p.commandsProposed && Object.keys(p.commandsProposed).length);
    const cand = useProposal ? Object.fromEntries(Object.entries(p.commandsProposed).map(([g, c]) => [g, c.argv])) : p.commandsLocked;
    const custom = Object.entries(cand).filter(([g, argv]) => !isStandardArgv(p, g, argv)).map(([g]) => g);
    if (custom.length) throw err('RELOCK_CUSTOM', 'custom commands need a plan approval from the Control Center', { gates: custom.join(', ') });
    p.commandsLocked = Object.fromEntries(Object.entries(cand).map(([g, argv]) => [g, [...argv]]));
    if (useProposal) p.commandsHash = hashCommands(p.commandsProposed);
    p.buildDefHash = hash; p.buildDefFiles = [...files];
    p.lockedBy = { ...p.lockedBy, relockedAt: new Date().toISOString(), relockedBy: 'standard' };
    return { changed: ['commandsLocked', 'buildDefHash'], extra: { buildDefHash: hash, files: files.length, via: 'standard' } };
  });
}

// Stores the build-definition hash + file list computed at lock time (slice P1c, plan 3.1 step 5). Called by `product lock` right after lockCommands and by an owner-accepted re-lock.
export function setBuildDef(id, { hash, files }) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || !Array.isArray(files) || files.length > 300 || files.some((f) => typeof f !== 'string' || f.length > 300)) throw err('INVALID_FIELD', 'invalid build definition', { field: 'buildDefHash' });
  return mutateProduct(id, 'builddef.locked', (p) => { if (p.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id }); p.buildDefHash = hash; p.buildDefFiles = [...files]; return ['buildDefHash']; }, { buildDefHash: hash, files: files.length });
}

// ---------- hash chain: gates.jsonl ----------
// record = { recId, ts, type, ...fields, nonceHash, prevHash, hash }; hash = sha256(prevHash + "\n" + canonical(record without hash)).
// type 'gate' is what the gate CLI (slice P1c) writes; the store itself writes product.* / commands.* / approval.* / chain.recovery.
// Recovery semantics: the first bad record is a BREAK. Records from the break on are untrusted ("invalid") until a 'chain.recovery'
// record appears whose prevHash is the hash of the last valid record; appendRecord writes that recovery record itself, so the owner
// simply re-runs the affected gates and the new records are valid again. Records before the break always stay valid.
export function analyzeChain(lines, head = undefined) { // head: null = product.json has no chainHead (checked); undefined = the caller does not check the head
  const records = []; const breaks = []; let prevValid = GENESIS; let open = null;
  lines.forEach((line, index) => {
    let rec = null; try { rec = JSON.parse(line); } catch { /* unparseable */ }
    const base = rec && typeof rec === 'object' && !Array.isArray(rec) ? rec : null;
    const bad = (reason) => {
      let why = 'after-break';
      if (!open) { open = { index, recId: base?.recId ?? null, reason }; breaks.push(open); why = reason; }
      records.push({ ...(base || { raw: String(line).slice(0, 80) }), valid: false, reason: why, index });
    };
    if (!base) return bad('unparseable');
    const hashOk = typeof base.hash === 'string' && hashRecord(base, base.prevHash) === base.hash;
    if (open) {
      if (base.type === 'chain.recovery' && base.prevHash === prevValid && hashOk && base.brokenIndex === open.index) { open.recovered = true; open = null; prevValid = base.hash; records.push({ ...base, valid: true, index }); return; }
      return bad('after-break');
    }
    if (base.prevHash !== prevValid) return bad('prev-hash-mismatch');
    if (!hashOk) return bad('hash-mismatch');
    if (base.seq !== undefined && base.seq !== index + 1) return bad('seq-mismatch'); // records without seq (older ones) are read as seq = position
    prevValid = base.hash;
    if (base.type === 'chain.truncated') breaks.push({ index, recId: base.recId ?? null, reason: 'truncated', recovered: true }); // a recorded (acknowledged) truncation stays visible
    records.push({ ...base, valid: true, index });
  });
  // tail truncation (security fix M4): product.json keeps { headHash, seq } of the last append; a file that ends before it (or whose record at that seq differs) was cut or rewritten
  let truncated = null;
  if (head && Number.isInteger(head.seq) && typeof head.headHash === 'string') {
    const at = records[head.seq - 1];
    if (lines.length < head.seq) truncated = { expectedSeq: head.seq, foundSeq: lines.length };
    else if (at && at.hash !== head.headHash) truncated = { expectedSeq: head.seq, foundSeq: lines.length, reason: 'head-mismatch' };
  } else if (head === null && records.some((r) => r.seq !== undefined)) {
    // N3: records carry seq (written by this store) but product.json has no chainHead: the head was removed, so tail truncation cannot be ruled out
    truncated = { expectedSeq: null, foundSeq: lines.length, reason: 'head-missing' };
  }
  const invalid = records.filter((r) => !r.valid);
  const status = open ? 'broken' : truncated ? 'truncated' : !breaks.length ? 'ok' : 'recovered';
  return { ok: !breaks.length && !truncated, status, truncated, total: lines.length, validCount: records.length - invalid.length, brokenAt: breaks[0] ? { index: breaks[0].index, recId: breaks[0].recId, reason: breaks[0].reason } : truncated ? { index: lines.length, recId: records.length ? records[records.length - 1].recId ?? null : null, reason: 'truncated' } : null, breaks, openBreak: open, lastValidHash: prevValid, records };
}
const readLines = (id) => { try { return readFileSync(gatesFile(id), 'utf8').split('\n').filter((l) => l.trim() !== ''); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
const headOf = (id) => { try { return getProduct(id)?.chainHead || null; } catch { return null; } };
export function verifyChain(id) { assertProductId(id); const a = analyzeChain(readLines(id), headOf(id)); const { records, ...rest } = a; return rest; }
export function readRecords(id, { type } = {}) { assertProductId(id); const a = analyzeChain(readLines(id), headOf(id)); return { integrity: { ok: a.ok, status: a.status, brokenAt: a.brokenAt }, records: type ? a.records.filter((r) => r.type === type) : a.records }; }

function appendUnlocked(id, fields, { recId, nonce } = {}) {
  if (!fields || typeof fields.type !== 'string' || !/^[a-z][\w.-]{1,40}$/.test(fields.type)) throw err('INVALID_RECORD', 'a record needs a type', {});
  const rid = recId || newRecId(); if (!REC_ID_RE.test(rid)) throw err('INVALID_RECORD', 'invalid record id', {});
  const n = nonce || newNonce();
  const file = gatesFile(id);
  const lines = readLines(id); const head = headOf(id); const a = analyzeChain(lines, head);
  if (a.records.some((r) => r.recId === rid)) throw err('DUPLICATE_RECORD', 'record id already used', {});
  let prev = a.lastValidHash; const batch = []; let seq = lines.length;
  const make = (body) => { const rec = { ...body, seq: ++seq, prevHash: prev }; rec.hash = hashRecord(rec, prev); prev = rec.hash; batch.push(rec); return rec; };
  if (a.openBreak) make({ recId: newRecId(), ts: new Date().toISOString(), type: 'chain.recovery', writer: 'store', brokenIndex: a.openBreak.index, brokenRecId: a.openBreak.recId, reason: a.openBreak.reason, nonceHash: nonceHash(newNonce()) });
  if (a.truncated) make({ recId: newRecId(), ts: new Date().toISOString(), type: 'chain.truncated', writer: 'store', expectedSeq: a.truncated.expectedSeq, foundSeq: a.truncated.foundSeq, nonceHash: nonceHash(newNonce()) }); // acknowledged in the chain; the old head is replaced below
  const { recId: _r, seq: _s, ts: _t, nonceHash: _n, prevHash: _p, hash: _h, ...rest } = fields;
  const rec = make({ recId: rid, ts: new Date().toISOString(), ...rest, nonceHash: nonceHash(n) });
  const text = batch.map((r) => JSON.stringify(r)).join('\n') + '\n';
  if (Buffer.byteLength(text) > MAX_RECORD_BYTES) throw err('RECORD_TOO_LARGE', 'the record is too large', {});
  let lead = ''; // a crashed writer may have left a last line without newline: start on a fresh line
  try { const st = statSync(file); if (st.size > 0) { const fd = openSync(file, 'r'); try { const b = Buffer.alloc(1); readSync(fd, b, 0, 1, st.size - 1); if (b[0] !== 10) lead = '\n'; } finally { closeSync(fd); } } } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const fd = openSync(file, 'a', 0o600);
  try { writeSync(fd, lead + text); fsyncSync(fd); } finally { closeSync(fd); }
  // keep { headHash, seq } in product.json under the same lock (file first: a crash in between leaves the head BEHIND the file, which is not a truncation)
  const pj = getProduct(id); if (pj) { pj.chainHead = { headHash: rec.hash, seq: rec.seq }; writeAtomic(productFile(id), pj); }
  return { recId: rid, nonce: n, record: rec, recovered: !!a.openBreak };
}

// Append one record (lock -> read -> verify -> append -> fsync -> unlock). Returns { recId, nonce, record, recovered }.
export function appendRecord(id, fields, opts) { return withProductLock(id, () => appendUnlocked(id, fields, opts)); }
// Records a chain event for a product on behalf of another module (approval.recorded etc.).
export const recordEvent = (id, type, data = {}) => appendRecord(id, { type, writer: 'cli', ...data });

// ---------- status ----------
export function productStatus(id) {
  const product = requireProduct(id); const v = verifyChain(id);
  const recs = readRecords(id, { type: 'gate' }).records.filter((r) => r.valid);
  const latest = {}; for (const r of recs) if (typeof r.gate === 'string') latest[r.gate] = r;
  return { product, integrity: { ok: v.ok, status: v.status, brokenAt: v.brokenAt, total: v.total, validCount: v.validCount }, gates: latest };
}

function derivedReadiness(id) { try { const j = JSON.parse(readFileSync(join(productDir(id), 'readiness.json'), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } }
// ---------- export (readable snapshot inside the project; written only, NEVER read back) ----------
export function exportSummary(id, { platform = process.platform } = {}) {
  const product = requireProduct(id);
  let realRoot; try { realRoot = realpathSync.native(product.root); if (!statSync(realRoot).isDirectory()) throw new Error('x'); } catch { throw err('EXPORT_ROOT_MISSING', 'the project folder no longer exists', {}); }
  const projectDir = product.productPath === '.' ? realRoot : join(realRoot, product.productPath);
  let realProject; try { realProject = realpathSync.native(projectDir); } catch { throw err('EXPORT_ROOT_MISSING', 'the product folder no longer exists', {}); }
  if (realProject !== realRoot && !isInside(realRoot, realProject, platform)) throw err('EXPORT_PATH_REJECTED', 'the product folder leaves the project root', {});
  const why = rootPathProblem(realRoot, rootCtx(platform));
  if (why) throw err('EXPORT_PATH_REJECTED', 'the project root is not allowed any more: ' + why, { reason: why });
  if (realProject !== realRoot) { const w2 = rootPathProblem(realProject, rootCtx(platform)); if (w2) throw err('EXPORT_PATH_REJECTED', 'the product folder is not allowed: ' + w2, { reason: w2 }); }
  const dir = join(realProject, EXPORT_DIR_NAME);
  try { if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) throw err('EXPORT_PATH_REJECTED', 'the .ai-house entry is not a plain folder', {}); } catch (e) { if (e instanceof StoreError) throw e; if (e.code !== 'ENOENT') throw e; }
  const st = productStatus(id);
  const { root: _root, chainHead: _head, consumedApprovals: _ca, ...pub } = st.product; // the absolute root (it holds the user name) and internal bookkeeping are not exported; nothing here needs a .gitignore
  const gates = Object.fromEntries(Object.entries(st.gates).map(([g, r]) => [g, { verdict: r.verdict ?? null, evidenceType: r.evidenceType ?? null, ts: r.ts, recId: r.recId }]));
  mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  writeAtomic(join(dir, 'product.json'), { _snapshot: 'read-only summary written by AI House; edits here are ignored', ...pub });
  writeAtomic(join(dir, 'gates-summary.json'), { schema: 1, productId: id, generatedAt: now, integrity: st.integrity, gates });
  let derived = derivedReadiness(id); // the store's own DERIVED readiness.json (slice P1c); nothing is ever read from the project folder
  if (derived && typeof derived.rev === 'string') { // a copy of an old verdict must not look current: the product changed since it was computed -> stale, no label (S-F11)
    try {
      const cur = computeRev({ root: product.root, productPath: product.productPath, revExclude: revExcludeOf(product) });
      if (cur.rev !== derived.rev) derived = { ...derived, stale: true, staleReason: 'rev-changed (the files changed after this readiness was computed)', currentRev: cur.rev, wasCodeVerified: derived.codeVerified, wasDeliveryReady: derived.deliveryReady, codeVerified: false, deliveryReady: false };
    } catch { /* the snapshot is still written; it just is not marked */ }
  }
  writeAtomic(join(dir, 'readiness.json'), derived && typeof derived === 'object' ? { ...derived, exportedAt: now } : { schema: 1, productId: id, generatedAt: now, computed: false, note: 'run: house.mjs readiness --product ' + id });
  writeAtomic(join(dir, 'README.md'), t('factory.export.readme', { name: pub.name, id, when: now }));
  return { dir, files: ['product.json', 'gates-summary.json', 'readiness.json', 'README.md'] };
}

// ---------- gate catalog (ai-house/factory/gates.json: data only) ----------
let catalog = null;
export function loadGates() {
  if (!catalog) catalog = JSON.parse(readFileSync(join(here, '..', 'factory', 'gates.json'), 'utf8'));
  return catalog;
}
// ---------- division profiles (ai-house/factory/divisions.json: data only) ----------
let divCatalog = null;
export function loadDivisions() {
  if (!divCatalog) divCatalog = JSON.parse(readFileSync(join(here, '..', 'factory', 'divisions.json'), 'utf8'));
  return divCatalog;
}
// target or division names -> division ids (aliases resolved, unknown names dropped, deduped)
export function resolveDivisionIds(names = []) {
  const d = loadDivisions(); const out = [];
  for (const n of Array.isArray(names) ? names : []) { const k = Object.hasOwn(d.aliases || {}, n) ? d.aliases[n] : n; if (Object.hasOwn(d.divisions, k) && !out.includes(k)) out.push(k); }
  return out;
}
export const productDivisionIds = (p) => resolveDivisionIds([...(p?.divisions || []), ...(p?.targets || [])]);
// the profile's rev excludes of every division of the product (one derivation for rev, exec, readiness and the CLI)
export const revExcludeOf = (p) => [...new Set(productDivisionIds(p).flatMap((id) => loadDivisions().divisions[id]?.revExclude || []))];
// every argv a profile entry allows: an array, or { default, win32 } (all variants count - the plan may be made on another OS than the lock)
export function profileArgvs(entry) {
  const a = entry && entry.argv; if (!a) return [];
  const list = Array.isArray(a) ? [a] : [a.default, a.win32];
  return list.filter((x) => Array.isArray(x) && x.length && x.every((y) => typeof y === 'string'));
}
export const profileArgvFor = (entry, platform = process.platform) => { const a = entry && entry.argv; if (!a) return null; return Array.isArray(a) ? a : (platform === 'win32' && a.win32) || a.default || null; };
// Is `argv` EXACTLY the profile command of `gate` in one of the product's divisions? (plan 3.1: computed here, never taken from the caller)
export function isStandardArgv(product, gate, argv) {
  if (!Array.isArray(argv)) return false;
  const d = loadDivisions();
  return productDivisionIds(product).some((id) => profileArgvs(d.divisions[id]?.profile?.[gate]).some((p) => p.length === argv.length && p.every((x, i) => x === argv[i])));
}
// -> { state: 'mandatory'|'optional'|'na', reason? }  (L0-L1 are always N/A with a reason, AC-17)
export function gateApplicability(gateId, level, ctx = {}) {
  const g = loadGates().gates[gateId]; if (!g) throw err('UNKNOWN_GATE', 'unknown gate', { gate: String(gateId).slice(0, 30) });
  const base = g.levels[level]; if (!base) throw err('INVALID_FIELD', 'level must be L0-L4', { field: 'level' });
  if (base === 'na') return { state: 'na', reason: level === 'L0' || level === 'L1' ? 'level-too-small' : 'not-at-this-level' };
  const cond = g.appliesWhen && g.appliesWhen[level];
  if (cond === 'ui' && !ctx.ui) return { state: 'na', reason: 'not-ui' };
  if (cond === 'auth-data-pii' && !ctx.authDataPii) return { state: 'na', reason: 'no-auth-data-pii' };
  return { state: base };
}
// Is `writer` the only allowed path for `evidenceType` (and may that type satisfy `gate`)? Pure data lookup (plan 3.7).
export function isWriterAllowed(evidenceType, writer, gate) {
  const e = loadGates().evidenceTypes[evidenceType]; if (!e || e.writer !== writer) return false;
  return gate == null ? true : e.satisfies.includes(gate);
}
