// Factory readiness + gate writers (Extension 4, slice P1c, plan 2.3, 3.6-3.8): pure readiness, the evidence-type writer matrix, attestation matching,
// owner-only gates, chain integrity, determinism, and the `gate` / `env` / `readiness` CLI.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, copyFileSync, chmodSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, IS_WIN, tempHome, run } from './helpers.mjs';

const HOME = tempHome('aih-fac-'); const AIH = join(HOME, '.claude', 'ai-house');
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const F = await import('../ai-house/lib/factory.mjs');
const X = await import('../ai-house/lib/exec-runner.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const cli = (args, env = {}) => run(HOUSE, args, { home: HOME, env: { AI_HOUSE_ROOT: AIH, ...env } });

// ------------------------------------------------------------ builders for the pure readiness tests
const PID = 'prd-aaaaaaaa'; const REV = 'a'.repeat(64); const REV2 = 'b'.repeat(64); const BD = 'c'.repeat(64);
const CMD = { build: ['./gradlew', ':app:assembleDebug'], 'unit-tests': ['./gradlew', ':app:testDebugUnitTest', '--rerun'], package: ['./gradlew', ':app:assembleRelease'] };
const prod = (o = {}) => ({ id: PID, name: 'P', level: 'L2', ui: false, authDataPii: false, divisions: ['android'], targets: [], status: 'active', commandsLocked: CMD, buildDefHash: BD, planLocked: { level: o.level || 'L2', ui: !!o.ui, authDataPii: !!o.authDataPii, targets: [], planHash: 'x' }, ...o });
let k = 0; const T0 = Date.parse('2026-12-02T10:00:00Z');
const rec = (gate, o = {}) => { k++; const ts = new Date(T0 + k * 1000).toISOString(); return { valid: true, type: 'gate', recId: 'R-20261202-' + String(k).padStart(8, '0'), ts, startedAt: ts, nonceHash: 'n'.repeat(60) + String(k).padStart(4, '0'), gate, verdict: 'PASS', evidenceType: 'local-build', writer: 'exec-runner', revStart: REV, revEnd: REV, ...o }; };
const cmdRec = (g, o = {}) => rec(g, { argvHash: F.argvHashOf(CMD[g]), buildDefHash: BD, artifacts: g === 'unit-tests' ? undefined : [{ path: 'out/' + g, sha256: 'd'.repeat(64), bytes: 1, producedThisRun: true }], ...o });
const decl = (g, o = {}) => rec(g, { evidenceType: 'declared', writer: 'gate-set', artifacts: [{ path: 'docs/' + g + '.md', sha256: 'e'.repeat(64), bytes: 5 }], ...o });
const att = (r, agent, o = {}) => ({ recId: r.recId, nonceHash: r.nonceHash, ts: r.ts, agent_type: agent, agent_id: 'ag1', shadowed: false, tool_use_id: 'toolu_1', ...o });
const appr = (kind, o = {}) => ({ id: 'A-' + kind + k++, kind, status: 'APPROVED', decidedVia: 'gui', subject: { productId: PID, ...(o.subject || {}) }, ...o, ...(o.subject ? { subject: { productId: PID, ...o.subject } } : {}) });
// everything green for an L2 non-UI product
function green(o = {}) {
  const product = prod(o.product || {});
  const records = [decl('requirements'), decl('architecture'), decl('docs'), rec('environment', { evidenceType: 'env-probe', writer: 'env-probe', revStart: null, revEnd: null }), cmdRec('build'), cmdRec('unit-tests', { testCount: 3 }), cmdRec('package'), rec('checksums', { artifacts: [{ path: 'out/package', sha256: 'd'.repeat(64), bytes: 1 }] })];
  const review = rec('code-review', { evidenceType: 'agent-review', writer: 'gate-set', note: 'looks fine to me' }); records.push(review);
  if (o.security) records.push(rec('security', { evidenceType: 'agent-review', writer: 'gate-set', note: 'no findings here' }));
  const attestations = [att(review, 'code-reviewer')];
  if (o.security) attestations.push(att(records[records.length - 1], 'security-reviewer', { tool_use_id: 'toolu_2' }));
  if (product.ui) records.push({ valid: true, type: 'a11y.run', recId: 'R-20261202-a11y0001', ts: new Date(T0).toISOString(), checks: ['contrast-pairs', 'img-alt', 'input-labels', 'focus-visible', 'keyboard-reach', 'touch-targets', 'reduced-motion'].map((id) => ({ id, category: 'a11y', status: 'pass' })) }); // Extension 5: the derived accessibility gate (mandatory for a UI product at L2+)
  const approvals = [appr('release', { subject: { rev: REV } })];
  return { product, integrity: { status: 'ok', brokenAt: null }, records, approvals, previews: [], attestations, rev: REV, fileChecks: null, openIssues: null };
}
const R = (inp) => F.readiness(inp);
const gateOf = (r, g) => r.gates.find((x) => x.gate === g);

test('all green (L2, non-UI): both labels true, score 100, no blockers; output is identical for identical input (AC-07)', () => {
  const inp = green(); const r = R(inp);
  assert.equal(r.status, 'OK'); assert.equal(r.codeVerified, true); assert.equal(r.deliveryReady, true); assert.equal(r.score, 100); assert.deepEqual(r.blockers, []);
  assert.equal(JSON.stringify(R(structuredClone(inp))), JSON.stringify(r)); assert.ok(!/generatedAt|Date/.test(JSON.stringify(r)));
  for (const g of ['requirements', 'build', 'package', 'checksums', 'release', 'code-review']) assert.equal(gateOf(r, g).status, 'PASS', g);
  assert.equal(gateOf(r, 'code-review').attested.agentType, 'code-reviewer'); assert.equal(gateOf(r, 'visual-qa').status, 'NA'); assert.equal(gateOf(r, 'visual-qa').reason, 'not-ui'); assert.equal(gateOf(r, 'sbom').reason, 'not-at-this-level');
  assert.equal(gateOf(r, 'signing').state, 'optional'); assert.equal(gateOf(r, 'signing').status, 'BLOCKED'); assert.equal(gateOf(r, 'signing').reason, 'signing'); assert.equal(r.counts.mandatory, 10);
});
test('two labels: "code verified" can be true while "ready for handover" is false (no release approval, release for an older rev, no package)', () => {
  let inp; let r;
  // codeVerified = all CODE gates 1: the release approval is DELIVERY, so it must not affect codeVerified
  inp = green(); inp.approvals = []; r = R(inp); assert.equal(r.codeVerified, true, 'no release approval does not touch the code label'); assert.equal(r.deliveryReady, false); assert.equal(gateOf(r, 'release').reason, 'no-release-approval');
  inp = green(); inp.approvals = [appr('release', { subject: { rev: REV2 } })]; r = R(inp); assert.equal(gateOf(r, 'release').status, 'STALE'); assert.equal(r.deliveryReady, false); assert.equal(r.codeVerified, true);
  inp = green(); inp.records = inp.records.filter((x) => x.gate !== 'package'); r = R(inp); assert.equal(r.codeVerified, true); assert.equal(r.deliveryReady, false);
  inp = green(); inp.approvals = [{ ...appr('release', { subject: { rev: REV } }), decidedVia: 'chat' }]; assert.equal(gateOf(R(inp), 'release').status, 'MISSING', 'a release decided in the chat is not accepted');
  inp = green(); inp.approvals = [{ ...appr('release', { subject: { rev: REV } }), status: 'PENDING' }]; assert.equal(gateOf(R(inp), 'release').status, 'MISSING');
  inp = green(); inp.approvals = [{ ...appr('release', { subject: { rev: REV } }), subject: { productId: 'prd-bbbbbbbb', rev: REV } }]; assert.equal(gateOf(R(inp), 'release').status, 'MISSING', 'another product');
});
test('fresh vs stale: after a source change the exec gates and reviews count half; codeVerified drops', () => {
  const r = R({ ...green(), rev: REV2 });
  for (const g of ['build', 'unit-tests', 'package', 'checksums', 'code-review']) { const x = gateOf(r, g); assert.deepEqual([x.status, x.s, x.reason], ['STALE', 0.5, 'stale'], g); }
  assert.equal(gateOf(r, 'requirements').status, 'PASS', 'a declared document does not go stale with the code'); assert.equal(gateOf(r, 'environment').status, 'PASS');
  assert.equal(r.codeVerified, false); assert.equal(r.deliveryReady, false); assert.ok(r.score > 0 && r.score < 100);
  const t = R({ ...green(), rev: 'too-large' }); assert.equal(gateOf(t, 'build').reason, 'rev-too-large'); assert.equal(t.codeVerified, false);
});
test('score: weights (build 3, unit-tests 3, ...) and 0.5 for stale; a missing build costs 3 of 17', () => {
  const inp = green(); inp.records = inp.records.filter((x) => x.gate !== 'build'); const r = R(inp); assert.equal(r.score, Math.round((100 * 14) / 17));
  const half = green(); half.records = half.records.map((x) => (x.gate === 'unit-tests' ? { ...x, revEnd: REV2 } : x)); assert.equal(R(half).score, Math.round((100 * (17 - 1.5)) / 17));
});
test('a FAIL / BLOCKED result counts zero and the LATEST eligible record of a gate wins', () => {
  const inp = green(); inp.records.push(cmdRec('build', { verdict: 'FAIL', reason: 'exit-code' })); let g = gateOf(R(inp), 'build'); assert.deepEqual([g.status, g.reason], ['FAIL', 'exit-code']);
  inp.records.push(cmdRec('build')); g = gateOf(R(inp), 'build'); assert.equal(g.status, 'PASS', 'a later PASS replaces the FAIL');
  const b = green(); b.records.push(rec('environment', { evidenceType: 'env-probe', writer: 'env-probe', verdict: 'BLOCKED', reason: 'tool-missing', missing: ['java'] })); g = gateOf(R(b), 'environment'); assert.deepEqual([g.status, g.missing], ['BLOCKED', ['java']]);
});
test('requiresExec gates: the record must come from the LOCKED argv and the unchanged build definition', () => {
  let inp = green(); inp.records = inp.records.map((r) => (r.gate === 'build' ? { ...r, argvHash: F.argvHashOf(['true']) } : r)); assert.equal(gateOf(R(inp), 'build').reason, 'argv-not-locked');
  inp = green(); inp.records = inp.records.map((r) => (r.gate === 'build' ? { ...r, buildDefHash: 'f'.repeat(64) } : r)); assert.equal(gateOf(R(inp), 'build').reason, 'build-def-changed');
  inp = green(); inp.product.buildDefHash = null; assert.equal(gateOf(R(inp), 'build').reason, 'build-def-not-locked');
  inp = green(); inp.product.commandsLocked = null; assert.equal(gateOf(R(inp), 'build').reason, 'not-locked');
  inp = green(); inp.product.commandsLocked = { ...CMD, build: ['./gradlew', ':app:other'] }; assert.equal(gateOf(R(inp), 'build').reason, 'argv-not-locked', 'the lock changed after the run');
});
test('evidence types that cannot satisfy a gate are ignored: adhoc, simulation, cross-build for unit-tests, manual-owner for build', () => {
  for (const [ev, writer] of [['adhoc', 'exec-runner'], ['simulation', 'gate-set'], ['simulation', 'cli'], ['cross-build', 'exec-runner'], ['manual-owner', 'dashboard-post'], ['ci', 'gate-import-ci'], ['agent-review', 'gate-set'], ['local-build', 'gate-set']]) {
    const inp = green(); inp.records = inp.records.map((r) => (r.gate === 'unit-tests' ? { ...r, evidenceType: ev, writer } : r));
    const g = gateOf(R(inp), 'unit-tests'); assert.equal(g.status, 'MISSING', ev + '/' + writer); assert.equal(g.reason, 'evidence-not-accepted');
  }
  const x = green(); x.records = x.records.map((r) => (r.gate === 'build' ? { ...r, evidenceType: 'cross-build' } : r)); assert.equal(gateOf(R(x), 'build').status, 'PASS', 'cross-build satisfies build (plan 3.7)');
});
test('independent gates need an attestation: missing / shadowed / wrong role / same agent as the builder -> unverified; the FIRST matching attestation wins', () => {
  const base = () => green(); const review = (inp) => inp.records.find((r) => r.gate === 'code-review');
  let inp = base(); inp.attestations = []; assert.deepEqual([gateOf(R(inp), 'code-review').status, gateOf(R(inp), 'code-review').reason], ['UNVERIFIED', 'not-attested']); assert.equal(R(inp).codeVerified, false);
  inp = base(); inp.attestations = [att(review(inp), 'code-reviewer', { shadowed: true })]; assert.equal(gateOf(R(inp), 'code-review').reason, 'shadowed');
  inp = base(); inp.attestations = [att(review(inp), 'backend-developer')]; assert.equal(gateOf(R(inp), 'code-review').reason, 'reviewer-not-in-role');
  inp = base(); inp.attestations = [att(review(inp), null)]; assert.equal(gateOf(R(inp), 'code-review').reason, 'reviewer-not-in-role', 'the main session (no agent type) is not a candidate');
  inp = base(); const b = inp.records.find((r) => r.gate === 'build'); inp.attestations = [att(review(inp), 'code-reviewer'), att(b, 'code-reviewer', { tool_use_id: 'toolu_9' })]; assert.equal(gateOf(R(inp), 'code-review').reason, 'not-independent');
  inp = base(); inp.attestations = [att(review(inp), 'code-reviewer', { shadowed: true, ts: new Date(Date.parse(review(inp).ts) + 5000).toISOString() }), att(review(inp), 'code-reviewer')]; assert.equal(gateOf(R(inp), 'code-review').status, 'PASS', 'the earlier (genuine) attestation wins over the later shadowed one');
  inp = base(); inp.attestations = [att(review(inp), 'code-reviewer', { shadowed: false, ts: new Date(Date.parse(review(inp).ts) + 5000).toISOString() }), att(review(inp), 'code-reviewer', { shadowed: true, ts: new Date(Date.parse(review(inp).ts) - 5000).toISOString() })]; assert.equal(gateOf(R(inp), 'code-review').reason, 'shadowed', 'first by ts, even if listed second');
  const s = green({ security: true }); s.product = prod({ level: 'L2', authDataPii: true }); assert.equal(gateOf(R(s), 'security').status, 'PASS'); assert.equal(gateOf(R(s), 'security').attested.agentType, 'security-reviewer');
});
test('attestationFor: nonce hash, recId, time window and tool_use_id must match', () => {
  const r = rec('code-review'); const a = att(r, 'code-reviewer');
  assert.ok(F.attestationFor(r, [a])); assert.equal(F.attestationFor(r, [{ ...a, nonceHash: 'x' }]), null); assert.equal(F.attestationFor(r, [{ ...a, recId: 'R-20261202-99999999' }]), null);
  assert.equal(F.attestationFor(r, [{ ...a, tool_use_id: null }]), null);
  const far = new Date(Date.parse(r.ts) + F.ATTEST_WINDOW_MS + 5000).toISOString(); assert.equal(F.attestationFor(r, [{ ...a, ts: far }]), null);
  const early = new Date(Date.parse(r.ts) - F.ATTEST_WINDOW_MS - 5000).toISOString(); assert.equal(F.attestationFor(r, [{ ...a, ts: early }]), null);
  const e = { ...r, startedAt: new Date(Date.parse(r.ts) - 40 * 60000).toISOString() }; assert.ok(F.attestationFor(e, [{ ...a, ts: e.startedAt }]), 'exec start: attested when it returned, the record came 40 minutes later');
  assert.equal(F.attestationFor(r, null), null);
});
test('visual-qa: only an `acceptance` approval (gui, real app, current rev); a preview / design approval never satisfies it', () => {
  const ui = () => { const g = green({ product: { ui: true } }); g.product = prod({ ui: true }); return g; };
  let inp = ui(); let v = gateOf(R(inp), 'visual-qa'); assert.deepEqual([v.status, v.reason], ['MISSING', 'no-acceptance']); assert.equal(R(inp).codeVerified, false);
  inp = ui(); inp.approvals.push(appr('design', { subject: { previewId: 'p-001' } })); v = gateOf(R(inp), 'visual-qa'); assert.deepEqual([v.status, v.reason], ['MISSING', 'preview-approval-is-not-acceptance']);
  inp = ui(); inp.approvals.push(appr('acceptance', { subject: { rev: REV, previewId: 'p-001' } })); assert.equal(gateOf(R(inp), 'visual-qa').status, 'MISSING', 'an acceptance bound to a preview is not about the real app');
  inp = ui(); inp.approvals.push({ ...appr('acceptance', { subject: { rev: REV } }), decidedVia: 'chat' }); assert.equal(gateOf(R(inp), 'visual-qa').status, 'MISSING');
  inp = ui(); inp.approvals.push(appr('acceptance', { subject: { rev: REV2 } })); v = gateOf(R(inp), 'visual-qa'); assert.deepEqual([v.status, v.reason], ['STALE', 'acceptance-for-older-rev']);
  inp = ui(); inp.approvals.push(appr('acceptance', { subject: { rev: REV } })); v = gateOf(R(inp), 'visual-qa'); assert.equal(v.status, 'PASS'); assert.equal(R(inp).codeVerified, true); assert.equal(R(inp).deliveryReady, true);
  assert.equal(gateOf(R(ui()), 'design-review').state, 'optional', 'design-review is optional at L2');
});
test('design-review (L3 UI): an agent review, or every newest preview approved through a design approval - but never visual-qa', () => {
  const l3 = () => { const g = green(); g.product = prod({ level: 'L3', ui: true }); return g; };
  let inp = l3(); assert.equal(gateOf(R(inp), 'design-review').status, 'MISSING'); assert.equal(gateOf(R(inp), 'design-review').state, 'mandatory');
  const dA = appr('design', { id: 'A-d1', subject: { previewId: 'p-002' } });
  inp = l3(); inp.approvals.push(dA); inp.previews = [{ id: 'p-001', screen: 'home', status: 'rejected', approvalId: 'A-x', supersededBy: 'p-002' }, { id: 'p-002', screen: 'home', status: 'approved', approvalId: 'A-d1' }];
  let g = gateOf(R(inp), 'design-review'); assert.deepEqual([g.status, g.via], ['PASS', 'owner-preview-approval']); assert.equal(gateOf(R(inp), 'visual-qa').status, 'MISSING');
  inp = l3(); inp.approvals.push(dA); inp.previews = [{ id: 'p-002', screen: 'home', status: 'changes-requested', approvalId: 'A-d1' }]; assert.equal(gateOf(R(inp), 'design-review').status, 'MISSING');
  inp = l3(); inp.previews = [{ id: 'p-002', screen: 'home', status: 'approved', approvalId: 'A-none' }]; assert.equal(gateOf(R(inp), 'design-review').status, 'MISSING', 'no matching approved design approval');
});
test('L3 / L4: sbom, licences, rollback, handover are BLOCKED(tool-not-yet-available) - never "ready for handover" before P2, even with an owner N/A or a forged record', () => {
  for (const level of ['L3', 'L4']) {
    const inp = green({ security: true }); inp.product = prod({ level }); for (const g of ['sbom', 'licences', 'rollback', 'handover']) { inp.records.push(rec(g, { evidenceType: 'manual-owner', writer: 'dashboard-post', verdict: 'NA', reason: 'owner says so' }), decl(g)); }
    const r = R(inp); assert.equal(r.codeVerified, true, level); assert.equal(r.deliveryReady, false, level);
    for (const g of ['sbom', 'licences', 'rollback', 'handover']) { const x = gateOf(r, g); assert.deepEqual([x.status, x.reason], ['BLOCKED', 'tool-not-yet-available'], level + g); }
  }
});
test('L0 / L1: every gate is N/A with a reason (AC-17) and NEITHER label is claimed', () => {
  for (const level of ['L0', 'L1']) { const inp = green(); inp.product = prod({ level }); const r = R(inp); assert.ok(r.gates.every((g) => g.status === 'NA' && g.reason === 'level-too-small')); assert.deepEqual([r.codeVerified, r.deliveryReady, r.score], [false, false, null]); assert.ok(r.notes.includes('no-gates-apply')); }
  const none = R({ product: { ...prod(), level: null, planLocked: null }, records: [] }); assert.equal(none.status, 'BLOCKED'); assert.equal(none.blockedBy, 'no-level');
});
test('planLocked wins over the current product fields (what the owner approved is what counts)', () => {
  const inp = green(); inp.product = { ...prod({ level: 'L2' }), level: 'L4', ui: true }; const r = R(inp); assert.equal(r.level, 'L2'); assert.equal(r.planLocked, true); assert.equal(gateOf(r, 'visual-qa').status, 'NA');
  const un = green(); un.product = { ...prod(), planLocked: null }; const r2 = R(un); assert.equal(r2.planLocked, false); assert.ok(r2.notes.includes('plan-not-locked'));
});
test('chain integrity: invalid (after a break) records are ignored; a truncated chain withdraws both labels', () => {
  const inp = green(); inp.records = inp.records.map((r) => (r.gate === 'build' ? { ...r, valid: false, reason: 'after-break' } : r)); inp.integrity = { status: 'broken', brokenAt: { index: 3, recId: 'R-x' } };
  const r = R(inp); assert.equal(gateOf(r, 'build').status, 'MISSING'); assert.equal(r.codeVerified, false); assert.ok(r.notes.includes('integrity-broken')); assert.equal(r.integrity.brokenAt.recId, 'R-x');
  const t = green(); t.integrity = { status: 'truncated', brokenAt: null }; const rt = R(t); assert.deepEqual([rt.codeVerified, rt.deliveryReady], [false, false]);
});
test('re-checked files: a changed or missing artifact -> unverified; a changed declared document -> stale', () => {
  let inp = green(); inp.fileChecks = { 'out/build': 'd'.repeat(64) }; assert.equal(gateOf(R(inp), 'build').status, 'PASS');
  inp = green(); inp.fileChecks = { 'out/build': '0'.repeat(64) }; assert.equal(gateOf(R(inp), 'build').reason, 'artifact-changed');
  inp = green(); inp.fileChecks = { 'out/package': null }; assert.equal(gateOf(R(inp), 'package').reason, 'artifact-missing');
  inp = green(); inp.fileChecks = { 'docs/requirements.md': '0'.repeat(64) }; assert.deepEqual([gateOf(R(inp), 'requirements').status, gateOf(R(inp), 'requirements').reason], ['STALE', 'document-changed']);
  inp = green(); inp.fileChecks = { 'docs/requirements.md': null }; assert.equal(gateOf(R(inp), 'requirements').reason, 'artifact-missing');
  assert.deepEqual(F.fileRefsOf(green().records).sort(), ['docs/architecture.md', 'docs/docs.md', 'docs/requirements.md', 'out/build', 'out/checksums'.replace('checksums', 'package'), 'out/package'].filter((v, i, a) => a.indexOf(v) === i).sort());
});
test('owner N/A of a mandatory gate counts only from the dashboard writer; the same record from the CLI writer is ignored', () => {
  let inp = green(); inp.records = inp.records.filter((r) => r.gate !== 'docs'); assert.equal(gateOf(R(inp), 'docs').status, 'MISSING');
  const owner = rec('docs', { evidenceType: 'manual-owner', writer: 'dashboard-post', verdict: 'NA', reason: 'no docs needed for a prototype', revStart: null, revEnd: null });
  inp.records.push(owner); let g = gateOf(R(inp), 'docs'); assert.deepEqual([g.status, g.reason, g.via], ['NA', 'no docs needed for a prototype', 'owner']); assert.equal(R(inp).codeVerified, true); assert.equal(R(inp).counts.mandatory, 9);
  inp.records[inp.records.length - 1] = { ...owner, writer: 'gate-set' }; assert.equal(gateOf(R(inp), 'docs').status, 'MISSING');
  inp.records[inp.records.length - 1] = { ...owner, reason: undefined }; assert.equal(gateOf(R(inp), 'docs').status, 'MISSING', 'N/A needs a reason');
});
test('signing: BLOCKED(signing) until an owner GUI approval; it never blocks the unsigned handover (optional)', () => {
  const inp = green(); assert.equal(gateOf(R(inp), 'signing').reason, 'signing'); assert.equal(R(inp).deliveryReady, true);
  inp.approvals.push(appr('signing')); assert.equal(gateOf(R(inp), 'signing').status, 'PASS');
  const chat = green(); chat.approvals.push({ ...appr('signing'), decidedVia: 'chat' }); assert.equal(gateOf(R(chat), 'signing').status, 'BLOCKED');
});
test('open issues of severity high block the handover label when they are tracked', () => {
  const inp = green(); inp.openIssues = [{ severity: 'low' }]; assert.equal(R(inp).deliveryReady, true); inp.openIssues = [{ severity: 'high' }]; const r = R(inp); assert.equal(r.deliveryReady, false); assert.equal(r.codeVerified, true); assert.deepEqual(r.openIssues, { count: 1, high: 1, known: true });
  assert.equal(R(green()).openIssues.known, false);
});

// ------------------------------------------------------------ writers with a real store
let n = 0;
function product(o = {}) {
  const root = join(HOME, 'work', 'f' + ++n); mkdirSync(join(root, 'docs'), { recursive: true }); writeFileSync(join(root, 'docs', 'REQ.md'), '# requirements\n'); writeFileSync(join(root, 'App.kt'), 'class A\n');
  return S.productInit({ name: 'F' + n, root, targets: ['android'], level: 'L2', ...o }).product;
}
const code = (fn) => { try { fn(); return null; } catch (e) { return e.code || e.message; } };
test('gate set: the evidence-type -> writer matrix refuses every other type/writer combination', () => {
  const p = product(); const set = (gate, verdict, o) => F.gateSet(p.id, { gate, verdict, ...o });
  for (const type of ['local-build', 'local-run', 'cross-build', 'adhoc']) assert.equal(code(() => set('build', 'PASS', { type })), 'GATE_EXEC_ONLY', type);
  assert.equal(code(() => set('build', 'PASS', { type: 'ci' })), 'GATE_CI_NOT_AVAILABLE'); assert.equal(code(() => set('visual-qa', 'PASS', { type: 'manual-owner' })), 'GATE_OWNER_ONLY'); assert.equal(code(() => set('environment', 'PASS', { type: 'env-probe' })), 'GATE_ENV_ONLY');
  assert.equal(code(() => set('build', 'PASS', { type: 'agent-review', note: 'a long enough review note' })), 'GATE_TYPE_MISMATCH'); assert.equal(code(() => set('build', 'PASS', { type: 'declared', ref: 'docs/REQ.md' })), 'GATE_TYPE_MISMATCH');
  assert.equal(code(() => set('requirements', 'PASS', { type: 'agent-review', note: 'a long enough review note' })), 'GATE_TYPE_MISMATCH');
  assert.equal(code(() => set('code-review', 'PASS', { type: 'declared', ref: 'docs/REQ.md' })), 'GATE_TYPE_MISMATCH'); assert.equal(code(() => set('code-review', 'PASS', {})), 'GATE_TYPE_REQUIRED'); assert.equal(code(() => set('code-review', 'PASS', { type: 'nonsense' })), 'GATE_BAD_TYPE');
  assert.equal(code(() => set('nope', 'PASS', { type: 'declared' })), 'UNKNOWN_GATE'); assert.equal(code(() => set('code-review', 'MAYBE', { type: 'agent-review' })), 'GATE_BAD_VERDICT'); assert.equal(code(() => set('code-review', 'BLOCKED', { type: 'agent-review', note: 'a long enough review note' })), 'GATE_BAD_VERDICT');
  assert.equal(code(() => set('code-review', 'PASS', { type: 'agent-review', note: 'ok' })), 'GATE_NOTE_REQUIRED', 'a review needs a summary');
  assert.equal(code(() => set('requirements', 'PASS', { type: 'declared' })), 'GATE_REF_REQUIRED'); assert.equal(code(() => set('requirements', 'PASS', { type: 'declared', ref: 'docs/missing.md' })), 'GATE_BAD_REF'); assert.equal(code(() => set('requirements', 'PASS', { type: 'declared', ref: '../outside' })), 'INVALID_PRODUCT_PATH');
  assert.equal(S.readRecords(p.id, { type: 'gate' }).records.length, 0, 'nothing was written by any refused call');
  assert.equal(code(() => set('code-review', 'PASS', { type: 'agent-review', note: 'reviewed the diff, no blockers' })), null);
  const d = set('requirements', 'PASS', { type: 'declared', ref: 'docs/REQ.md', claimedBy: 'business-analyst' }); const stored = S.readRecords(p.id, { type: 'gate' }).records.find((r) => r.recId === d.recId);
  assert.deepEqual([stored.writer, stored.evidenceType, stored.claimedBy], ['gate-set', 'declared', 'business-analyst']); assert.equal(stored.artifacts[0].path, 'docs/REQ.md'); assert.match(stored.artifacts[0].sha256, /^[a-f0-9]{64}$/); assert.match(stored.revEnd, /^[a-f0-9]{64}$/); assert.equal(stored.nonceHash, S.nonceHash(d.nonce));
  assert.equal(code(() => set('build', 'PASS', { type: 'simulation', note: 'simulated' })), null, 'a simulation is allowed anywhere but satisfies nothing');
  const sim = S.readRecords(p.id, { type: 'gate' }).records.pop(); assert.equal(S.isWriterAllowed(sim.evidenceType, sim.writer, 'build'), false);
});
test('gate set: a declared reference must be a regular file inside the product (symlinks refused)', { skip: IS_WIN }, () => {
  const p = product(); const out = join(HOME, 'outside.txt'); writeFileSync(out, 'secret'); symlinkSync(out, join(p.root, 'docs', 'link.md'));
  assert.equal(code(() => F.gateSet(p.id, { gate: 'docs', verdict: 'PASS', type: 'declared', ref: 'docs/link.md' })), 'GATE_BAD_REF'); assert.equal(code(() => F.gateSet(p.id, { gate: 'docs', verdict: 'PASS', type: 'declared', ref: 'docs' })), 'GATE_BAD_REF');
  writeFileSync(join(p.root, 'docs', 'empty.md'), ''); assert.equal(code(() => F.gateSet(p.id, { gate: 'docs', verdict: 'PASS', type: 'declared', ref: 'docs/empty.md' })), 'GATE_BAD_REF');
});
test('gate set: N/A needs a reason; a mandatory gate can be N/A only through the owner (GUI) writer; non-applicable gates may carry an informational N/A', () => {
  const p = product(); assert.equal(code(() => F.gateSet(p.id, { gate: 'docs', verdict: 'NA' })), 'GATE_REASON_REQUIRED'); assert.equal(code(() => F.gateSet(p.id, { gate: 'docs', verdict: 'NA', reason: 'no docs' })), 'GATE_NA_NEEDS_OWNER');
  assert.equal(code(() => F.gateSet(p.id, { gate: 'sbom', verdict: 'NA', reason: 'later' })), null, 'sbom is N/A at L2 anyway (informational record)');
  assert.equal(code(() => F.gateSet(p.id, { gate: 'visual-qa', verdict: 'NA', reason: 'no UI in this product' })), null);
  const l3 = product({ level: 'L3' }); assert.equal(code(() => F.gateSet(l3.id, { gate: 'sbom', verdict: 'NA', reason: 'later' })), 'GATE_NA_NEEDS_OWNER');
  // owner writer
  assert.equal(code(() => F.ownerDecide(p.id, { gate: 'docs', reason: 'prototype' }, { channel: 'chat' })), 'GATE_OWNER_ONLY'); assert.equal(code(() => F.ownerDecide(p.id, { gate: 'docs', reason: 'prototype' })), 'GATE_OWNER_ONLY');
  assert.equal(code(() => F.ownerDecide(p.id, { gate: 'docs', reason: '' }, { channel: 'gui' })), 'GATE_REASON_REQUIRED'); assert.equal(code(() => F.ownerDecide(p.id, { gate: 'docs', verdict: 'PASS', reason: 'x' }, { channel: 'gui' })), 'GATE_BAD_VERDICT');
  assert.equal(code(() => F.ownerDecide(l3.id, { gate: 'sbom', reason: 'skip' }, { channel: 'gui' })), 'GATE_NA_NEEDS_OWNER', 'no N/A shortcut for the P2 tool gates');
  const r = F.ownerDecide(p.id, { gate: 'docs', reason: 'prototype, owner decided', approvalId: 'A-1' }, { channel: 'gui' }); assert.ok(r.recId);
  const { records, integrity } = S.readRecords(p.id); const rd = F.readiness({ product: S.requireProduct(p.id), integrity, records, rev: 'r'.repeat(64) }); const g = gateOf(rd, 'docs'); assert.deepEqual([g.status, g.via], ['NA', 'owner']);
});
test('recordEnvironment: PASS when every required tool was found, BLOCKED with missing[] otherwise', () => {
  const p = product(); const ok = { host: 'darwin', ok: true, results: [{ id: 'java', found: true, version: '17' }], missing: [] };
  F.recordEnvironment(p.id, { ...ok, ok: false, missing: [{ id: 'gradle' }], results: [{ id: 'gradle', found: false }] });
  let { records, integrity } = S.readRecords(p.id); let rd = F.readiness({ product: S.requireProduct(p.id), integrity, records, rev: 'r'.repeat(64) }); let g = gateOf(rd, 'environment'); assert.deepEqual([g.status, g.missing], ['BLOCKED', ['gradle']]);
  F.recordEnvironment(p.id, ok); ({ records, integrity } = S.readRecords(p.id)); rd = F.readiness({ product: S.requireProduct(p.id), integrity, records, rev: 'r'.repeat(64) }); assert.equal(gateOf(rd, 'environment').status, 'PASS');
});

// ------------------------------------------------------------ CLI
test('CLI gate set / list: refusals exit 1 with a text, success prints RECORD; the attestation line is the last line', () => {
  const p = product();
  let r = cli(['gate', 'set', 'build', 'PASS', '--product', p.id, '--type', 'local-build']); assert.equal(r.code, 1); assert.match(r.err, /house\.mjs exec/);
  r = cli(['gate', 'set', 'visual-qa', 'PASS', '--product', p.id, '--type', 'manual-owner']); assert.equal(r.code, 1); assert.match(r.err, /Control Center/);
  r = cli(['gate', 'set', 'build', 'PASS', '--product', p.id, '--type', 'ci']); assert.equal(r.code, 1); assert.match(r.err, /P2/);
  r = cli(['gate', 'set', 'docs', 'NA', '--product', p.id, '--reason', 'x']); assert.equal(r.code, 1); assert.match(r.err, /Control Center/);
  r = cli(['gate', 'set', 'requirements', 'PASS', '--product', p.id, '--type', 'declared', '--ref', 'docs/REQ.md', '--claimed-by', 'business-analyst']); assert.equal(r.code, 0, r.err); assert.match(r.out.trim().split('\n').pop(), /^RECORD R-\d{8}-[0-9a-f]{8} [0-9a-f]{32}$/);
  r = cli(['gate', 'set']); assert.equal(r.code, 2); r = cli(['gate', 'bogus', '--product', p.id]); assert.equal(r.code, 2);
  const l = cli(['gate', 'list', '--product', p.id, '--json']); assert.equal(l.code, 0); const rows = JSON.parse(l.out); assert.equal(rows.find((x) => x.gate === 'requirements').verdict, 'PASS'); assert.equal(rows.find((x) => x.gate === 'sbom').state, 'na');
  assert.match(cli(['gate', 'list', '--product', p.id]).out, /requirements +mandatory +PASS \(declared/);
});
test('CLI env: only catalog probes, nothing installed, missing tools give hints with TO VERIFY, the environment gate is BLOCKED', { skip: IS_WIN }, () => {
  const p = product(); const empty = join(HOME, 'emptybin'); mkdirSync(empty, { recursive: true });
  const r = cli(['env', '--product', p.id], { PATH: empty }); assert.equal(r.code, 1, r.out + r.err); assert.match(r.out, /MISSING +java/); assert.match(r.out, /TO VERIFY/); assert.match(r.out, /BLOCKED: 4 required tool\(s\) missing/); assert.match(r.out, /RECORD R-/);
  const env = JSON.parse(readFileSync(join(S.productDir(p.id), 'environment.json'), 'utf8')); assert.equal(env.ok, false); assert.deepEqual(env.missing.map((m) => m.id).sort(), ['adb', 'gradle', 'java', 'sdkmanager']);
  const rec = S.readRecords(p.id, { type: 'gate' }).records.pop(); assert.deepEqual([rec.gate, rec.verdict, rec.writer, rec.evidenceType], ['environment', 'BLOCKED', 'env-probe', 'env-probe']); assert.deepEqual(rec.missing.sort(), ['adb', 'gradle', 'java', 'sdkmanager']);
  const j = cli(['env', '--product', p.id, '--json', '--no-record'], { PATH: empty }); assert.equal(j.code, 1); assert.equal(JSON.parse(j.out).ok, false);
  assert.equal(S.readRecords(p.id, { type: 'gate' }).records.length, 1, '--no-record writes nothing');
  assert.equal(cli(['env']).code, 2);
  // with a (fake) complete toolchain the gate becomes PASS
  const bin = join(HOME, 'fullbin'); mkdirSync(bin, { recursive: true }); for (const [name, out] of [['java', 'openjdk version "17.0.9"'], ['sdkmanager', '12.0'], ['adb', 'Android Debug Bridge version 1.0.41'], ['gradle', 'Gradle 8.7']]) { writeFileSync(join(bin, name), `#!/bin/sh\necho '${out}' >&2\necho '${out}'\n`); chmodSync(join(bin, name), 0o755); }
  // PATH entries under the temp dir are skipped by design, so this only proves that the skip is applied
  const t = cli(['env', '--product', p.id, '--no-record'], { PATH: bin }); assert.equal(t.code, tmpUnder(bin) ? 1 : 0);
});
const tmpUnder = (d) => { const tmp = require_tmp(); return d.startsWith(tmp); };
import { tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';
const require_tmp = () => { try { return realpathSync(tmpdir()); } catch { return tmpdir(); } };
test('CLI readiness: JSON shape, exit 1 until ready, readiness.json (DERIVED) is written and exported with the summary', () => {
  const p = product(); F.gateSet(p.id, { gate: 'requirements', verdict: 'PASS', type: 'declared', ref: 'docs/REQ.md' });
  const r = cli(['readiness', '--product', p.id, '--json']); assert.equal(r.code, 1, r.err); const j = JSON.parse(r.out);
  assert.deepEqual(Object.keys(j).slice(0, 4), ['schema', 'productId', 'derived', 'rev']); assert.equal(j.derived, true); assert.equal(j.deliveryReady, false); assert.equal(j.codeVerified, false); assert.equal(typeof j.score, 'number'); assert.equal(gateOf(j, 'requirements').status, 'PASS'); assert.equal(gateOf(j, 'build').status, 'MISSING');
  assert.ok(Array.isArray(j.blockers) && j.blockers.length > 0); assert.match(j.rev, /^[a-f0-9]{64}$/); assert.equal(j.integrity.status, 'ok'); assert.ok(j.notes.includes('plan-not-locked'));
  const file = JSON.parse(readFileSync(join(S.productDir(p.id), 'readiness.json'), 'utf8')); assert.equal(file.productId, p.id); assert.ok(file.generatedAt);
  const t = cli(['readiness', '--product', p.id]); assert.equal(t.code, 1); assert.match(t.out, /NO +code verified/); assert.match(t.out, /NO +ready for handover/); assert.match(t.out, /requirements +PASS/); assert.match(t.out, /build +MISSING/);
  assert.equal(cli(['readiness']).code, 2);
  const sk = cli(['readiness', '--product', p.id], { }); void sk;
  S.exportSummary(p.id); const exp = JSON.parse(readFileSync(join(p.root, '.ai-house', 'readiness.json'), 'utf8')); assert.equal(exp.deliveryReady, false); assert.ok(exp.exportedAt);
  const noLevel = S.productInit({ name: 'NoLevel', root: (() => { const d = join(HOME, 'work', 'nl'); mkdirSync(d, { recursive: true }); return d; })() }).product; const nl = cli(['readiness', '--product', noLevel.id]); assert.equal(nl.code, 1); assert.match(nl.out, /no level/);
});
test('CLI product lock stores the build-definition hash + files (used by exec and readiness)', () => {
  const p = product(); writeFileSync(join(p.root, 'settings.gradle'), 'include ":app"\n'); mkdirSync(join(p.root, 'app'), { recursive: true }); writeFileSync(join(p.root, 'app', 'build.gradle'), 'plugins {}\n');
  const cmds = { build: { argv: CMD.build, standard: true }, 'unit-tests': { argv: CMD['unit-tests'], standard: true }, package: { argv: CMD.package, standard: true } }; S.setCommandsProposed(p.id, cmds);
  const pr = S.requireProduct(p.id); const a = M.approvalRequest({ kind: 'plan', title: 'plan', reason: 'r', subject: { productId: p.id, commandsHash: S.hashCommands(pr.commandsProposed), planHash: S.hashPlan(pr) } });
  M.approvalDecide(a.id, 'APPROVED', '', 'owner', { via: 'gui' });
  const r = cli(['product', 'lock', p.id, '--approval', a.id]); assert.equal(r.code, 0, r.err + r.out); const locked = S.requireProduct(p.id);
  assert.match(locked.buildDefHash, /^[a-f0-9]{64}$/); assert.deepEqual(locked.buildDefFiles, ['app/build.gradle', 'settings.gradle']); assert.equal(locked.buildDefHash, X.currentBuildDef(locked).hash); assert.equal(X.buildDefChanges(locked).ok, true);
  assert.ok(locked.planLocked && locked.planLocked.level === 'L2');
});

// ---------------------------------------------------------------- fix cycle (CR-1, CR-4, CR-6, CR-7, CR-13, CR-14, S-F2, S-F8, S-F9, S-F11)
test('CR-1 the files readiness re-checks are those of the JUDGED record: an adhoc run on the same gate cannot shadow the real build, and a path nobody re-checked is UNVERIFIED', () => {
  const inp = green(); const real = inp.records.find((r) => r.gate === 'build');
  inp.records.push(rec('build', { evidenceType: 'adhoc', writer: 'exec-runner', artifacts: [{ path: 'other/adhoc.bin', sha256: '1'.repeat(64), bytes: 1 }], argvHash: 'x' }));
  assert.ok(!F.fileRefsOf(inp.records).includes('other/adhoc.bin'), 'the adhoc record is not judged, so it is not re-checked'); assert.ok(F.fileRefsOf(inp.records).includes('out/build'));
  assert.equal(F.chosenRecords(inp.records).find((r) => r.gate === 'build').recId, real.recId);
  // the build output was deleted: the gatherer reports null for the judged path -> UNVERIFIED (not "skipped")
  inp.fileChecks = Object.fromEntries(F.fileRefsOf(inp.records).map((x) => [x, null])); assert.equal(gateOf(R(inp), 'build').reason, 'artifact-missing');
  // a gatherer that forgot a path of the judged record -> UNVERIFIED artifact-not-rechecked, never a silent pass
  const part = green(); part.fileChecks = { 'docs/requirements.md': 'e'.repeat(64) }; assert.deepEqual([gateOf(R(part), 'build').status, gateOf(R(part), 'build').reason], ['UNVERIFIED', 'artifact-not-rechecked']);
  const all = green(); all.fileChecks = Object.fromEntries(F.fileRefsOf(all.records).map((x) => [x, (all.records.flatMap((r) => r.artifacts || []).find((a) => a.path === x) || {}).sha256 || null])); assert.equal(gateOf(R(all), 'build').status, 'PASS');
});
test('CR-4 a record made in another rev mode (git vs walk) is "rev-mode-changed", not simply stale', () => {
  const inp = green(); inp.records = inp.records.map((r) => (r.gate === 'build' ? { ...r, revMode: 'git', revModeStart: 'git' } : r)); inp.revMode = 'git'; assert.equal(gateOf(R(inp), 'build').status, 'PASS');
  inp.revMode = 'walk'; let g = gateOf(R(inp), 'build'); assert.deepEqual([g.status, g.reason], ['STALE', 'rev-mode-changed']);
  inp.revMode = 'git'; inp.records = inp.records.map((r) => (r.gate === 'build' ? { ...r, revModeStart: 'walk' } : r)); g = gateOf(R(inp), 'build'); assert.equal(g.reason, 'rev-mode-changed');
  const old = green(); old.revMode = 'walk'; assert.equal(gateOf(R(old), 'build').status, 'PASS', 'records without a mode (older) are not affected');
});
test('S-F2 unattested build / unit-tests records: the independent review stays valid but carries the warning "builder-unknown" (DERIVED); an attested builder = the reviewer still fails', () => {
  const inp = green(); const r = R(inp); const cr = gateOf(r, 'code-review'); assert.equal(cr.status, 'PASS'); assert.deepEqual(cr.warnings, ['builder-unknown']); assert.ok(r.notes.includes('builder-unknown'));
  const known = green(); for (const g of ['build', 'unit-tests']) { const b = known.records.find((x) => x.gate === g); known.attestations.push(att(b, 'android-developer', { tool_use_id: 'toolu_b' + g })); }
  const rk = R(known); assert.equal(gateOf(rk, 'code-review').warnings, undefined); assert.ok(!rk.notes.includes('builder-unknown'));
  const same = green(); for (const g of ['build', 'unit-tests']) { const b = same.records.find((x) => x.gate === g); same.attestations.push(att(b, 'code-reviewer', { tool_use_id: 'toolu_s' + g })); }
  assert.equal(gateOf(R(same), 'code-review').reason, 'not-independent');
});
test('S-F9 a release / acceptance approval cannot be tied to a version that is too large to fingerprint (UNVERIFIED rev-too-large)', () => {
  const inp = green(); inp.rev = 'too-large'; inp.approvals = [appr('release', { subject: { rev: 'too-large' } })]; let g = gateOf(R(inp), 'release'); assert.deepEqual([g.status, g.reason], ['UNVERIFIED', 'rev-too-large']); assert.equal(R(inp).deliveryReady, false);
  const ui = green(); ui.product = prod({ ui: true }); ui.rev = 'too-large'; ui.approvals = [appr('acceptance', { subject: { rev: 'too-large' } })]; g = gateOf(R(ui), 'visual-qa'); assert.deepEqual([g.status, g.reason], ['UNVERIFIED', 'rev-too-large']);
});
test('CR-7 attestations are looked up by record id across ALL monthly event files (an old PASS is still attested), not only the newest three', () => {
  const dir = join(HOME, 'events-cr7'); mkdirSync(dir, { recursive: true });
  const line = (id, ts) => JSON.stringify({ type: 'factory.attested', recId: id, nonceHash: 'n'.repeat(64), ts, agent_type: 'code-reviewer', tool_use_id: 't1', shadowed: false });
  writeFileSync(join(dir, '2026-03.jsonl'), line('R-OLD', '2026-03-02T10:00:00Z') + '\n' + line('R-OTHER', '2026-03-02T10:00:00Z') + '\n'); writeFileSync(join(dir, '2026-12.jsonl'), line('R-NEW', '2026-12-01T10:00:00Z') + '\n');
  for (const m of ['2026-09', '2026-10', '2026-11']) writeFileSync(join(dir, m + '.jsonl'), '');
  assert.deepEqual(F.readAttestations({ eventsDir: dir }).map((a) => a.recId), ['R-NEW'], 'default: the newest three months only');
  assert.deepEqual(F.readAttestations({ eventsDir: dir, recIds: ['R-OLD', 'R-NEW'] }).map((a) => a.recId).sort(), ['R-NEW', 'R-OLD'], 'by record id: all months, only the asked ids');
  const recs = green().records; assert.deepEqual(F.attestationIdsOf(recs).sort(), F.chosenRecords(recs).map((r) => r.recId).sort());
});
test('CR-6 a product with nothing to probe gets environment BLOCKED(no-probes-for-target), never PASS', () => {
  const p = S.productInit({ name: 'NoProbe', root: (() => { const d = join(HOME, 'work', 'np'); mkdirSync(d, { recursive: true }); return d; })(), targets: ['ios'], level: 'L2' }).product;
  const r = cli(['env', '--product', p.id]); assert.equal(r.code, 1, r.out + r.err); assert.match(r.out, /BLOCKED/);
  const env = S.readRecords(p.id, { type: 'gate' }).records.find((x) => x.gate === 'environment'); assert.equal(env.verdict, 'BLOCKED'); assert.equal(env.reason, 'no-probes-for-target');
  const inp = green(); inp.records = inp.records.map((x) => (x.gate === 'environment' ? { ...x, verdict: 'BLOCKED', reason: 'no-probes-for-target', missing: [] } : x)); assert.equal(gateOf(R(inp), 'environment').status, 'BLOCKED');
  const direct = F.recordEnvironment(p.id, { host: 'x', ok: true, results: [], missing: [] }); assert.equal(S.readRecords(p.id, { type: 'gate' }).records.find((x) => x.recId === direct.recId).verdict, 'BLOCKED');
});
test('CR-13 every reason readiness / exec can print has a text in English and Slovak; texts with a detail variable get it', () => {
  const en = JSON.parse(readFileSync(join(REPO, 'ai-house/lib/messages/factory.en.json'), 'utf8')); const sk = JSON.parse(readFileSync(join(REPO, 'ai-house/lib/messages/factory.sk.json'), 'utf8'));
  const src = ['factory.mjs', 'exec-runner.mjs', 'factory-exec-cli.mjs'].map((f) => readFileSync(join(REPO, 'ai-house/lib', f), 'utf8')).join('\n');
  const reasons = new Set(); for (const m of src.matchAll(/reason: '([a-z][a-z-]+)'/g)) reasons.add(m[1]); for (const m of src.matchAll(/reason = [^;]*?'([a-z][a-z-]+)'/g)) reasons.add(m[1]);
  for (const x of ['blocked', 'fail', 'rev-mode-changed', 'artifact-not-rechecked', 'no-probes-for-target', 'level-too-small', 'not-at-this-level', 'not-ui', 'no-auth-data-pii', 'owner-signing-approved', 'warn-builder-unknown', 'no-report']) reasons.add(x);
  const missing = [...reasons].filter((x) => !(('factory.why.' + x) in en) || !(('factory.why.' + x) in sk)); assert.deepEqual(missing, []);
  for (const k of ['factory.exec.warn.orphan-output-holder', 'factory.readiness.note.builder-unknown', 'factory.relock.ok', 'factory.env.noprobes']) assert.ok(k in en && k in sk, k);
  assert.match(en['factory.why.no-report'], /\{detail\}/);
  const p = product(); const out = cli(['gate', 'list', '--product', p.id]); assert.equal(out.code, 0);
});
test('CR-14 gate set / gate list use the LOCKED plan for applicability (not the product fields that may have changed since)', () => {
  const p = product({ level: 'L3' }); const f = join(S.productDir(p.id), 'product.json'); const j = JSON.parse(readFileSync(f, 'utf8')); j.planLocked = { ...S.planInputsOf(j), ui: true, planHash: S.hashPlan({ ...j, ui: true }) }; j.ui = false; j.commandsLocked = null; S.writeAtomic(f, j);
  assert.equal(code(() => F.gateSet(p.id, { gate: 'design-review', verdict: 'NA', reason: 'no design needed' })), 'GATE_NA_NEEDS_OWNER', 'under the locked plan (ui) design-review is mandatory');
  const rows = JSON.parse(cli(['gate', 'list', '--product', p.id, '--json']).out); assert.equal(rows.find((x) => x.gate === 'design-review').state, 'mandatory');
});
test('S-F8 a --ref whose folder is a symlink leading outside the product is refused (realpath must stay inside the product)', { skip: IS_WIN }, () => {
  const p = product(); const outside = join(HOME, 'outside-dir'); mkdirSync(outside, { recursive: true }); writeFileSync(join(outside, 'x.md'), '# x\n'); symlinkSync(outside, join(p.root, 'docs', 'linkdir'));
  assert.equal(code(() => F.gateSet(p.id, { gate: 'docs', verdict: 'PASS', type: 'declared', ref: 'docs/linkdir/x.md' })), 'GATE_BAD_REF');
  assert.equal(code(() => F.gateSet(p.id, { gate: 'requirements', verdict: 'PASS', type: 'declared', ref: 'docs/REQ.md' })), null);
});
test('S-F11 export marks the readiness it copies as stale when the product changed since it was computed', () => {
  const p = product(); cli(['readiness', '--product', p.id]); S.exportSummary(p.id);
  let exp = JSON.parse(readFileSync(join(p.root, '.ai-house', 'readiness.json'), 'utf8')); assert.notEqual(exp.stale, true);
  writeFileSync(join(p.root, 'App.kt'), 'class Changed\n'); S.exportSummary(p.id);
  exp = JSON.parse(readFileSync(join(p.root, '.ai-house', 'readiness.json'), 'utf8')); assert.equal(exp.stale, true); assert.equal(exp.deliveryReady, false); assert.equal(exp.codeVerified, false); assert.match(exp.staleReason, /rev/);
});

test('CR L-2 an UNVERIFIED reason (missing artifact) wins over rev-mode-changed', () => {
  const inp = green(); inp.records = inp.records.map((r) => (r.gate === 'build' ? { ...r, revMode: 'git', revModeStart: 'git' } : r)); inp.revMode = 'walk';
  inp.fileChecks = Object.fromEntries(F.fileRefsOf(inp.records).map((x) => [x, null])); const g = gateOf(R(inp), 'build'); assert.deepEqual([g.status, g.reason], ['UNVERIFIED', 'artifact-missing']);
  inp.fileChecks = null; assert.equal(gateOf(R(inp), 'build').reason, 'rev-mode-changed');
});
test('CR L-3 readAttestations with an empty recIds list returns nothing (not the newest months)', () => {
  const dir = join(HOME, 'events-l3'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '2026-12.jsonl'), JSON.stringify({ type: 'factory.attested', recId: 'R-X', nonceHash: 'n'.repeat(64), ts: '2026-12-01T10:00:00Z', agent_type: 'a', tool_use_id: 't' }) + '\n');
  assert.deepEqual(F.readAttestations({ eventsDir: dir, recIds: [] }), []); assert.equal(F.readAttestations({ eventsDir: dir }).length, 1);
});
