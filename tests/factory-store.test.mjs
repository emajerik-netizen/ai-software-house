// Factory store (Extension 4, slice P1a): path rules, duplicates, hash chain + tamper detection + recovery, writer lock under concurrency,
// export that is never read back, gate catalog data, i18n namespace contract and the `house.mjs product` CLI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, symlinkSync, readdirSync, rmSync, existsSync, appendFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { REPO, IS_WIN, tempHome, baseEnv, run } from './helpers.mjs';

const HOME = tempHome('aih-fs-');
const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const { t } = await import('../ai-house/lib/i18n.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
const STORE_URL = pathToFileURL(join(REPO, 'ai-house', 'lib', 'factory-store.mjs')).href;

let n = 0;
const proj = (name = 'p' + ++n) => { const d = join(HOME, 'work', name); mkdirSync(d, { recursive: true }); return d; };
const init = (o = {}) => S.productInit({ name: 'App ' + ++n, root: proj(), ...o });
const lines = (id) => readFileSync(join(S.productDir(id), 'gates.jsonl'), 'utf8').split('\n').filter(Boolean);
const gate = (id, g = 'build', extra = {}) => S.appendRecord(id, { type: 'gate', gate: g, verdict: 'PASS', evidenceType: 'local-build', ...extra });

after(() => rmSync(HOME, { recursive: true, force: true }));

// ---------------------------------------------------------------- path rules
test('rootPathProblem: /, drive root, HOME, ~/.claude, AI House dir - POSIX and Windows-style paths (pure)', () => {
  const posix = { home: '/data/me', aihRoot: '/data/me/.claude/ai-house', platform: 'linux' };
  assert.equal(S.rootPathProblem('/', posix), 'filesystem-root');
  assert.equal(S.rootPathProblem('/data/me', posix), 'home');
  assert.equal(S.rootPathProblem('/data/me/.claude', posix), 'under-claude');
  assert.equal(S.rootPathProblem('/data/me/.claude/skills/x', posix), 'under-claude');
  assert.equal(S.rootPathProblem('/data/me/work/app', posix), null);
  assert.equal(S.rootPathProblem('/data/me/.claudex', posix), null, 'a sibling that only shares the prefix is fine');
  assert.equal(S.rootPathProblem('relative/dir', posix), 'not-absolute');
  const win = { home: 'C:\\Users\\Me', aihRoot: 'C:\\Users\\Me\\.claude\\ai-house', platform: 'win32' };
  assert.equal(S.rootPathProblem('C:\\', win), 'filesystem-root');
  assert.equal(S.rootPathProblem('c:\\users\\ME', win), 'home', 'Windows paths compare case-insensitively');
  assert.equal(S.rootPathProblem('C:\\Users\\Me\\.CLAUDE\\agents', win), 'under-claude');
  assert.equal(S.rootPathProblem('C:\\Users\\Me\\Documents\\app', win), null);
  assert.equal(S.rootPathProblem('D:\\src\\app', win), null);
  assert.equal(S.rootPathProblem('\\\\srv\\share\\', win), 'filesystem-root');
  assert.equal(S.rootPathProblem('/data/me/work', { ...win }), 'not-absolute', 'a POSIX path is not absolute for the Windows API');
  assert.equal(S.rootPathProblem('/data/me/.claude/ai-house/factory-state', { home: [], aihRoot: '/data/me/.claude/ai-house', platform: 'linux' }), 'under-ai-house');
});

test('normalizeProductPath: relative only, backslashes folded, no .., no drive or absolute part', () => {
  assert.equal(S.normalizeProductPath(undefined), '.'); assert.equal(S.normalizeProductPath(''), '.'); assert.equal(S.normalizeProductPath('./'), '.');
  assert.equal(S.normalizeProductPath('apps\\android\\'), 'apps/android'); assert.equal(S.normalizeProductPath('./a//b/./c'), 'a/b/c');
  for (const bad of ['..', '../x', 'a/../../x', 'a\\..\\b', '/etc', 'C:\\x', 'c:/x', '\\\\srv\\share', 'a\u0000b']) assert.throws(() => S.normalizeProductPath(bad), { code: 'INVALID_PRODUCT_PATH' }, bad);
});

test('productInit refuses missing dir, a file, "/", HOME and ~/.claude; accepts a normal folder and stores its realpath', () => {
  const code = (fn) => { try { fn(); } catch (e) { return e.vars?.reason || e.code; } return 'accepted'; };
  assert.equal(code(() => S.productInit({ name: 'x', root: join(HOME, 'nope') })), 'not-found');
  writeFileSync(join(HOME, 'afile'), 'x'); assert.equal(code(() => S.productInit({ name: 'x', root: join(HOME, 'afile') })), 'not-a-directory');
  assert.equal(code(() => S.productInit({ name: 'x', root: IS_WIN ? 'C:\\' : '/' })), 'filesystem-root');
  assert.equal(code(() => S.productInit({ name: 'x', root: HOME })), 'home');
  mkdirSync(join(HOME, '.claude', 'agents'), { recursive: true });
  assert.equal(code(() => S.productInit({ name: 'x', root: join(HOME, '.claude', 'agents') })), 'under-claude');
  assert.equal(code(() => S.productInit({ name: '', root: proj() })), 'INVALID_FIELD');
  const r = init({ name: 'Real' });
  assert.equal(r.product.root, realpathSync.native(r.product.root)); assert.ok(r.product.root.length > 0);
});

test('productInit stores the realpath: a symlink to a folder and the folder itself are ONE product; a symlink to HOME is refused', { skip: IS_WIN }, () => {
  const real = proj('linked'); const link = join(HOME, 'work', 'linkto');
  symlinkSync(real, link);
  const a = S.productInit({ name: 'Linked', root: link });
  assert.equal(a.product.root, realpathSync.native(real));
  assert.throws(() => S.productInit({ name: 'Linked again', root: real }), { code: 'DUPLICATE_PATH' });
  const homeLink = join(HOME, 'work', 'homelink'); symlinkSync(HOME, homeLink);
  assert.throws(() => S.productInit({ name: 'x', root: homeLink }), (e) => e.vars.reason === 'home');
});

test('one product per (root, productPath); duplicate NAME only warns; an archived product frees its folder; productPath must exist inside root', () => {
  const root = proj('mono'); mkdirSync(join(root, 'apps', 'a'), { recursive: true }); mkdirSync(join(root, 'apps', 'b'), { recursive: true });
  const a = S.productInit({ name: 'Mono A', root, productPath: 'apps/a' });
  const b = S.productInit({ name: 'Mono B', root, productPath: 'apps\\b' });
  assert.equal(b.product.productPath, 'apps/b');
  assert.throws(() => S.productInit({ name: 'Other', root, productPath: 'apps/a' }), (e) => e.code === 'DUPLICATE_PATH' && e.vars.id === a.product.id);
  assert.throws(() => S.productInit({ name: 'x', root, productPath: 'apps/missing' }), (e) => e.vars.reason === 'product-path-not-found');
  assert.throws(() => S.productInit({ name: 'x', root, productPath: '../escape' }), { code: 'INVALID_PRODUCT_PATH' });
  const dup = S.productInit({ name: 'mono a', root: proj('mono2') });
  assert.deepEqual(dup.warnings.map((w) => w.code), ['DUPLICATE_NAME']); assert.notEqual(dup.product.id, a.product.id);
  S.archiveProduct(a.product.id);
  assert.ok(S.productInit({ name: 'Mono A2', root, productPath: 'apps/a' }).product.id, 'archived product frees the folder');
  assert.equal(S.listProducts().some((e) => e.id === a.product.id), false); assert.equal(S.listProducts({ includeArchived: true }).some((e) => e.id === a.product.id), true);
});

test('product.json follows schema 3; index lists it; ids are validated (no path traversal)', () => {
  const { product: p } = init({ name: 'Schema', targets: ['android', 'windows'], level: 'L3', ui: true });
  for (const k of ['schema', 'id', 'name', 'divisions', 'targets', 'level', 'phase', 'status', 'version', 'team', 'ui', 'commandsProposed', 'commandsLocked', 'commandsHash', 'buildDefHash', 'buildDefFiles', 'lockedBy']) assert.ok(k in p, k);
  assert.equal(p.schema, 3); assert.equal(p.commandsLocked, null); assert.deepEqual(p.targets, ['android', 'windows']);
  assert.deepEqual({ ...S.getProduct(p.id), chainHead: null }, { ...p, chainHead: null }); assert.equal(S.getProduct(p.id).chainHead.seq, 1);
  const e = S.readIndex().find((x) => x.id === p.id); assert.deepEqual(Object.keys(e).sort(), ['archived', 'createdAt', 'id', 'name', 'productPath', 'projectKey', 'root']);
  for (const bad of ['../x', 'prd-zz', 'prd-0123456', '', null, 'prd-0123456789']) assert.throws(() => S.getProduct(bad), { code: 'INVALID_ID' });
  assert.equal(S.getProduct('prd-00000000'), null);
  assert.throws(() => S.updateProduct(p.id, { commandsLocked: {} }), { code: 'INVALID_FIELD' }); assert.throws(() => S.updateProduct(p.id, { level: 'L9' }), { code: 'INVALID_FIELD' });
  assert.equal(S.updateProduct(p.id, { phase: 'build', ui: 'false', targets: 'android' }).product.ui, false);
  assert.ok(!readdirSync(S.productDir(p.id)).some((f) => f.endsWith('.tmp')), 'atomic writes leave no temp files');
});

test('a damaged index.json is never overwritten', () => {
  const f = join(S.storeRoot(), 'index.json'); const keep = readFileSync(f, 'utf8');
  writeFileSync(f, '{broken'); assert.throws(() => S.productInit({ name: 'x', root: proj() }), { code: 'INDEX_CORRUPT' });
  assert.equal(readFileSync(f, 'utf8'), '{broken'); writeFileSync(f, keep);
});

// ---------------------------------------------------------------- hash chain
test('chain: records link by prevHash, carry recId + nonce hash, and verify clean', () => {
  const { product: p } = init({ name: 'Chain' });
  const r1 = gate(p.id, 'build'); const r2 = gate(p.id, 'unit-tests', { testCount: 3 });
  assert.match(r1.recId, /^R-\d{8}-[0-9a-f]{8}$/); assert.match(r1.nonce, /^[0-9a-f]{32}$/);
  const recs = S.readRecords(p.id).records;
  assert.equal(recs.length, 3); // product.created + 2 gates
  assert.equal(recs[1].nonceHash, S.nonceHash(r1.nonce)); assert.equal(recs[2].prevHash, recs[1].hash); assert.equal(recs[0].prevHash, S.GENESIS);
  const v = S.verifyChain(p.id); assert.deepEqual([v.ok, v.status, v.total, v.validCount, v.brokenAt], [true, 'ok', 3, 3, null]);
  assert.throws(() => S.appendRecord(p.id, { type: 'gate' }, { recId: r1.recId }), { code: 'DUPLICATE_RECORD' });
  assert.equal(S.productStatus(p.id).gates.build.recId, r1.recId);
});

test('chain: editing a record is detected; only records from the break on are invalid; earlier ones stay valid', () => {
  const { product: p } = init({ name: 'Tamper' });
  for (let i = 0; i < 5; i++) gate(p.id, 'build', { note: 'n' + i });
  const f = join(S.productDir(p.id), 'gates.jsonl'); const ls = lines(p.id);
  ls[3] = ls[3].replace('"verdict":"PASS"', '"verdict":"FAIL"'); // the content changes, the stored hash does not
  writeFileSync(f, ls.join('\n') + '\n');
  const v = S.verifyChain(p.id);
  assert.equal(v.ok, false); assert.equal(v.status, 'broken'); assert.equal(v.brokenAt.index, 3); assert.equal(v.brokenAt.reason, 'hash-mismatch'); assert.equal(v.validCount, 3);
  const recs = S.readRecords(p.id).records; assert.deepEqual(recs.map((r) => r.valid), [true, true, true, false, false, false]);
  assert.equal(S.readRecords(p.id, { type: 'gate' }).integrity.brokenAt.recId, recs[3].recId);
});

test('chain: deleting or reordering a record breaks the link; a forged record with a wrong prevHash is not accepted', () => {
  const { product: p } = init({ name: 'Delete' });
  for (let i = 0; i < 4; i++) gate(p.id);
  const f = join(S.productDir(p.id), 'gates.jsonl'); const ls = lines(p.id);
  writeFileSync(f, [ls[0], ls[2], ls[3], ls[4]].join('\n') + '\n');
  assert.equal(S.verifyChain(p.id).brokenAt.reason, 'prev-hash-mismatch'); assert.equal(S.verifyChain(p.id).validCount, 1);
  writeFileSync(f, ls.join('\n') + '\n' + JSON.stringify({ recId: 'R-forged-0001', type: 'gate', verdict: 'PASS', prevHash: 'f'.repeat(64), hash: 'a'.repeat(64) }) + '\n');
  const forged = S.verifyChain(p.id); assert.equal(forged.ok, false); assert.equal(forged.brokenAt.index, 5); assert.equal(forged.validCount, 5);
});

test('chain recovery: the next append writes a chain.recovery record; new records are valid again; the broken range stays reported', () => {
  const { product: p } = init({ name: 'Recover' });
  for (let i = 0; i < 4; i++) gate(p.id, 'build', { note: 'x' + i });
  const f = join(S.productDir(p.id), 'gates.jsonl'); const ls = lines(p.id);
  ls[2] = ls[2].replace('"note":"x1"', '"note":"edited"'); writeFileSync(f, ls.join('\n') + '\n');
  assert.equal(S.verifyChain(p.id).status, 'broken');
  const r = gate(p.id, 'unit-tests'); assert.equal(r.recovered, true);
  const v = S.verifyChain(p.id);
  assert.equal(v.status, 'recovered'); assert.equal(v.ok, false); assert.equal(v.openBreak, null); assert.equal(v.brokenAt.index, 2);
  const recs = S.readRecords(p.id).records;
  assert.deepEqual(recs.map((r2) => r2.valid), [true, true, false, false, false, true, true]);
  assert.equal(recs[5].type, 'chain.recovery'); assert.equal(recs[5].prevHash, recs[1].hash); assert.equal(recs[6].recId, r.recId);
  gate(p.id); assert.equal(S.verifyChain(p.id).status, 'recovered'); assert.equal(S.readRecords(p.id).records.at(-1).valid, true);
  assert.equal(S.productStatus(p.id).gates['unit-tests'].recId, r.recId, 'status reads only valid records');
});

test('chain recovery: a crash that left a half-written last line is isolated and later appends are valid', () => {
  const { product: p } = init({ name: 'Partial' }); gate(p.id);
  appendFileSync(join(S.productDir(p.id), 'gates.jsonl'), '{"recId":"R-half","ty');
  assert.equal(S.verifyChain(p.id).status, 'broken');
  gate(p.id, 'docs');
  const v = S.verifyChain(p.id); assert.equal(v.status, 'recovered'); assert.equal(v.validCount, v.total - 1);
  assert.equal(S.readRecords(p.id).records.at(-1).gate, 'docs');
});

// ---------------------------------------------------------------- locking
test('lock: a fresh lock held by a live process makes acquire time out; a stale lock (older than 30 s) is taken over', () => {
  const { product: p } = init({ name: 'Locks' }); const lock = join(S.productDir(p.id), '.lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'other' }));
  assert.throws(() => S.withProductLock(p.id, () => 1, { timeoutMs: 150 }), { code: 'LOCK_TIMEOUT' });
  assert.ok(existsSync(lock), 'a lock we do not own is left alone');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, ts: Date.now() - 31000, token: 'old' }));
  assert.equal(S.withProductLock(p.id, () => 'ok', { timeoutMs: 2000 }), 'ok'); assert.ok(!existsSync(lock), 'released after use');
  writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, ts: Date.now() - 5000, token: 'dead' })); // dead writer: taken over before 30 s
  assert.equal(S.withProductLock(p.id, () => 'ok2', { timeoutMs: 2000 }), 'ok2');
});

test('lock: 50 concurrent appends from child processes (plus the parent) all land, in one valid chain', async () => {
  const { product: p } = init({ name: 'Concurrent' });
  const worker = join(HOME, 'worker.mjs');
  writeFileSync(worker, `import { appendRecord } from ${JSON.stringify(STORE_URL)};\nconst r = appendRecord(process.argv[2], { type: 'gate', gate: 'build', verdict: 'PASS', n: Number(process.argv[3]) });\nconsole.log(r.recId);\n`);
  const env = { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH };
  const one = (i) => new Promise((res) => { const c = spawn(process.execPath, [worker, p.id, String(i)], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', er = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (er += d)); c.on('close', (code) => res({ code, out: out.trim(), er })); });
  const results = await Promise.all(Array.from({ length: 50 }, (_, i) => one(i)));
  assert.deepEqual(results.filter((r) => r.code !== 0).map((r) => r.er.slice(0, 200)), []);
  assert.equal(new Set(results.map((r) => r.out)).size, 50);
  const v = S.verifyChain(p.id); assert.equal(v.status, 'ok', JSON.stringify(v.brokenAt)); assert.equal(v.total, 51);
  assert.deepEqual(S.readRecords(p.id, { type: 'gate' }).records.map((r) => r.n).sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i));
  assert.ok(!existsSync(join(S.productDir(p.id), '.lock')));
});

// ---------------------------------------------------------------- export
test('export writes the summary into <project>/.ai-house and is NEVER read back', () => {
  const root = proj('exp'); const { product: p } = S.productInit({ name: 'Exp', root });
  gate(p.id, 'build');
  const r = S.exportSummary(p.id); const dir = join(realpathSync.native(root), '.ai-house'); assert.equal(r.dir, dir);
  assert.deepEqual(readdirSync(dir).sort(), ['README.md', 'gates-summary.json', 'product.json', 'readiness.json']);
  assert.equal(JSON.parse(readFileSync(join(dir, 'gates-summary.json'), 'utf8')).gates.build.verdict, 'PASS');
  assert.equal(JSON.parse(readFileSync(join(dir, 'product.json'), 'utf8')).id, p.id);
  // tamper with every exported file: the store state and its answers do not change
  const before = JSON.stringify([S.getProduct(p.id), S.productStatus(p.id).integrity, S.listProducts()]);
  for (const f of readdirSync(dir)) writeFileSync(join(dir, f), f.endsWith('.json') ? '{"id":"prd-ffffffff","name":"HACKED","status":"archived","commandsLocked":{"build":["rm"]}}' : 'hacked');
  assert.equal(JSON.stringify([S.getProduct(p.id), S.productStatus(p.id).integrity, S.listProducts()]), before);
  assert.doesNotThrow(() => S.exportSummary(p.id)); assert.equal(JSON.parse(readFileSync(join(dir, 'product.json'), 'utf8')).name, 'Exp', 're-export overwrites');
  const src = readFileSync(join(REPO, 'ai-house', 'lib', 'factory-store.mjs'), 'utf8');
  const exp = /export function exportSummary[\s\S]*?\n}\n/.exec(src)[0];
  assert.ok(!/readFileSync|readJson|readFile\b/.test(exp), 'exportSummary only writes');
  assert.equal(src.split(/\n/).filter((l) => /EXPORT_DIR_NAME/.test(l) && /read/i.test(l)).length, 0);
});

test('export refuses a .ai-house that is a symlink, and a root that disappeared', { skip: IS_WIN }, () => {
  const root = proj('exp2'); const { product: p } = S.productInit({ name: 'Exp2', root }); const elsewhere = proj('elsewhere');
  symlinkSync(elsewhere, join(root, '.ai-house'));
  assert.throws(() => S.exportSummary(p.id), { code: 'EXPORT_PATH_REJECTED' }); assert.deepEqual(readdirSync(elsewhere), []);
  rmSync(root, { recursive: true, force: true }); assert.throws(() => S.exportSummary(p.id), { code: 'EXPORT_ROOT_MISSING' });
});

// ---------------------------------------------------------------- gate catalog (data)
test('gates.json: groups, level matrix (L0/L1 N/A with a reason, AC-17), exec / independent flags and the evidence writer matrix', () => {
  const c = S.loadGates();
  const all = [...c.groups.CODE, ...c.groups.DELIVERY]; assert.deepEqual(Object.keys(c.gates).sort(), [...all].sort());
  for (const g of all) { assert.equal(c.gates[g].group, c.groups.CODE.includes(g) ? 'CODE' : 'DELIVERY'); for (const l of c.levels) assert.ok(['mandatory', 'optional', 'na'].includes(c.gates[g].levels[l]), g + l); }
  for (const g of all) for (const l of ['L0', 'L1']) assert.deepEqual(S.gateApplicability(g, l, { ui: true, authDataPii: true }), { state: 'na', reason: 'level-too-small' });
  assert.deepEqual(S.gateApplicability('build', 'L2').state, 'mandatory');
  assert.deepEqual(S.gateApplicability('security', 'L2', {}), { state: 'na', reason: 'no-auth-data-pii' }); assert.equal(S.gateApplicability('security', 'L2', { authDataPii: true }).state, 'mandatory'); assert.equal(S.gateApplicability('security', 'L3', {}).state, 'mandatory');
  assert.equal(S.gateApplicability('visual-qa', 'L2', { ui: true }).state, 'mandatory'); assert.equal(S.gateApplicability('visual-qa', 'L3', {}).reason, 'not-ui');
  assert.equal(S.gateApplicability('design-review', 'L2', { ui: true }).state, 'optional'); assert.equal(S.gateApplicability('design-review', 'L3', { ui: true }).state, 'mandatory');
  for (const g of ['sbom', 'licences', 'rollback', 'handover']) { assert.equal(S.gateApplicability(g, 'L2').state, 'na'); assert.equal(S.gateApplicability(g, 'L3').state, 'mandatory'); assert.equal(c.gates[g].toolAvailableFrom, 'P2'); }
  assert.equal(c.gates.signing.ownerOnly, true);
  assert.deepEqual(all.filter((g) => c.gates[g].requiresExec).sort(), ['build', 'checksums', 'package', 'unit-tests']);
  assert.deepEqual(all.filter((g) => c.gates[g].independent).sort(), ['code-review', 'design-review', 'security']);
  assert.throws(() => S.gateApplicability('nope', 'L2'), { code: 'UNKNOWN_GATE' });
  // writer matrix (3.7): exactly one writer path per evidenceType
  const W = { 'local-build': 'exec-runner', 'local-run': 'exec-runner', 'cross-build': 'exec-runner', ci: 'gate-import-ci', 'agent-review': 'gate-set', 'manual-owner': 'dashboard-post', simulation: 'cli', adhoc: 'exec-runner' };
  for (const [type, w] of Object.entries(W)) { assert.ok(S.isWriterAllowed(type, w), type); for (const other of c.writers.filter((x) => x !== w)) assert.equal(S.isWriterAllowed(type, other), false, type + ' by ' + other); }
  assert.equal(S.isWriterAllowed('simulation', 'cli', 'visual-qa'), false, 'simulation satisfies nothing'); assert.equal(S.isWriterAllowed('adhoc', 'exec-runner', 'build'), false);
  assert.equal(S.isWriterAllowed('manual-owner', 'dashboard-post', 'visual-qa'), true); assert.equal(S.isWriterAllowed('agent-review', 'gate-set', 'visual-qa'), false); assert.equal(S.isWriterAllowed('cross-build', 'exec-runner', 'unit-tests'), false);
  assert.equal(S.isWriterAllowed('made-up', 'cli'), false);
});

// ---------------------------------------------------------------- i18n namespaces
test('i18n namespaces: messages/factory.{en,sk}.json have the same keys and placeholders; lookup falls back factory.sk -> sk -> factory.en -> en -> key', () => {
  const rd = (f) => JSON.parse(readFileSync(join(REPO, 'ai-house', 'lib', 'messages', f), 'utf8'));
  const en = rd('factory.en.json'), sk = rd('factory.sk.json');
  assert.deepEqual(Object.keys(en).sort(), Object.keys(sk).sort());
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
  for (const k of Object.keys(en)) { assert.ok(k.startsWith('factory.'), k); assert.equal(ph(sk[k]), ph(en[k]), k); assert.ok(sk[k].length > 0); }
  assert.equal(t('factory.archive.ok', { id: 'prd-1' }, 'en'), 'Product prd-1 archived.'); assert.equal(t('factory.archive.ok', { id: 'prd-1' }, 'sk'), 'Produkt prd-1 je archivovaný.');
  assert.equal(t('factory.no.such.key', {}, 'sk'), 'factory.no.such.key'); assert.equal(t('nonamespace.key', {}, 'sk'), 'nonamespace.key');
  assert.match(t('cli.h.mode', { mode: 'ECO' }, 'sk'), /ECO/, 'base files still work');
  for (const ns of ['models', 'preview']) assert.equal(t(ns + '.missing', {}, 'sk'), ns + '.missing', 'a namespace without files is harmless');
  const sources = ['factory-cli.mjs', 'factory-store.mjs'].map((f) => readFileSync(join(REPO, 'ai-house', 'lib', f), 'utf8')).join('\n');
  for (const m of sources.matchAll(/\b(?:T|t)\(\s*'(factory\.[\w.]+[\w])'/g)) assert.ok(m[1] in en, 'missing text ' + m[1]);
  for (const c of sources.matchAll(/err\('([A-Z_]+)'/g)) assert.ok(('factory.err.' + c[1]) in en, 'missing error text ' + c[1]);
});

// ---------------------------------------------------------------- CLI
test('house.mjs product: init / status / list / set / export / archive, final RECORD line, exit codes, P1c words answer with their usage', () => {
  const H = tempHome('aih-fs-cli-'); const env = { AI_HOUSE_ROOT: join(H, '.claude', 'ai-house') }; const R = (args) => run(HOUSE, args, { home: H, env });
  const dir = join(H, 'proj'); mkdirSync(dir);
  const a = R(['product', 'init', dir, '--name', 'CLI App', '--targets', 'android,windows', '--ui']);
  assert.equal(a.code, 0, a.err); const id = /^PRODUCT (prd-[0-9a-f]{8})$/m.exec(a.out)[1];
  assert.match(a.out.trim().split('\n').at(-1), /^RECORD R-\d{8}-[0-9a-f]{8} [0-9a-f]{32}$/);
  const s = R(['product', 'status', id]); assert.equal(s.code, 0, s.err); assert.match(s.out, /Evidence chain: intact/); assert.ok(!/RECORD/.test(s.out), 'read-only commands print no RECORD');
  assert.equal(JSON.parse(R(['product', 'status', id, '--json']).out).product.ui, true);
  assert.match(R(['product', 'list']).out, new RegExp(id));
  const set = R(['product', 'set', id, 'phase=build', 'level=L2']); assert.equal(set.code, 0, set.err); assert.match(set.out.trim().split('\n').at(-1), /^RECORD /);
  assert.equal(R(['product', 'set', id, 'level=L9']).code, 1); assert.equal(R(['product', 'set', id, 'garbage']).code, 2);
  assert.equal(R(['product', 'init', H, '--name', 'x']).code, 1); assert.match(R(['product', 'init', H, '--name', 'x']).err, /home folder/);
  assert.equal(R(['product', 'init', dir, '--name', 'again']).code, 1);
  assert.equal(R(['product', 'init', dir]).code, 2, 'missing --name is a usage error'); assert.equal(R(['product', 'nope']).code, 2); assert.equal(R(['product', 'init', dir, '--bogus', 'x']).code, 2);
  assert.equal(R(['product', 'status', 'prd-00000000']).code, 1); assert.equal(R(['product', 'status', '../x']).code, 1);
  const ex = R(['product', 'export', id]); assert.equal(ex.code, 0, ex.err); assert.ok(existsSync(join(dir, '.ai-house', 'README.md'))); assert.match(ex.out.trim().split('\n').at(-1), /^RECORD /);
  // tamper -> status exits 3
  const gf = join(H, '.claude', 'ai-house', 'factory-state', id, 'gates.jsonl'); const ls = readFileSync(gf, 'utf8').split('\n').filter(Boolean); ls[1] = ls[1].replace('"phase"', '"fase"'); writeFileSync(gf, ls.join('\n') + '\n');
  const bad = R(['product', 'status', id]); assert.equal(bad.code, 3); assert.match(bad.out, /BROKEN/);
  assert.equal(R(['product', 'archive', id]).code, 0); assert.equal(R(['product', 'archive', id]).code, 1);
  for (const w of ['env', 'exec', 'gate', 'readiness']) { const x = R([w, 'anything']); assert.equal(x.code, 2, w); assert.ok(!/not available yet/.test(x.err) && /Evidence commands/.test(x.err), w + ' is implemented (slice P1c), no longer a stub: ' + x.err); }
  const pv = R(['preview', 'anything']); assert.equal(pv.code, 2); assert.ok(!/slice P1b/.test(pv.err) && /Preview commands/.test(pv.err), 'preview is implemented (slice P1b), no longer a stub');
  // Slovak output when config.language = sk
  writeFileSync(join(H, '.claude', 'ai-house', 'config.json'), JSON.stringify({ language: 'sk' }));
  assert.match(R(['product', 'status', 'prd-00000000']).err, /Produkt neexistuje/); assert.match(R(['env']).err, /Príkazy pre dôkazy/); assert.equal(R(['team']).code, 2); // `team` is implemented (task A2): bare `team` is a usage error
  rmSync(H, { recursive: true, force: true });
});

test('uninstall treats factory-state and factory.local.json as user data like the other data entries', () => {
  const src = readFileSync(join(REPO, 'scripts', 'uninstall.mjs'), 'utf8');
  const m = /const DATA = \[([^\]]*)\]/.exec(src)[1];
  for (const k of ['events', 'manual.json', 'backups', 'factory-state', 'factory.local.json']) assert.ok(m.includes(`'${k}'`), k);
});

// ---------------------------------------------------------------- review fix cycle regressions
test('lock: 10 concurrent writers on a pre-seeded STALE lock never fork the chain', async () => {
  const { product: p } = init({ name: 'StaleRace' });
  const lock = join(S.productDir(p.id), '.lock');
  const worker = join(HOME, 'worker-stale.mjs');
  writeFileSync(worker, `import { appendRecord } from ${JSON.stringify(STORE_URL)};\nfor (let i = 0; i < 5; i++) appendRecord(process.argv[2], { type: 'gate', gate: 'build', verdict: 'PASS', n: Number(process.argv[3]) * 10 + i });\n`);
  const env = { ...baseEnv(HOME), AI_HOUSE_ROOT: AIH };
  for (let round = 0; round < 3; round++) {
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 999, ts: Date.now() - 60000, token: 'stale' + round }));
    const one = (i) => new Promise((res) => { const c = spawn(process.execPath, [worker, p.id, String(i)], { env, stdio: ['ignore', 'ignore', 'pipe'] }); let er = ''; c.stderr.on('data', (d) => (er += d)); c.on('close', (code) => res({ code, er })); });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => one(i)));
    assert.deepEqual(results.filter((r) => r.code !== 0).map((r) => r.er.slice(0, 200)), []);
  }
  const v = S.verifyChain(p.id); assert.equal(v.status, 'ok', JSON.stringify(v.brokenAt)); assert.equal(v.total, 1 + 150);
  assert.ok(!existsSync(lock) && !existsSync(lock + '.steal'));
});

test('exportSummary re-applies the root rules: a root swapped for a symlink into ~/.claude is refused', { skip: IS_WIN }, () => {
  const root = proj('swap'); const { product: p } = S.productInit({ name: 'Swap', root });
  const target = join(HOME, '.claude', 'swap-target'); mkdirSync(target, { recursive: true });
  rmSync(root, { recursive: true, force: true }); symlinkSync(target, root);
  assert.throws(() => S.exportSummary(p.id), { code: 'EXPORT_PATH_REJECTED' });
  assert.ok(!existsSync(join(target, '.ai-house')));
});

// ---------------------------------------------------------------- fix cycle regressions
test('productInit: productPath may not point at HOME, ~/.claude or inside the AI House store (root is a parent of HOME)', () => {
  const base = join(HOME, '..'); // parent of HOME is a legal root; the product folder inside it is not
  const homeName = HOME.split(/[\\/]/).pop();
  mkdirSync(join(AIH, 'factory-state', 'x'), { recursive: true });
  for (const pp of [homeName, homeName + '/.claude', homeName + '/.claude/ai-house', homeName + '/.claude/ai-house/factory-state/x']) {
    assert.throws(() => S.productInit({ name: 'bad', root: base, productPath: pp }), { code: 'PATH_REJECTED' }, pp);
  }
});
test('exportSummary: re-checks the real product folder, not only the root', () => {
  const { product } = init({ name: 'Exp' });
  const f = join(S.productDir(product.id), 'product.json'); const p = JSON.parse(readFileSync(f, 'utf8'));
  p.root = join(HOME, '..'); p.productPath = HOME.split(/[\\/]/).pop() + '/.claude';
  writeFileSync(f, JSON.stringify(p));
  assert.throws(() => S.exportSummary(product.id), { code: 'EXPORT_PATH_REJECTED' });
});
test('releaseLock: does not remove a lock whose token is unreadable or foreign', () => {
  const { product: p } = init({ name: 'Rel' }); const lock = join(S.productDir(p.id), '.lock');
  writeFileSync(lock, ''); S.releaseLock(lock, 'mine'); assert.ok(existsSync(lock), 'empty (being written) lock stays');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'other' })); S.releaseLock(lock, 'mine'); assert.ok(existsSync(lock));
  writeFileSync(lock, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'mine' })); S.releaseLock(lock, 'mine'); assert.ok(!existsSync(lock));
});
test('i18n: a message file that is valid JSON but not an object does not break t()', () => {
  const f = join(REPO, 'ai-house', 'lib', 'messages', 'nulltest.en.json'); writeFileSync(f, 'null');
  try { assert.equal(t('nulltest.some.key', {}, 'en'), 'nulltest.some.key'); } finally { rmSync(f, { force: true }); }
});

// ---------------------------------------------------------------- security fix cycle #1 (M4, L3, L7)
test('M4: seq on every record, head in product.json; removing the tail is reported as truncated and recorded on the next write', () => {
  const { product: p } = init(); gate(p.id, 'build'); gate(p.id, 'unit-tests'); gate(p.id, 'lint');
  const all = lines(p.id); assert.deepEqual(all.map((l) => JSON.parse(l).seq), [1, 2, 3, 4]);
  assert.deepEqual(S.getProduct(p.id).chainHead, { headHash: JSON.parse(all[3]).hash, seq: 4 });
  assert.equal(S.verifyChain(p.id).status, 'ok');
  writeFileSync(join(S.productDir(p.id), 'gates.jsonl'), all.slice(0, 3).join('\n') + '\n'); // drop the last record: every remaining hash is still valid
  const v = S.verifyChain(p.id); assert.equal(v.status, 'truncated'); assert.equal(v.ok, false); assert.deepEqual(v.truncated, { expectedSeq: 4, foundSeq: 3 });
  assert.equal(S.productStatus(p.id).integrity.status, 'truncated');
  gate(p.id, 'lint'); const v2 = S.verifyChain(p.id); assert.equal(v2.status, 'recovered'); assert.ok(lines(p.id).map((l) => JSON.parse(l).type).includes('chain.truncated'));
  // a replaced last record (same seq, other content) is detected too
  const { product: q } = init(); gate(q.id, 'build'); const ql = lines(q.id); const last = JSON.parse(ql[1]); last.verdict = 'FAIL';
  writeFileSync(join(S.productDir(q.id), 'gates.jsonl'), ql[0] + '\n' + JSON.stringify(last) + '\n'); assert.notEqual(S.verifyChain(q.id).status, 'ok');
});
test('M4: old records without seq stay readable (seq = position); a record with a wrong seq breaks the chain', () => {
  const { product: p } = init();
  const f = join(S.productDir(p.id), 'gates.jsonl'); const rec = JSON.parse(lines(p.id)[0]); delete rec.seq; rec.hash = S.hashRecord(rec, rec.prevHash);
  writeFileSync(f, JSON.stringify(rec) + '\n'); const pj = S.getProduct(p.id); delete pj.chainHead; writeFileSync(join(S.productDir(p.id), 'product.json'), JSON.stringify(pj));
  assert.equal(S.verifyChain(p.id).status, 'ok'); gate(p.id, 'build'); assert.equal(S.verifyChain(p.id).status, 'ok'); assert.equal(JSON.parse(lines(p.id)[1]).seq, 2);
  const bad = JSON.parse(lines(p.id)[1]); bad.seq = 7; bad.hash = S.hashRecord(bad, bad.prevHash); writeFileSync(f, lines(p.id)[0] + '\n' + JSON.stringify(bad) + '\n');
  assert.equal(S.verifyChain(p.id).status, 'broken');
});
test('N3: a missing chainHead while records carry seq is not ok (head-missing); the next write records it and recovers', () => {
  const { product: p } = init(); gate(p.id, 'build'); assert.equal(S.verifyChain(p.id).status, 'ok');
  const pj = S.getProduct(p.id); delete pj.chainHead; writeFileSync(join(S.productDir(p.id), 'product.json'), JSON.stringify(pj));
  const v = S.verifyChain(p.id); assert.equal(v.ok, false); assert.equal(v.status, 'truncated'); assert.equal(v.truncated.reason, 'head-missing');
  gate(p.id, 'lint'); assert.equal(S.verifyChain(p.id).status, 'recovered'); assert.ok(S.getProduct(p.id).chainHead);
  const { product: q } = init(); gate(q.id, 'build');
  assert.equal(S.analyzeChain(lines(q.id)).ok, true, 'a caller that passes no head is not affected');
});
test('L3: HOME ancestors and the realpath of a symlinked ~/.claude are refused', { skip: IS_WIN }, () => {
  const posix = { home: '/data/me', platform: 'linux' };
  assert.equal(S.rootPathProblem('/data', posix), 'home'); assert.equal(S.rootPathProblem('/data/me', posix), 'home'); assert.equal(S.rootPathProblem('/data/other', posix), null);
  assert.equal(S.rootPathProblem('/elsewhere/dot/skills', { ...posix, claudeDirs: ['/elsewhere/dot'] }), 'under-claude');
  const h2 = join(HOME, 'home2'); const dots = join(HOME, 'dotfiles-claude'); mkdirSync(join(dots, 'sub'), { recursive: true }); mkdirSync(h2, { recursive: true });
  symlinkSync(dots, join(h2, '.claude'));
  const old = process.env.HOME; process.env.HOME = h2;
  try {
    assert.throws(() => S.productInit({ name: 'sym', root: join(dots, 'sub') }), (e) => e.vars?.reason === 'under-claude');
    assert.throws(() => S.productInit({ name: 'anc', root: HOME }), (e) => e.vars?.reason === 'home' || e.vars?.reason === 'under-ai-house', 'an ancestor of HOME');
  } finally { process.env.HOME = old; }
});
test('L7: export does not write the absolute root', () => {
  const root = proj('l7root'); const { product: p } = S.productInit({ name: 'Exp2', root }); S.exportSummary(p.id);
  const j = JSON.parse(readFileSync(join(root, '.ai-house', 'product.json'), 'utf8')); assert.equal('root' in j, false); assert.ok(!JSON.stringify(j).includes(HOME));
  assert.ok(!readdirSync(join(root, '.ai-house')).includes('.gitignore'));
});

// ---------------------------------------------------------------- designOnly flag (display class: registered only for design previews)
test('designOnly: validated setter, init option, audit record, legacy product.json = false, does NOT void a plan lock, not part of the plan hash', () => {
  const p = init({ designOnly: true }).product; assert.equal(p.designOnly, true); assert.equal(init().product.designOnly, false);
  assert.throws(() => init({ designOnly: 'maybe' }), { code: 'INVALID_FIELD' });
  for (const [v, want] of [[false, false], ['true', true], ['0', false], ['yes', true]]) assert.equal(S.updateProduct(p.id, { designOnly: v }).product.designOnly, want, String(v));
  assert.throws(() => S.updateProduct(p.id, { designOnly: 'maybe' }), { code: 'INVALID_FIELD', vars: { field: 'designOnly' } });
  assert.ok(S.SETTABLE_FIELDS.includes('designOnly'));
  const r = S.updateProduct(p.id, { designOnly: true }); assert.ok(r.record.recId); const last = JSON.parse(lines(p.id).at(-1)); assert.equal(last.type, 'product.updated'); assert.deepEqual(last.fields, ['designOnly']);
  assert.equal(S.verifyChain(p.id).ok, true);
  assert.equal(S.hashPlan({ ...p, designOnly: true }), S.hashPlan({ ...p, designOnly: false }), 'the plan hash ignores the flag');
  // a lock made for the current plan survives toggling the flag
  const f = join(S.productDir(p.id), 'product.json'); const j = JSON.parse(readFileSync(f, 'utf8')); j.planLocked = { planHash: S.hashPlan(j), level: j.level, ui: j.ui, authDataPii: j.authDataPii, approvalId: 'A-1' }; writeFileSync(f, JSON.stringify(j));
  const off = S.updateProduct(p.id, { designOnly: false }); assert.equal(off.lockCleared, false); assert.ok(S.getProduct(p.id).planLocked, 'the lock is still there');
  // a legacy product.json without the field reads as "not design only"
  delete j.designOnly; writeFileSync(f, JSON.stringify(j)); assert.equal(!!S.getProduct(p.id).designOnly, false);
});
test('house.mjs product init --design-only / set designOnly=... / status shows the flag; a bad value is refused', () => {
  const H = tempHome('aih-fs-do-'); const env = { AI_HOUSE_ROOT: join(H, '.claude', 'ai-house') }; const R = (args) => run(HOUSE, args, { home: H, env });
  const dir = join(H, 'proj'); mkdirSync(dir);
  const a = R(['product', 'init', dir, '--name', 'Mockups', '--design-only']); assert.equal(a.code, 0, a.err); const id = /^PRODUCT (prd-[0-9a-f]{8})$/m.exec(a.out)[1];
  assert.equal(JSON.parse(R(['product', 'status', id, '--json']).out).product.designOnly, true); assert.match(R(['product', 'status', id]).out, /Design only/);
  const off = R(['product', 'set', id, 'designOnly=false']); assert.equal(off.code, 0, off.err); assert.match(off.out.trim().split('\n').at(-1), /^RECORD /);
  assert.equal(JSON.parse(R(['product', 'status', id, '--json']).out).product.designOnly, false); assert.ok(!/Design only/.test(R(['product', 'status', id]).out));
  assert.equal(R(['product', 'set', id, 'designOnly=maybe']).code, 1);
  assert.equal(R(['product', 'set', id, 'designOnly=true']).code, 0); assert.equal(JSON.parse(R(['product', 'status', id, '--json']).out).product.designOnly, true);
  assert.equal(R(['product', 'status', id]).code, 0, 'the chain stays intact');
});
