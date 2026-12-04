// Approvals v3 (Extension 4, slice P1a): new kinds, fable alias, subject binding, channel rules, command locking bound to a plan approval,
// back-compat of old records, advisor model ids, and `house.mjs approval record` (chat channel).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run } from './helpers.mjs';

const HOME = tempHome('aih-ap-');
const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
mkdirSync(AIH, { recursive: true });
// a pre-v3 manual.json: an old approval without subject / decidedVia, and one decided the old way
writeFileSync(join(AIH, 'manual.json'), JSON.stringify({ approvals: [
  { id: 'A-20261101-aaaaaa', kind: 'fable', title: 'Old advisor request', reason: 'stuck', created: '2026-11-01T10:00:00.000Z', status: 'PENDING', decidedAt: null, decisionNote: null },
  { id: 'A-20261101-bbbbbb', kind: 'production', title: 'Old deploy', reason: 'ship', created: '2026-11-01T10:00:00.000Z', status: 'APPROVED', decidedAt: '2026-11-01T11:00:00.000Z', decisionNote: 'ok', decidedBy: 'owner' },
] }));
const M = await import('../ai-house/lib/manage.mjs');
const S = await import('../ai-house/lib/factory-store.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));

let n = 0;
const newProduct = () => { const d = join(HOME, 'work', 'a' + ++n); mkdirSync(d, { recursive: true }); return S.productInit({ name: 'P' + n, root: d, targets: 'android' }).product; };
// android: its profile (divisions.json) decides what is a standard command
const req = (kind, subject, extra = {}) => M.approvalRequest({ kind, title: 't ' + kind, reason: 'because', subject, ...extra });
const msgOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };
// the argv equal the android profile of ai-house/factory/divisions.json (POSIX variant); "standard" is computed by the store from that
const CMDS = { build: { argv: ['./gradlew', ':app:assembleDebug'], standard: true, line: 'Standard Android build' }, 'unit-tests': { argv: ['./gradlew', ':app:testDebugUnitTest', '--rerun'], standard: true } };
const planFor = (p, cmds = CMDS) => { S.setCommandsProposed(p.id, cmds); return req('plan', { productId: p.id, commandsHash: S.hashCommands(cmds), planHash: S.hashPlan(S.getProduct(p.id)) }); };

test('kinds: the new ones exist, fable stays and is an alias of advisor', () => {
  for (const k of ['plan', 'design', 'signing', 'release', 'acceptance', 'advisor', 'fable', 'production', 'permissions', 'other']) assert.ok(M.APPROVAL_KINDS.includes(k), k);
  assert.equal(M.canonicalApprovalKind('fable'), 'advisor'); assert.equal(M.canonicalApprovalKind('advisor'), 'advisor'); assert.equal(M.canonicalApprovalKind('plan'), 'plan');
  assert.equal(req('advisor').kind, 'advisor'); assert.equal(req('fable').kind, 'fable', 'a fable request keeps working and keeps its kind');
  assert.throws(() => req('bogus'), { code: 'INVALID' });
  assert.deepEqual(M.approvalChannels('fable'), M.approvalChannels('advisor'));
});

test('subject binding: product kinds need a productId; the shape is validated; subject is stored on the request', () => {
  const p = newProduct();
  for (const k of ['plan', 'design', 'acceptance', 'signing', 'release']) { assert.match(msgOf(() => req(k)), /product|produkt/i, k); assert.ok(msgOf(() => req(k, { rev: 'a'.repeat(40) })), k + ' without productId'); }
  const subject = { productId: p.id, rev: 'ab12cd34ef56ab12cd34', previewId: '001-login', gate: 'visual-qa', commandsHash: 'f'.repeat(64) };
  const a = req('acceptance', subject); assert.deepEqual(a.subject, subject); assert.deepEqual(M.getApproval(a.id).subject, subject);
  assert.deepEqual(req('advisor', { productId: p.id }).subject, { productId: p.id }); assert.equal(req('mcp').subject, undefined, 'subject stays optional for other kinds');
  for (const bad of [{ productId: 'nope' }, { productId: p.id, rev: 'XYZ' }, { productId: p.id, commandsHash: 'abc' }, { productId: p.id, extra: 'x' }, { productId: p.id, previewId: '../x' }, 'string', ['a']]) assert.ok(msgOf(() => req('design', bad)), JSON.stringify(bad));
  assert.equal(M.normalizeSubject(undefined), undefined); assert.equal(M.normalizeSubject({}), undefined);
});

test('channel rules: plan/design accept gui or chat; every other kind too (chat needs the literal quote)', () => {
  const p = newProduct();
  for (const k of ['plan', 'design']) {
    const viaChat = req(k, { productId: p.id }); const d = M.approvalDecide(viaChat.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'yes, go on' });
    assert.deepEqual([d.status, d.decidedVia, d.decidedBy, d.decisionQuote], ['APPROVED', 'chat', 'main-session', 'yes, go on'], k);
    const viaGui = req(k, { productId: p.id }); assert.equal(M.approvalDecide(viaGui.id, 'REJECTED', 'no', 'owner', { via: 'gui' }).decidedVia, 'gui');
  }
  for (const k of ['acceptance', 'release', 'signing', 'production', 'permissions']) {
    const a = req(k, k === 'production' || k === 'permissions' ? undefined : { productId: p.id });
    assert.match(msgOf(() => M.approvalDecide(a.id, 'APPROVED', 'x', 'main-session', { via: 'chat' })), /words|quote/i, k + ' chat without quote is refused');
    assert.equal(M.getApproval(a.id).status, 'PENDING', k + ' stays pending after a refused chat decision');
    const d = M.approvalDecide(a.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'schvaľujem ' + k });
    assert.deepEqual([d.status, d.decidedVia, d.decisionQuote], ['APPROVED', 'chat', 'schvaľujem ' + k], k);
    const g = req(k, k === 'production' || k === 'permissions' ? undefined : { productId: p.id }); assert.equal(M.approvalDecide(g.id, 'APPROVED', 'ok', 'owner', { via: 'gui' }).status, 'APPROVED', k);
  }
  const a = req('plan', { productId: p.id });
  assert.match(msgOf(() => M.approvalDecide(a.id, 'APPROVED', 'x', 'main-session', { via: 'chat' })), /words|quote/i, 'a chat decision needs the quote');
  assert.match(msgOf(() => M.approvalDecide(a.id, 'APPROVED', 'x', 'main-session', { via: 'chat', quote: '   ' })), /words|quote/i);
  assert.match(msgOf(() => M.approvalDecide(a.id, 'APPROVED', 'x', 'owner', { via: 'telepathy' })), /gui or chat/);
  assert.equal(M.getApproval(a.id).status, 'PENDING');
  assert.match(msgOf(() => M.approvalDecide(a.id, 'MAYBE', 'x', 'owner', { via: 'gui' })), /APPROVED/);
  M.approvalDecide(a.id, 'APPROVED', 'ok', 'owner', { via: 'gui' }); assert.match(msgOf(() => M.approvalDecide(a.id, 'REJECTED', 'again', 'owner', { via: 'gui' })), /already decided/);
  const adv = req('advisor'); assert.equal(M.approvalDecide(adv.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'go' }).decidedVia, 'chat', 'other kinds accept both channels');
});

test('back-compat: old records are untouched, an explicit via is mandatory, audit carries the channel', () => {
  const m = M.manual();
  assert.equal(m.approvals[0].kind, 'fable'); assert.equal(m.approvals[0].subject, undefined); assert.equal(m.approvals[1].status, 'APPROVED'); assert.equal(m.approvals[1].decidedVia, undefined);
  assert.throws(() => M.approvalDecide('A-20261101-aaaaaa', 'APPROVED', 'old style call'), { code: 'INVALID' }, 'M1: a missing via is refused');
  assert.throws(() => M.approvalDecide('A-20261101-aaaaaa', 'APPROVED', 'x', 'owner', {}), { code: 'INVALID' });
  assert.equal(M.getApproval('A-20261101-aaaaaa').status, 'PENDING');
  const d = M.approvalDecide('A-20261101-aaaaaa', 'APPROVED', 'old style call', 'owner', { via: 'gui' });
  assert.deepEqual([d.status, d.decidedBy, d.decidedVia, d.kind], ['APPROVED', 'owner', 'gui', 'fable']);
  const lastAudit = M.auditLog(5).find((e) => e.action === 'approval.decide'); assert.equal(lastAudit.via, 'cli'); assert.equal(lastAudit.channel, 'gui'); assert.equal(lastAudit.approval, 'A-20261101-aaaaaa');
  const old = req('production'); assert.equal(old.status, 'PENDING'); assert.ok(!('subject' in old), 'a request without subject has no subject key');
  assert.equal(M.approvalDecide(old.id, 'APPROVED', 'ok', 'owner', { via: 'gui' }).decidedVia, 'gui');
});

test('advisorModel: any valid model id is accepted; fable stays an opt-in; garbage is refused', () => {
  for (const ok of ['gpt-4o', 'deepseek-chat', 'org/model:v1.5@x', 'opus', 'inherit', 'sonnet']) assert.equal(M.setConfig({ advisorModel: ok }).advisorModel, ok);
  assert.match(msgOf(() => M.setConfig({ advisorModel: 'fable' })), /opt-in|dobrovoľn/);
  // the opt-in covers the whole Fable family, not just the literal word (A1 review MEDIUM): any id with a `fable` word, any case
  for (const f of ['claude-fable-5', 'Fable', 'FABLE', 'vendor/fable:latest', 'fable-2.1', 'org/Model-Fable@x']) assert.match(msgOf(() => M.setConfig({ advisorModel: f })), /opt-in|dobrovoľn/, f);
  for (const ok of ['fabled-x', 'unfable', 'deepseek-r1', 'gpt-4o']) assert.equal(M.setConfig({ advisorModel: ok }).advisorModel, ok, ok + ' is not in the Fable family');
  M.setConfig({ advisorModel: 'sonnet' });
  for (const bad of ['--dangerously', ' x', '', 'a b', 'x'.repeat(130), 5, {}, ['opus']]) { if (bad === '') continue; assert.ok(msgOf(() => M.setConfig({ advisorModel: bad })), String(bad).slice(0, 20)); }
  assert.equal(JSON.parse(readFileSync(join(AIH, 'config.json'), 'utf8')).advisorModel, 'sonnet', 'a refused value leaves the last good one in place');
});

// ---------------------------------------------------------------- command locking (3.1, store part)
test('lock: succeeds only with an APPROVED plan approval of THIS product whose commandsHash matches the proposal', () => {
  const p = newProduct(); const a = planFor(p);
  assert.throws(() => S.lockCommands(p.id, null), { code: 'NO_APPROVAL' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(a.id)), { code: 'APPROVAL_NOT_APPROVED' });
  M.approvalDecide(a.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  const r = S.lockCommands(p.id, M.getApproval(a.id));
  assert.deepEqual(r.product.commandsLocked, { build: ['./gradlew', ':app:assembleDebug'], 'unit-tests': ['./gradlew', ':app:testDebugUnitTest', '--rerun'] });
  assert.equal(r.product.commandsHash, S.hashCommands(CMDS)); assert.equal(r.product.lockedBy.approvalId, a.id); assert.equal(r.product.lockedBy.via, 'gui');
  assert.match(r.record.recId, /^R-/); assert.equal(S.readRecords(p.id, { type: 'commands.locked' }).records.length, 1); assert.equal(S.verifyChain(p.id).ok, true);
  assert.deepEqual(S.getProduct(p.id).commandsLocked, r.product.commandsLocked);
});

test('lock refusals: rejected / pending / wrong kind / other product / hash mismatch after the proposal changed / nothing proposed', () => {
  const p = newProduct(), q = newProduct();
  const rej = planFor(p); M.approvalDecide(rej.id, 'REJECTED', 'no', 'owner', { via: 'gui' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(rej.id)), { code: 'APPROVAL_NOT_APPROVED' });
  assert.equal(S.getProduct(p.id).commandsLocked, null);
  const ok = planFor(p); M.approvalDecide(ok.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  assert.throws(() => S.lockCommands(q.id, M.getApproval(ok.id)), { code: 'NO_PROPOSAL' }); S.setCommandsProposed(q.id, CMDS);
  assert.throws(() => S.lockCommands(q.id, M.getApproval(ok.id)), { code: 'APPROVAL_WRONG_PRODUCT' });
  const design = req('design', { productId: p.id, commandsHash: S.hashCommands(CMDS) }); M.approvalDecide(design.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(design.id)), { code: 'APPROVAL_WRONG_KIND' });
  const advisor = req('advisor', { productId: p.id, commandsHash: S.hashCommands(CMDS) }); M.approvalDecide(advisor.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(advisor.id)), { code: 'APPROVAL_WRONG_KIND' });
  // the proposal changes after the approval -> the approval no longer matches
  S.setCommandsProposed(p.id, { ...CMDS, build: { argv: ['./gradlew', ':app:assembleRelease'], standard: true } });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(ok.id)), { code: 'APPROVAL_HASH_MISMATCH' });
  const noHash = req('plan', { productId: p.id, planHash: S.hashPlan(S.getProduct(p.id)) }); M.approvalDecide(noHash.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(noHash.id)), { code: 'APPROVAL_HASH_MISMATCH' }, 'a plan approval without commandsHash locks nothing');
  assert.equal(S.getProduct(p.id).commandsLocked, null); assert.equal(S.getProduct(p.id).lockedBy, null);
});

test('lock + chat rule: a custom argv that CLAIMS standard:true is still refused for a chat approval (the store computes "standard" itself, A1 review MEDIUM)', () => {
  const liar = { build: { argv: ['./gradlew', ':app:assembleDebug'], standard: true }, 'unit-tests': { argv: ['sh', '-c', 'echo my-own-step'], standard: true } };
  const p = newProduct(); const a = planFor(p, liar);
  M.approvalDecide(a.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(a.id)), (e) => e.code === 'CHAT_CUSTOM_REFUSED' && e.vars.gates === 'unit-tests');
  assert.equal(S.getProduct(p.id).commandsLocked, null);
  // near-misses are custom too: an extra argument, another gate's argv, a product without a matching division
  for (const argv of [['./gradlew', ':app:assembleDebug', '--no-daemon'], ['./gradlew', ':app:assembleRelease']]) {
    const q = newProduct(); const b = planFor(q, { build: { argv, standard: true } }); M.approvalDecide(b.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok' });
    assert.throws(() => S.lockCommands(q.id, M.getApproval(b.id)), { code: 'CHAT_CUSTOM_REFUSED' }, argv.join(' '));
  }
  const d = join(HOME, 'work', 'nodiv'); mkdirSync(d, { recursive: true }); const nd = S.productInit({ name: 'NoDiv', root: d }).product;
  const c = planFor(nd, { build: { argv: ['./gradlew', ':app:assembleDebug'], standard: true } }); M.approvalDecide(c.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok' });
  assert.throws(() => S.lockCommands(nd.id, M.getApproval(c.id)), { code: 'CHAT_CUSTOM_REFUSED' }, 'no division = nothing is standard');
  // the Windows variant of the profile is standard; a standard:false flag in the proposal does not matter - the profile decides
  const w = newProduct(); const wa = planFor(w, { build: { argv: ['gradlew.bat', ':app:assembleDebug'], standard: false } }); M.approvalDecide(wa.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok' });
  assert.equal(S.lockCommands(w.id, M.getApproval(wa.id)).product.lockedBy.via, 'chat');
  // the Control Center may lock custom commands
  const g = newProduct(); const ga = planFor(g, liar); M.approvalDecide(ga.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  assert.equal(S.lockCommands(g.id, M.getApproval(ga.id)).product.lockedBy.via, 'gui');
});

test('lock + chat rule: a plan approval recorded in the chat locks ONLY profile-standard commands', () => {
  const custom = { ...CMDS, 'unit-tests': { argv: ['node', 'my-own-script.js'], standard: false } };
  const p = newProduct(); const a = planFor(p, custom);
  M.approvalDecide(a.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok, build it' });
  assert.throws(() => S.lockCommands(p.id, M.getApproval(a.id)), (e) => e.code === 'CHAT_CUSTOM_REFUSED' && e.vars.gates === 'unit-tests');
  assert.equal(S.getProduct(p.id).commandsLocked, null);
  // the same custom plan approved in the Control Center locks
  const g = planFor(p, custom); M.approvalDecide(g.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
  assert.equal(S.lockCommands(p.id, M.getApproval(g.id)).product.lockedBy.via, 'gui');
  // an all-standard plan approved in the chat locks
  const p2 = newProduct(); const s = planFor(p2); M.approvalDecide(s.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'yes' });
  const r = S.lockCommands(p2.id, M.getApproval(s.id)); assert.equal(r.product.lockedBy.via, 'chat'); assert.deepEqual(Object.keys(r.product.commandsLocked), ['build', 'unit-tests']);
  // legacy approvals without decidedVia are treated like chat
  const p3 = newProduct(); const l = planFor(p3, custom); const stored = { ...M.approvalDecide(l.id, 'APPROVED', 'ok', 'owner', { via: 'gui' }) }; delete stored.decidedVia;
  assert.throws(() => S.lockCommands(p3.id, stored), { code: 'CHAT_CUSTOM_REFUSED' });
});

test('hashCommands: stable under key order, sensitive to argv / standard flag / line; cleanCommands validates', () => {
  const h = S.hashCommands(CMDS);
  assert.equal(S.hashCommands({ 'unit-tests': CMDS['unit-tests'], build: CMDS.build }), h);
  assert.notEqual(S.hashCommands({ ...CMDS, build: { ...CMDS.build, argv: ['./gradlew', 'assemble'] } }), h);
  assert.notEqual(S.hashCommands({ ...CMDS, build: { ...CMDS.build, standard: false } }), h);
  assert.notEqual(S.hashCommands({ ...CMDS, build: { ...CMDS.build, line: 'other wording' } }), h);
  for (const bad of [null, [], {}, { build: {} }, { build: { argv: [] } }, { build: { argv: ['a\nb'] } }, { build: { argv: [1] } }, { 'Bad Gate': { argv: ['x'] } }]) assert.throws(() => S.hashCommands(bad), { code: 'INVALID_COMMANDS' }, JSON.stringify(bad));
});

// ---------------------------------------------------------------- CLI: approval record (chat)
test('house.mjs approval record: needs --via chat and --quote, release works in the chat with a quote, prints RECORD, writes the matching nonce hash into the product chain', () => {
  const H = tempHome('aih-ap-cli-'); const env = { AI_HOUSE_ROOT: join(H, '.claude', 'ai-house') }; const R = (args) => run(HOUSE, args, { home: H, env });
  const dir = join(H, 'proj'); mkdirSync(dir);
  const init = R(['product', 'init', dir, '--name', 'Appr']); assert.equal(init.code, 0, init.err); const id = /prd-[0-9a-f]{8}/.exec(init.out)[0];
  const rq = R(['approval', 'request', 'plan', 'Approve the plan', '--reason', 'needed', '--product', id, '--commands-hash', 'a'.repeat(64)]); assert.equal(rq.code, 0, rq.err);
  const aid = /^(A-\d{8}-[0-9a-f]{6}) PENDING/.exec(rq.out)[1];
  assert.equal(R(['approval', 'request', 'plan', 'No product', '--reason', 'x']).code, 1, 'plan without a product is refused');
  assert.equal(R(['approval', 'record', aid, 'APPROVED', '--via', 'chat']).code, 2, 'no quote'); assert.equal(R(['approval', 'record', aid, 'APPROVED', '--quote', 'ok']).code, 2, 'no --via');
  assert.equal(R(['approval', 'record', aid, 'APPROVED', '--via', 'gui', '--quote', 'ok']).code, 2, 'gui cannot be recorded from the CLI'); assert.equal(R(['approval', 'record', aid, 'MAYBE', '--via', 'chat', '--quote', 'ok']).code, 2);
  const r = R(['approval', 'record', aid, 'APPROVED', '--via', 'chat', '--quote', 'Yes, build the plan']); assert.equal(r.code, 0, r.err);
  const m = /^RECORD (R-\d{8}-[0-9a-f]{8}) ([0-9a-f]{32})$/m.exec(r.out.trim().split('\n').at(-1)); assert.ok(m, r.out);
  const stored = JSON.parse(readFileSync(join(H, '.claude', 'ai-house', 'manual.json'), 'utf8')).approvals.find((x) => x.id === aid);
  assert.deepEqual([stored.status, stored.decidedVia, stored.decisionQuote, stored.recId], ['APPROVED', 'chat', 'Yes, build the plan', m[1]]);
  assert.equal(stored.nonceHash, S_sha(m[2])); assert.deepEqual(stored.subject, { productId: id, commandsHash: 'a'.repeat(64) });
  const chain = readFileSync(join(H, '.claude', 'ai-house', 'factory-state', id, 'gates.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.type === 'approval.recorded');
  assert.deepEqual([chain.recId, chain.nonceHash, chain.approvalId, chain.via], [m[1], stored.nonceHash, aid, 'chat']);
  assert.equal(R(['approval', 'record', aid, 'REJECTED', '--via', 'chat', '--quote', 'changed my mind']).code, 1, 'already decided');
  const rel = R(['approval', 'request', 'release', 'Ship it', '--reason', 'ready', '--product', id]).out.match(/A-\d{8}-[0-9a-f]{6}/)[0];
  const refused = R(['approval', 'record', rel, 'APPROVED', '--via', 'chat', '--quote', 'ship']); assert.equal(refused.code, 0, refused.err);
  assert.match(R(['approval', 'get', rel]).out, /APPROVED/);
  const relReq = R(['approval', 'request', 'release', 'Ship it 2', '--reason', 'ready', '--product', id]).out; assert.ok(/or directly in the chat/.test(relReq), 'every kind carries the chat hint');
  assert.match(rq.out, /or directly in the chat/, 'chat-capable kind keeps the chat hint');
  rmSync(H, { recursive: true, force: true });
});
import { createHash } from 'node:crypto';
const S_sha = (x) => createHash('sha256').update(x).digest('hex');

// ---------------------------------------------------------------- security fix cycle #1 (M2, L2)
const gui = (a) => M.approvalDecide(a.id, 'APPROVED', 'ok', 'owner', { via: 'gui' });
test('M2: a plan approval binds level, ui, authDataPii and targets; changing any of them after the approval refuses / voids the lock', () => {
  const p = newProduct(); S.updateProduct(p.id, { level: 'L3', ui: 'true' });
  const a = planFor(p); gui(a);
  S.updateProduct(p.id, { level: 'L0' }); // an agent lowers the level after the approval
  assert.throws(() => S.lockCommands(p.id, M.getApproval(a.id)), { code: 'PLAN_HASH_MISMATCH' });
  S.updateProduct(p.id, { level: 'L3' }); // back to the approved values: the same approval fits again
  const r = S.lockCommands(p.id, M.getApproval(a.id));
  assert.deepEqual(r.product.planLocked, { level: 'L3', ui: true, authDataPii: false, targets: ['android'], planHash: S.hashPlan(S.getProduct(p.id)) });
  // after the lock every one of the four fields clears it
  for (const [patch, label] of [[{ level: 'L1' }, 'level'], [{ ui: 'false' }, 'ui'], [{ targets: 'android,windows' }, 'targets']]) {
    const q = newProduct(); S.updateProduct(q.id, { level: 'L3', ui: 'true' }); const qa = planFor(q); gui(qa); S.lockCommands(q.id, M.getApproval(qa.id));
    const u = S.updateProduct(q.id, patch); assert.equal(u.lockCleared, true, label);
    const after = S.getProduct(q.id); assert.equal(after.commandsLocked, null, label); assert.equal(after.planLocked, null, label); assert.equal(after.lockedBy, null, label);
  }
  const q = newProduct(); S.updateProduct(q.id, { level: 'L3' }); const qa = planFor(q); gui(qa); S.lockCommands(q.id, M.getApproval(qa.id));
  assert.equal(S.updateProduct(q.id, { name: 'renamed' }).lockCleared, false, 'unrelated fields keep the lock'); assert.ok(S.getProduct(q.id).commandsLocked);
  const w = S.setPlanInputs(q.id, { level: 'L3', ui: false, authDataPii: true }); assert.equal(w.lockCleared, true); assert.equal(S.getProduct(q.id).authDataPii, true);
  // a planHash that was never part of the request locks nothing
  const none = req('plan', { productId: p.id, commandsHash: S.hashCommands(CMDS) }); gui(none);
  const p2 = newProduct(); S.setCommandsProposed(p2.id, CMDS); const bare = req('plan', { productId: p2.id, commandsHash: S.hashCommands(CMDS) }); gui(bare);
  assert.throws(() => S.lockCommands(p2.id, M.getApproval(bare.id)), { code: 'PLAN_HASH_MISMATCH' });
});

test('L2: an approval is single use - a second lock with the same approval is refused (store and CLI mark)', () => {
  const p = newProduct(); const a = planFor(p); gui(a);
  S.lockCommands(p.id, M.getApproval(a.id)); M.approvalMarkConsumed(a.id, p.id);
  assert.equal(M.getApproval(a.id).consumedBy.productId, p.id);
  S.updateProduct(p.id, { level: 'L2' }); // voids the lock; the SAME plan inputs are approved again by hash? no: level changed -> restore
  S.updateProduct(p.id, { level: null }); // back to the approved inputs, lock is void
  assert.equal(S.getProduct(p.id).commandsLocked, null);
  assert.throws(() => S.lockCommands(p.id, M.getApproval(a.id)), { code: 'APPROVAL_CONSUMED' });
  assert.throws(() => S.lockCommands(p.id, { ...M.getApproval(a.id), consumedBy: undefined }), { code: 'APPROVAL_CONSUMED' }, 'the product remembers it even if the approval record lost the mark');
  assert.throws(() => M.approvalMarkConsumed(a.id, 'prd-00000000'), /already used/);
});

test('design stage (Extension 5): direction|final|baseline in the subject; final and baseline bind a rev; every stage may be decided in the chat with a quote; other kinds refuse a stage', () => {
  const p = newProduct(); const REV = 'ab12cd34ef56ab12cd34';
  assert.equal(req('design', { productId: p.id, stage: 'direction' }).subject.stage, 'direction');
  for (const st of ['final', 'baseline']) {
    assert.match(msgOf(() => req('design', { productId: p.id, stage: st })), /version|rev/, st + ' without rev');
    const a = req('design', { productId: p.id, stage: st, rev: REV }); assert.equal(a.subject.rev, REV);
    assert.match(msgOf(() => M.approvalDecide(a.id, 'APPROVED', 'x', 'main-session', { via: 'chat' })), /words|quote/i, st);
    assert.equal(M.getApproval(a.id).status, 'PENDING'); assert.equal(M.approvalDecide(a.id, 'APPROVED', 'ok', 'main-session', { via: 'chat', quote: 'ok ' + st }).decidedVia, 'chat');
  }
  const d = req('design', { productId: p.id, stage: 'direction' });
  assert.match(msgOf(() => M.approvalDecide(d.id, 'APPROVED', 'x', 'main-session', { via: 'chat' })), /words|quote/i, 'chat direction needs the literal words');
  assert.equal(M.approvalDecide(d.id, 'APPROVED', 'x', 'main-session', { via: 'chat', quote: 'take concept two' }).decidedVia, 'chat');
  assert.ok(msgOf(() => req('design', { productId: p.id, stage: 'later' })), 'unknown stage');
  assert.match(msgOf(() => req('plan', { productId: p.id, stage: 'direction' })), /design/);
  assert.equal(req('design', { productId: p.id }).subject.stage, undefined, 'a plain preview approval stays stage-less and chat-capable');
});

// ---------------------------------------------------------------- approvalDecideMany (whole design set)
const designAp = (p, pid, extra = {}) => req('design', { productId: p.id, previewId: pid, rev: 'c'.repeat(64), ...extra });
const auditAll = () => readFileSync(join(AIH, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
test('approvalDecideMany: decides all, one audit line per id with the shared batchId, one decision channel', () => {
  const p = newProduct(); const a = designAp(p, 'p-001'), b = designAp(p, 'p-002');
  const out = M.approvalDecideMany([{ id: a.id, decision: 'APPROVED', note: 'fine' }, { id: b.id, decision: 'APPROVED' }], 'owner', { via: 'gui', batchId: 'B-test-1' });
  assert.equal(out.length, 2); for (const x of [a, b]) { const g = M.getApproval(x.id); assert.equal(g.status, 'APPROVED'); assert.equal(g.decidedVia, 'gui'); }
  assert.equal(M.getApproval(a.id).decisionNote, 'fine');
  const lines = auditAll().filter((l) => l.action === 'approval.decide' && l.batchId === 'B-test-1'); assert.deepEqual(lines.map((l) => l.approval).sort(), [a.id, b.id].sort());
});
test('approvalDecideMany: atomic - one bad item (decided, unknown, duplicate, wrong kind, staged, baseline) leaves manual.json byte-identical', () => {
  const p = newProduct(); const good = designAp(p, 'p-003'); const done = designAp(p, 'p-004'); M.approvalDecide(done.id, 'APPROVED', 'x', 'owner', { via: 'gui' });
  const staged = designAp(p, 'p-005', { stage: 'final' }); const base = designAp(p, 'p-006', { stage: 'baseline' }); const plan = planFor(p);
  const file = join(AIH, 'manual.json'); const before = readFileSync(file, 'utf8'); const auditBefore = readFileSync(join(AIH, 'audit.jsonl'), 'utf8');
  for (const bad of [done.id, 'A-20260101-nope00', staged.id, base.id, plan.id]) {
    assert.throws(() => M.approvalDecideMany([{ id: good.id, decision: 'APPROVED' }, { id: bad, decision: 'APPROVED' }], 'owner', { via: 'gui' }), /./, bad);
    assert.equal(readFileSync(file, 'utf8'), before, 'manual.json unchanged after ' + bad);
  }
  assert.throws(() => M.approvalDecideMany([{ id: good.id, decision: 'APPROVED' }, { id: good.id, decision: 'APPROVED' }], 'owner', { via: 'gui' }));
  assert.throws(() => M.approvalDecideMany([{ id: good.id, decision: 'OTHER', note: 'n' }], 'owner', { via: 'gui' }));
  assert.throws(() => M.approvalDecideMany([{ id: good.id, decision: 'APPROVED' }], 'owner', {}));
  assert.equal(readFileSync(file, 'utf8'), before); assert.equal(readFileSync(join(AIH, 'audit.jsonl'), 'utf8'), auditBefore, 'no audit line for a refused batch');
  assert.equal(M.getApproval(good.id).status, 'PENDING');
});
