// DQS, design analysis, the 3 gates and the Design DoD (Extension 5, E1-1). Pure: no store, no disk besides the profile JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../ai-house/lib/design-score.mjs';

const ok = (rec) => ({ agent_type: rec.claimedBy, shadowed: false });
let seq = 0;
const rec = (type, o = {}) => ({ valid: true, recId: 'R-' + ++seq, seq, ts: new Date(1e12 + seq * 1000).toISOString(), type, ...o });
const checks = (cat, list) => rec('a11y.run', { checks: list.map(([id, status]) => ({ id, category: cat, status })) });
const A = (records, extra = {}) => D.analyzeDesign({ product: { id: 'prd-00000001' }, records, previews: [], approvals: [], attest: ok, rev: 'r1', ...extra });

test('DQS: weights of every profile sum to 100; default is 25/20/15/15/10/10/5', () => {
  const P = D.loadProfiles(); for (const [n, w] of Object.entries(P.profiles)) assert.equal(Object.values(w).reduce((a, b) => a + b, 0), 100, n);
  assert.deepEqual(P.profiles.default, { usability: 25, visual: 20, consistency: 15, a11y: 15, platform: 10, responsive: 10, interaction: 5 });
});
test('DQS: measured only, coverage and the incomplete label under 60 %', () => {
  const q = D.computeDqs({ measured: { a11y: { passed: 3, failed: 1 }, consistency: { passed: 2, failed: 0 } } });
  assert.equal(q.categories.a11y.measured.value, 75); assert.equal(q.measured.coverage, 30); // 15 + 15 of 100
  assert.equal(q.measured.value, 87.5); assert.equal(q.blended.complete, false); assert.equal(q.blended.value, null); assert.equal(q.meetsThreshold, null);
});
test('DQS: blended = mean(m, a) per category; complete at >= 60 % coverage; threshold', () => {
  const assessed = { usability: { rating: 5, evidence: [{ ref: 'a.css:1', kind: 'text' }] }, visual: { rating: 5, evidence: [{ ref: 'a', kind: 'text' }], vision: true }, consistency: { rating: 3, evidence: [{ ref: 'a', kind: 'text' }], vision: true } };
  const q = D.computeDqs({ measured: { consistency: { passed: 1, failed: 0 }, a11y: { passed: 1, failed: 0 } }, assessed });
  assert.equal(q.categories.consistency.score, 75); // (100 + 50) / 2
  assert.equal(q.blended.coverage, 75); assert.equal(q.blended.complete, true);
  assert.equal(q.blended.value, 95); // (25*100 + 20*100 + 15*75 + 15*100) / 75
  assert.equal(q.meetsThreshold, true); assert.equal(D.computeDqs({ measured: { consistency: { passed: 1, failed: 0 }, a11y: { passed: 1, failed: 0 } }, assessed, threshold: 99 }).meetsThreshold, false);
});
test('DQS: vision rule (SEC-M1) - visual categories need vision === true whatever the evidence kind; non-visual categories do not', () => {
  const ev = (kind) => [{ ref: 'p-001', kind }];
  const no = D.computeDqs({ assessed: { visual: { rating: 5, evidence: ev('png'), vision: false }, platform: { rating: 4, evidence: ev('png'), vision: 'unknown' }, usability: { rating: 5, evidence: ev('png'), vision: false } } });
  assert.equal(no.categories.visual.assessed.value, null); assert.equal(no.categories.visual.assessed.reason, 'no-vision'); assert.equal(no.categories.platform.assessed.value, null);
  assert.equal(no.categories.usability.assessed.value, 100); // usability is not a visual category
  assert.equal(D.computeDqs({ assessed: { visual: { rating: 5, evidence: ev('text'), vision: false } } }).categories.visual.assessed.value, null, 'text evidence does not rescue a visual rating without vision');
  assert.equal(D.computeDqs({ assessed: { consistency: { rating: 5, evidence: ev('text'), vision: 'unknown' } } }).categories.consistency.assessed.reason, 'no-vision');
  assert.equal(D.computeDqs({ assessed: { visual: { rating: 1, evidence: ev('png'), vision: true } } }).categories.visual.assessed.value, 0);
});
test('DQS is deterministic and profile weights apply', () => {
  const i = { profile: 'consumer', measured: { visual: { passed: 1, failed: 1 }, usability: { passed: 1, failed: 0 } } };
  assert.deepEqual(D.computeDqs(i), D.computeDqs(JSON.parse(JSON.stringify(i))));
  assert.equal(D.computeDqs(i).weights.visual, 30); assert.equal(D.computeDqs({ profile: 'nope' }).profile, 'default');
});

test('analysis: findings are open until an ATTESTED assessor resolves them with a newer record', () => {
  const f = rec('design.finding', { findingId: 'F-aaaaaaaa', severity: 'critical', category: 'usability', kind: 'ux', screen: 's', claimedBy: 'qa-tester', evidence: { recId: 'R-0' } });
  const bad = rec('design.finding.resolved', { findingId: 'F-aaaaaaaa', evidence: { recId: 'R-9' }, claimedBy: 'ui-designer' });
  assert.equal(A([f, bad]).open.length, 1); // the author is not an assessor
  const chk = checks('a11y', [['img-alt', 'pass']]);
  const good = rec('design.finding.resolved', { findingId: 'F-aaaaaaaa', evidence: { recId: chk.recId }, claimedBy: 'design-director' });
  assert.equal(A([f, chk, good]).open.length, 0);
  assert.equal(D.analyzeDesign({ product: {}, records: [f, chk, good], attest: () => null }).open.length, 1); // unattested resolution does not count
});
test('assessments count only when attested; latest rating per category wins', () => {
  const a1 = rec('design.assessment', { mode: 'assessment', claimedBy: 'design-director', vision: true, ratings: { usability: { rating: 2, evidence: [{ ref: 'x', kind: 'text' }] } } });
  const a2 = rec('design.assessment', { mode: 'assessment', claimedBy: 'qa-tester', vision: false, ratings: { usability: { rating: 4, evidence: [{ ref: 'x', kind: 'text' }] } } });
  assert.equal(A([a1, a2]).assessed.usability.rating, 4);
  assert.deepEqual(Object.keys(D.analyzeDesign({ product: {}, records: [a1], attest: () => null }).assessed), []);
  assert.deepEqual(Object.keys(D.analyzeDesign({ product: {}, records: [a1], attest: () => ({ agent_type: 'ui-designer' }) }).assessed), []);
});

test('gate accessibility: FAIL on a failed check, BLOCKED while browser checks did not run, PASS only with all required', () => {
  const ctx = { level: 'L2', state: 'mandatory' };
  const req = D.loadProfiles().a11yRequiredChecks;
  assert.equal(D.designGateRow('accessibility', A([]), ctx).status, 'BLOCKED');
  const stat = checks('a11y', [['contrast-pairs', 'pass'], ['img-alt', 'pass'], ['input-labels', 'pass']]);
  const r = D.designGateRow('accessibility', A([stat]), ctx); assert.equal(r.status, 'BLOCKED'); assert.equal(r.reason, 'a11y-browser-checks-not-run'); assert.match(r.detail, /focus-visible/);
  assert.equal(D.designGateRow('accessibility', A([stat, checks('a11y', [['img-alt', 'fail']])]), ctx).status, 'FAIL');
  assert.equal(D.designGateRow('accessibility', A([checks('a11y', req.map((id) => [id, 'pass']))]), ctx).status, 'PASS');
});
test('gate design-direction: L3 needs the owner approval (gui, stage direction); L2 accepts a director note', () => {
  const note = rec('design.assessment', { mode: 'direction', claimedBy: 'design-director', note: 'minimal professional because dense' });
  assert.equal(D.designGateRow('design-direction', A([note]), { level: 'L2', state: 'optional' }).status, 'PASS');
  assert.equal(D.designGateRow('design-direction', A([note]), { level: 'L3', state: 'mandatory' }).status, 'MISSING');
  const ap = { id: 'a1', kind: 'design', status: 'APPROVED', decidedVia: 'gui', subject: { productId: 'prd-00000001', stage: 'direction', previewId: 'p-001' } };
  const pv = [{ id: 'p-001', artifact: 'concept' }];
  assert.equal(D.designGateRow('design-direction', A([], { approvals: [ap], previews: pv }), { level: 'L3', state: 'mandatory' }).status, 'PASS');
  const L3c = { level: 'L3', state: 'mandatory' };
  assert.equal(D.designGateRow('design-direction', A([], { approvals: [{ ...ap, decidedVia: 'chat' }] }), L3c).status, 'MISSING', 'a chat decision without the owner words is not enough');
  assert.equal(D.designGateRow('design-direction', A([], { approvals: [{ ...ap, decidedVia: 'chat', decisionQuote: 'go with the second concept' }], previews: pv }), L3c).status, 'PASS', 'direction may be decided in the chat with literal words');
  assert.equal(D.designGateRow('design-direction', A([], { approvals: [{ ...ap, subject: { productId: 'prd-00000001' } }] }), L3c).status, 'MISSING', 'an approval without stage direction does not count');
  const fin = { id: 'a2', kind: 'design', status: 'APPROVED', decisionQuote: 'ok ship', subject: { productId: 'prd-00000001', stage: 'final', rev: 'abcdef0123456789' } };
  assert.equal(A([], { approvals: [{ ...fin, decidedVia: 'chat' }] }).approved('final').length, 1, 'final may be decided in the chat with a quote');
  assert.equal(A([], { approvals: [{ ...fin, decidedVia: 'chat', decisionQuote: '' }] }).approved('final').length, 0, 'chat without a quote never counts');
  assert.equal(A([], { approvals: [{ ...fin, decidedVia: 'gui' }] }).approved('final').length, 1);
  assert.equal(D.designGateRow('design-direction', A([], { approvals: [{ ...ap, status: 'REJECTED' }] }), { level: 'L3', state: 'mandatory' }).status, 'FAIL');
});
test('gate design-quality: critical finding FAILs regardless of score; incomplete DQS BLOCKS; all green PASSes (L3 needs the final approval for this rev)', () => {
  const req = D.loadProfiles().a11yRequiredChecks;
  const green = [checks('a11y', req.map((id) => [id, 'pass'])), rec('design.check', { checks: [{ id: 'hardcoded-literals', category: 'consistency', status: 'pass' }, { id: 'visual-diff', category: 'visual', status: 'pass' }, { id: 'resp', category: 'responsive', status: 'pass' }, { id: 'walk', category: 'interaction', status: 'pass' }] }),
    rec('design.assessment', { mode: 'assessment', claimedBy: 'design-director', vision: true, ratings: { usability: { rating: 5, evidence: [{ ref: 'a', kind: 'text' }] }, platform: { rating: 5, evidence: [{ ref: 'a', kind: 'text' }] } } }),
    rec('design.assessment', { mode: 'gate', claimedBy: 'design-director', verdict: 'pass', note: 'ready for release' })];
  const ctx2 = { level: 'L2', state: 'optional' };
  assert.equal(D.designGateRow('design-quality', A(green), ctx2).status, 'PASS');
  const crit = rec('design.finding', { findingId: 'F-bbbbbbbb', severity: 'critical', category: 'a11y', kind: 'a11y', screen: 's', claimedBy: 'pristupnost', evidence: {} });
  const f = D.designGateRow('design-quality', A([...green, crit]), ctx2); assert.equal(f.status, 'FAIL'); assert.equal(f.reason, 'no-critical-finding');
  const minor = rec('design.finding', { findingId: 'F-cccccccc', severity: 'critical', category: 'visual', kind: 'visual', screen: 's', claimedBy: 'pristupnost', evidence: {} });
  assert.equal(D.designGateRow('design-quality', A([...green, minor]), ctx2).status, 'PASS'); // critical visual does not block (only usability / a11y / interaction)
  const inc = D.designGateRow('design-quality', A([green[0], green[3]]), ctx2); assert.equal(inc.status, 'BLOCKED'); assert.equal(inc.reason, 'dqs-threshold');
  const L3 = { level: 'L3', state: 'mandatory', rev: 'r1' };
  assert.equal(D.designGateRow('design-quality', A(green), L3).reason, 'no-final-approval');
  const fin = { id: 'f1', kind: 'design', status: 'APPROVED', decidedVia: 'gui', subject: { productId: 'prd-00000001', stage: 'final', rev: 'r1' } };
  assert.equal(D.designGateRow('design-quality', A(green, { approvals: [fin] }), L3).status, 'PASS');
  assert.equal(D.designGateRow('design-quality', A(green, { approvals: [{ ...fin, subject: { ...fin.subject, rev: 'r0' } }] }), L3).status, 'STALE');
});

test('status: 15 DoD lines rendered PASS/FAIL/BLOCKED/N/A, phase derived, not-ui = all N/A', () => {
  const st = D.designStatus({ product: { id: 'prd-00000001', design: { dqsProfile: 'default', threshold: 75 } }, records: [], previews: [], approvals: [], attest: () => null, level: 'L2', ui: true, facts: {}, handoffs: [], applic: { 'design-direction': { state: 'optional' }, accessibility: { state: 'mandatory' }, 'design-quality': { state: 'optional' } } });
  assert.equal(st.dod.length, 15); assert.deepEqual(st.dod.map((l) => l.id), D.DOD_IDS);
  assert.ok(st.dod.every((l) => ['PASS', 'FAIL', 'BLOCKED', 'N/A'].includes(l.status)));
  assert.equal(st.phase, 'discovery'); assert.equal(st.dqs.blended.complete, false); assert.equal(st.dod.find((l) => l.id === 'sizes').status, 'BLOCKED');
  assert.equal(st.dod.find((l) => l.id === 'assets').status, 'N/A');
  assert.equal(st.dodSummary.pass + st.dodSummary.fail + st.dodSummary.blocked + st.dodSummary.na, 15);
  const none = D.designStatus({ product: { id: 'prd-00000001' }, records: [], previews: [], approvals: [], ui: false });
  assert.ok(none.dod.every((l) => l.status === 'N/A' && l.reason === 'not-ui')); assert.equal(none.phase, 'not-started');
});
test('DoD lines follow the facts (inventory, tokens, limits, handoffs)', () => {
  const inv = { screens: 1, problems: [], gaps: { scenario: [], states: [] } };
  const st = D.designStatus({ product: { id: 'prd-00000001', design: {} }, records: [], previews: [{ id: 'p-001', artifact: 'mockup', screen: 'S-01', kind: 'mockup-html' }, { id: 'p-002', kind: 'screenshot' }], approvals: [], attest: () => null, level: 'L2', ui: true,
    facts: { inventory: inv, screenNames: [{ id: 'S-01', name: 'Orders', status: 'IMPLEMENTED' }], tokensFiles: ['design/tokens/t.css'], knownLimits: true, designMd: true }, handoffs: ['S-01'], applic: {} });
  const s = (id) => st.dod.find((l) => l.id === id).status;
  for (const id of ['inventory', 'designs', 'system', 'scenarios', 'implemented', 'screenshots', 'limits', 'handoff', 'critical']) assert.equal(s(id), 'PASS', id);
  assert.equal(st.phase, 'handoff');
});
