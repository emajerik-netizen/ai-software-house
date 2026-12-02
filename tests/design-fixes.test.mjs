// Fix cycle for the design core (Extension 5, E1) and the Factory tab (D1'): one regression test per review finding.
// CR = code review, SEC = security review. Real store in a temporary HOME; the hook's attestation events are written by the test.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, rmSync, appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { REPO, tempHome, run } from './helpers.mjs';

const HOME = tempHome('aih-dfix-');
const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(join(AIH, 'events'), { recursive: true });
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const P = await import('../ai-house/lib/preview.mjs');
const F = await import('../ai-house/lib/factory.mjs');
const D = await import('../ai-house/lib/design.mjs');
const SC = await import('../ai-house/lib/design-score.mjs');
const T = await import('../ai-house/lib/design-tokens.mjs');
const M = await import('../ai-house/lib/manage.mjs');
const FA = await import('../dashboard/factory-api.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const house = (args) => run(HOUSE, args, { home: HOME, env: { AI_HOUSE_ROOT: AIH } });
const rec = (r) => { const m = /^RECORD (\S+) ([0-9a-f]+)$/m.exec(r.out); return m ? { recId: m[1], nonce: m[2] } : null; };
const eventsFile = () => join(AIH, 'events', new Date().toISOString().slice(0, 7) + '.jsonl');
const attest = (x, agent) => { const y = x.nonce ? x : rec(x); appendFileSync(eventsFile(), JSON.stringify({ type: 'factory.attested', ts: new Date().toISOString(), recId: y.recId, nonceHash: createHash('sha256').update(y.nonce).digest('hex'), agent_type: agent, agent_id: 'a1', tool_use_id: 'tu-' + y.recId, shadowed: false }) + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const newProduct = (level = 'L2') => { const root = join(HOME, 'work', 'p' + ++n); mkdirSync(root, { recursive: true }); return S.productInit({ name: 'Fix ' + n, root, level, ui: true, targets: ['web'] }).product; };
const put = (p, rel, text) => { const f = join(p.root, ...rel.split('/')); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); };
const gatesOf = (list) => Object.fromEntries(list.filter((g) => SC.DESIGN_GATES.includes(g.gate)).map((g) => [g.gate, g.status + '/' + (g.reason || '')]));
const ctx = { lib: async (nm) => import('../ai-house/lib/' + nm), mg: async () => M, tt: { t: (k) => k }, analytics: async () => null, demo: null };

// ---------------------------------------------------------------- CR-1 / SEC-M4 / CR-2
test('CR-1 / SEC-M4: readiness (CLI) and the Factory tab attest the design records, so they AGREE with `design status`', async () => {
  const p = newProduct();
  attest(D.assess(p.id, { mode: 'direction', note: 'Minimal professional because enterprise users', claimedBy: 'design-director' }), 'design-director');
  attest(D.assess(p.id, { mode: 'gate', verdict: 'pass', note: 'All good, ship it now', claimedBy: 'design-director' }), 'design-director');
  const st = D.status(p.id); assert.equal(st.gates.find((g) => g.gate === 'design-direction').status, 'PASS');
  const cond = (g) => (g.conditions || []).find((c) => c.id === 'director-statement');
  assert.equal(cond(st.gates.find((g) => g.gate === 'design-quality')).status, 'PASS');
  const rd = JSON.parse(house(['readiness', '--product', p.id, '--json']).out);
  assert.deepEqual(gatesOf(rd.gates), gatesOf(st.gates), 'readiness must give the same three design rows as design status');
  assert.equal(gatesOf(rd.gates)['design-direction'], 'PASS/');
  // the ids loaded for attestation include the design records
  const { records } = S.readRecords(p.id); const ids = F.attestationIdsOf(records);
  for (const r of records.filter((x) => x.type === 'design.assessment')) assert.ok(ids.includes(r.recId));
  // CR-2 + the Factory tab: the API passes ALL records (not only type gate) and attestations
  const d = await FA.factoryProduct(ctx, p.id);
  assert.equal(d.gates.find((g) => g.gate === 'design-direction').status, 'PASS');
  const list = await FA.factoryList(ctx); assert.equal(list.products.find((x) => x.id === p.id).error, undefined);
});

test('CR-2: an unattested design statement is NOT counted by readiness or the Factory tab either (same rule everywhere)', async () => {
  const p = newProduct();
  D.assess(p.id, { mode: 'direction', note: 'Minimal professional because enterprise users', claimedBy: 'design-director' }); // never attested
  assert.equal(D.status(p.id).gates.find((g) => g.gate === 'design-direction').status, 'MISSING');
  const d = await FA.factoryProduct(ctx, p.id); assert.equal(d.gates.find((g) => g.gate === 'design-direction').status, 'MISSING');
  assert.equal(JSON.parse(house(['readiness', '--product', p.id, '--json']).out).gates.find((g) => g.gate === 'design-direction').status, 'MISSING');
});

// ---------------------------------------------------------------- CR-3
test('CR-3: an unattested resolve does not lock the finding; a later attested resolve closes it; an attested one is final', async () => {
  const p = newProduct(); put(p, 'a.css', 'x');
  const f = D.findingAdd(p.id, { kind: 'a11y', severity: 'critical', category: 'a11y', screen: 'S-01', evidence: 'a.css:1', text: 'Focus ring missing on buttons', claimedBy: 'pristupnost' }); attest(f, 'pristupnost');
  await sleep(20); put(p, 'a.css', 'y');
  D.findingResolve(p.id, f.findingId, { evidence: 'a.css:1', claimedBy: 'pristupnost' }); // not attested (run from the main session)
  assert.equal(D.findingList(p.id, { open: true }).length, 1);
  await sleep(20); put(p, 'a.css', 'z');
  const r2 = D.findingResolve(p.id, f.findingId, { evidence: 'a.css:1', claimedBy: 'pristupnost' }); attest(r2, 'pristupnost');
  assert.equal(D.findingList(p.id, { open: true }).length, 0);
  assert.throws(() => D.findingResolve(p.id, f.findingId, { evidence: 'a.css:1', claimedBy: 'pristupnost' }), (e) => e.code === 'DESIGN_ALREADY_RESOLVED');
});

// ---------------------------------------------------------------- SEC-M1
test('SEC-M1: a declared --vision true never raises the vision; visual categories count only with vision === true', () => {
  assert.equal(D.visionOf({ vision: true }), 'unknown'); assert.equal(D.visionOf({ vision: 'true' }), 'unknown');
  assert.equal(D.visionOf({ vision: false }), false); assert.equal(D.visionOf({}), 'unknown');
  assert.equal(D.visionOf({ model: 'claude-opus-4-1', vision: true }), true); assert.equal(D.visionOf({ model: 'claude-opus-4-1', vision: false }), false);
  assert.equal(D.visionOf({ model: 'gateway-model-x', vision: true }), 'unknown', 'an unknown model cannot be raised by a declaration');
  const q = SC.computeDqs({ assessed: { visual: { rating: 5, evidence: [{ ref: 'a.css:1', kind: 'text' }], vision: 'unknown' } } });
  assert.equal(q.categories.visual.assessed.value, null); assert.equal(q.categories.visual.assessed.reason, 'no-vision');
  assert.match(readFileSync(join(REPO, 'agents', 'design-director.md'), 'utf8'), /--model/);
});

// ---------------------------------------------------------------- SEC-M2
test('SEC-M2: design init re-run cannot lower the threshold / profile / system path from the CLI; an attested design-director may', () => {
  const p = newProduct(); assert.equal(house(['design', 'init', '--product', p.id, '--threshold', '80']).code, 0);
  assert.equal(house(['design', 'init', '--product', p.id, '--threshold', '40']).code, 1);
  assert.equal(house(['design', 'init', '--product', p.id, '--profile', 'mobile']).code, 1);
  assert.equal(house(['design', 'init', '--product', p.id, '--system-path', 'x/tokens']).code, 1);
  assert.equal(house(['design', 'init', '--product', p.id, '--threshold', '40', '--claimed-by', 'qa-tester']).code, 1, 'only the design-director');
  assert.equal(S.getProduct(p.id).design.threshold, 80);
  assert.equal(house(['design', 'init', '--product', p.id]).code, 0, 'a re-run without changes stays allowed');
  const r = house(['design', 'init', '--product', p.id, '--threshold', '40', '--claimed-by', 'design-director']); assert.equal(r.code, 0, r.err); assert.match(r.out, /CHANGE/);
  assert.equal(S.getProduct(p.id).design.threshold, 80, 'product.json is not touched');
  assert.equal(D.effectiveDesign(p.id).threshold, 80, 'unattested: not effective');
  attest(r, 'design-director');
  assert.equal(D.effectiveDesign(p.id).threshold, 40);
  const st = D.status(p.id); assert.equal(st.threshold, 40); assert.ok(st.notes.includes('threshold-below-default')); assert.ok(st.notes.includes('design-settings-changed'));
  const rd = JSON.parse(house(['readiness', '--product', p.id, '--json']).out); assert.ok(rd.gates.some((g) => g.gate === 'design-quality'));
});

// ---------------------------------------------------------------- SEC-M3
test('SEC-M3: an ad-hoc check (caller-chosen --file / --pairs) is recorded adhoc and never clears a FAIL', () => {
  const p = newProduct(); house(['design', 'init', '--product', p.id]);
  put(p, 'design/tokens/tokens.css', ':root{--bg:#ffffff;--text:#111111;--mute:#cccccc}');
  put(p, 'design/tokens/contrast-pairs.json', JSON.stringify([{ fg: 'text', bg: 'bg' }, { fg: 'mute', bg: 'bg' }]));
  const real = house(['design', 'check', 'tokens', '--product', p.id]); assert.equal(real.code, 1);
  const statusOf = () => JSON.parse(house(['design', 'status', '--product', p.id, '--json']).out).checks.find((c) => c.id === 'contrast-pairs').status;
  assert.equal(statusOf(), 'fail');
  put(p, 'design/alt/tokens.css', ':root{--bg:#ffffff;--text:#111111}'); put(p, 'design/alt/pairs.json', JSON.stringify([{ fg: 'text', bg: 'bg' }]));
  const ad = house(['design', 'check', 'tokens', '--product', p.id, '--file', 'design/alt/tokens.css', '--pairs', 'design/alt/pairs.json']); assert.equal(ad.code, 0, ad.out + ad.err); assert.match(ad.out, /ad-hoc/);
  assert.equal(S.readRecords(p.id).records.filter((r) => r.type === 'design.check').pop().adhoc, true);
  assert.equal(statusOf(), 'fail', 'the ad-hoc pass did not clear the FAIL');
  put(p, 'design/tokens/contrast-pairs.json', JSON.stringify([{ fg: 'text', bg: 'bg' }]));
  const same = house(['design', 'check', 'tokens', '--product', p.id, '--pairs', 'design/tokens/contrast-pairs.json']); assert.equal(same.code, 0); assert.ok(!S.readRecords(p.id).records.filter((r) => r.type === 'design.check').pop().adhoc, 'the fixed path is not ad hoc');
  assert.equal(statusOf(), 'pass', 'a run with the fixed inputs clears it');
  put(p, 'design/OTHER.md', '# x'); assert.equal(house(['design', 'check', 'inventory', '--product', p.id, '--file', 'design/OTHER.md']).code, 1);
  assert.equal(S.readRecords(p.id).records.filter((r) => r.type === 'design.check').pop().adhoc, true);
});

// ---------------------------------------------------------------- CR-4
test('CR-4 (NFR-05): the Factory list reads the events ONCE per request - 25 products x 60 records and 30 MB of events in under 2 s', async () => {
  const ids = [];
  for (let i = 0; i < 25; i++) { const p = newProduct(i === 0 ? 'L2' : 'L3'); ids.push(p.id); for (let k = 0; k < 60; k++) S.appendRecord(p.id, { type: 'gate', gate: 'build', verdict: 'PASS', evidenceType: 'local-build', writer: 'exec-runner', exitCode: 0, revStart: 'r', revEnd: 'r' }); }
  const att = D.assess(ids[0], { mode: 'direction', note: 'Minimal professional because enterprise users', claimedBy: 'design-director' }); attest(att, 'design-director');
  const line = JSON.stringify({ type: 'tool.used', ts: new Date().toISOString(), session_id: 's1', project: 'k/1', meta: { tool: 'Bash', pad: 'x'.repeat(300) } }) + '\n';
  appendFileSync(eventsFile(), line.repeat(Math.ceil(30e6 / line.length)));
  const t0 = performance.now(); const r = await FA.factoryList(ctx); const ms = performance.now() - t0;
  assert.ok(r.products.length >= 25); assert.equal(r.products.filter((x) => x.error).length, 0);
  assert.ok(ms < 2000, 'factoryList took ' + Math.round(ms) + ' ms');
  const reads = []; const F2 = { ...F, readAttestations: (o) => { reads.push(o); return F.readAttestations(o); } };
  const spy = { ...ctx, lib: async (nm) => (nm === 'factory.mjs' ? F2 : import('../ai-house/lib/' + nm)) };
  await FA.factoryList(spy); assert.equal(reads.length, 1, 'one attestation read per request, not one per product');
  const d = await FA.factoryProduct(ctx, ids[0]); assert.equal(d.gates.find((g) => g.gate === 'design-direction').status, 'PASS');
});

// ---------------------------------------------------------------- CR-5 / CR-8
test('CR-5 / CR-8: every design reason and hint has a plain text in English and Slovak; the Factory tab names the design gates and names the real browser-check command', async () => {
  const en = JSON.parse(readFileSync(join(REPO, 'ai-house/lib/messages/factory.en.json'), 'utf8')); const sk = JSON.parse(readFileSync(join(REPO, 'ai-house/lib/messages/factory.sk.json'), 'utf8'));
  const src = readFileSync(join(REPO, 'ai-house/lib/design-score.mjs'), 'utf8');
  const reasons = new Set(['no-direction-note', 'a11y-browser-checks-not-run', 'a11y-measured', 'dqs-threshold', 'no-director-statement', 'no-final-approval', 'final-approval-for-older-rev', 'direction-rejected', 'approval-preview-not-a-concept', 'a11y-check-failed', 'a11y-not-run', 'no-direction-approval', 'no-critical-finding', 'director-statement', 'owner-final-approval']);
  for (const m of src.matchAll(/reason: '([a-z][a-z0-9-]+)'/g)) reasons.add(m[1]);
  for (const m of src.matchAll(/conditions\.push\(\{ id: '([a-z0-9-]+)'/g)) reasons.add(m[1]);
  const skip = new Set(['not-applicable']); // the applicability fallback is replaced by the catalog reason
  const missing = [...reasons].filter((x) => !skip.has(x)).filter((x) => !(('factory.why.' + x) in en) || !(('factory.why.' + x) in sk)); assert.deepEqual(missing, []);
  for (const h of ['phase-v', 'needs-vision-or-owner']) assert.ok(('factory.hint.' + h) in en && ('factory.hint.' + h) in sk, h);
  assert.match(sk['factory.hint.phase-v'], /house\.mjs design check a11y/); assert.match(en['factory.hint.phase-v'], /house\.mjs design check a11y/); assert.ok(!/phase V|fáz/.test(en['factory.hint.phase-v'] + sk['factory.hint.phase-v']), 'the hint names the real command, not a phase');
  const sks = JSON.parse(readFileSync(join(REPO, 'dashboard/i18n/sk.json'), 'utf8'));
  for (const k of ['Design direction', 'Accessibility', 'Design quality']) assert.ok(sks[k], k);
  const view = readFileSync(join(REPO, 'dashboard/factory-view.js'), 'utf8');
  for (const g of ['design-direction', 'accessibility', 'design-quality']) assert.match(view, new RegExp("'?" + g + "'?: T\\("));
  // the API text for the L2-mandatory accessibility gate: plain reason + the browser-check command hint (CR-8: BLOCKED honestly, owner may waive with a GUI N/A)
  const p = newProduct(); const t = { t: (k, v) => { const e = en[k]; return e ? e.replace(/\{(\w+)\}/g, (_m, a) => (v && v[a] != null ? v[a] : '')) : k; } };
  const d = await FA.factoryProduct({ ...ctx, tt: t }, p.id); const a = d.gates.find((g) => g.gate === 'accessibility');
  assert.equal(a.status, 'BLOCKED'); assert.match(a.text, /browser accessibility checks/); assert.match(a.hint, /^Run: house\.mjs design check a11y/);
});

// ---------------------------------------------------------------- CR-6 / CR-13
test('CR-6: inventory-complete is a DoD fact, never a measured usability check; CR-13: nothing to check is N/A, not a pass', () => {
  const recd = (o) => ({ valid: true, recId: 'R-1', seq: 1, ts: new Date().toISOString(), ...o });
  const A = SC.analyzeDesign({ product: {}, records: [recd({ type: 'design.check', checks: [{ id: 'inventory-complete', category: 'usability', status: 'pass' }, { id: 'img-alt', category: 'a11y', status: 'na' }, { id: 'input-labels', category: 'a11y', status: 'pass' }] })] });
  assert.deepEqual(SC.measuredOf(A), { a11y: { passed: 1, failed: 0 } });
  const p = newProduct(); const f = join(p.root, 'plain.html'); writeFileSync(f, '<!doctype html><html lang="en"><head><title>x</title></head><body><h1>Hello</h1><p>No images, no inputs.</p></body></html>');
  P.previewAdd({ productId: p.id, file: f, screen: 'S-01', title: 'Plain', artifact: 'mockup', review: true });
  const r = D.checkA11yStatic(p.id, {}); const c = (id) => r.checks.find((x) => x.id === id);
  assert.equal(c('img-alt').status, 'na'); assert.equal(c('input-labels').status, 'na'); assert.equal(r.summary.na, 2);
  const out = house(['design', 'check', 'a11y-static', '--product', p.id]); assert.match(out.out, /N\/A\s+img-alt/);
  // an N/A item satisfies the requirement of the accessibility gate but is never counted as a measured pass
  const req = SC.loadProfiles().a11yRequiredChecks;
  const all = SC.analyzeDesign({ product: {}, records: [recd({ type: 'a11y.run', checks: req.map((id) => ({ id, category: 'a11y', status: id === 'img-alt' ? 'na' : 'pass' })) })] });
  assert.equal(SC.designGateRow('accessibility', all, { level: 'L2', state: 'mandatory' }).status, 'PASS');
  assert.equal(SC.measuredOf(all).a11y.passed, req.length - 1);
});

// ---------------------------------------------------------------- CR-7 token parser
test('CR-7: non-colour-scheme @media is ignored for base tokens; :not([data-theme=dark]) is not dark; named colours; nested var() fallbacks; translucent bg over the theme bg', () => {
  const t = T.extractCssTokens(':root{--a:#111;--bg:#000;--chip:rgba(255,255,255,.13);--w:white;--b:var(--a, var(--c));--x:var(--nope, var(--a))}\n@media (max-width:600px){:root{--a:#fff}}\n@media print{:root{--a:#eee}}\n:root:not([data-theme=dark]){--q:#fff}\n@media (prefers-color-scheme: dark){:root{--a:#222}}');
  assert.equal(t.base.a, '#111', 'a width breakpoint does not override the base token'); assert.equal(t.dark.a, '#222'); assert.equal(t.dark.q, undefined, ':not(dark) is not the dark theme'); assert.equal(t.light.q, '#fff');
  assert.equal(T.resolveValue('var(--b)', t.base), '#111'); assert.equal(T.resolveValue('var(--x)', t.base), '#111'); assert.equal(T.resolveValue('var(--zz, var(--yy, 3px))', {}), '3px');
  assert.equal(T.resolveValue('calc(var(--a, var(--c)) + 1px)', { a: '2px' }), 'calc(2px + 1px)');
  assert.deepEqual(T.parseColor('white'), { r: 255, g: 255, b: 255, a: 1 }); assert.deepEqual(T.parseColor('RebeccaPurple'), { r: 102, g: 51, b: 153, a: 1 });
  const rows = T.checkPairs(t, T.validatePairs([{ fg: 'w', bg: 'bg' }, { fg: 'a', bg: 'chip', themes: ['light'] }]).pairs);
  assert.equal(rows.find((r) => r.fg === 'w').ok, true, 'a named colour resolves');
  const chip = rows.find((r) => r.bg === 'chip'); assert.equal(chip.baseToken, 'bg'); assert.equal(chip.bgHex, '#212121', 'white at 13% over the theme bg #000, not over white');
});

// ---------------------------------------------------------------- CR-9
test('CR-9: DoD line 11 (independent visual review) passes only for the design-director with vision === true, or an owner review', () => {
  const base = { ui: true, level: 'L2', previews: [], approvals: [] };
  const mk = (a, extra = {}) => ({ ...base, product: { id: 'prd-00000001' }, rev: 'r1', attest: (r) => ({ agent_type: r.claimedBy, shadowed: false }), records: a.map((x, i) => ({ valid: true, recId: 'R-' + i, seq: i + 1, ts: new Date(1e12 + i).toISOString(), type: 'design.assessment', mode: 'assessment', ratings: { usability: { rating: 4, evidence: [{ ref: 'x', kind: 'text' }] } }, ...x })), ...extra });
  const line = (st) => st.dod.find((l) => l.id === 'review');
  assert.equal(line(SC.designStatus(mk([{ claimedBy: 'qa-tester', vision: true }]))).status, 'FAIL');
  assert.equal(line(SC.designStatus(mk([{ claimedBy: 'design-director', vision: 'unknown' }]))).status, 'FAIL');
  assert.equal(line(SC.designStatus(mk([{ claimedBy: 'design-director', vision: false }]))).status, 'FAIL');
  assert.equal(line(SC.designStatus(mk([{ claimedBy: 'design-director', vision: true }]))).status, 'PASS');
  const ap = { id: 'a1', kind: 'design', status: 'APPROVED', decidedVia: 'gui', subject: { productId: 'prd-00000001', stage: 'final', rev: 'r1' } };
  assert.equal(line(SC.designStatus(mk([], { approvals: [ap] }))).status, 'PASS');
  const old = line(SC.designStatus(mk([], { approvals: [{ ...ap, subject: { ...ap.subject, rev: 'OLD' } }] }))); assert.equal(old.status, 'FAIL'); assert.equal(old.reason, 'final-approval-for-older-rev');
  assert.equal(line(SC.designStatus(mk([], { approvals: [{ ...ap, subject: { ...ap.subject, stage: 'review' } }] }))).status, 'FAIL', 'a stage review approval is not a thing');
});

// ---------------------------------------------------------------- SEC-L1 / L2
test('SEC-L1: a resolution must be tied to the finding (same screen preview, same file, or a newer check record)', async () => {
  const p = newProduct(); put(p, 'a.css', 'x'); put(p, 'b.css', 'x');
  const f = D.findingAdd(p.id, { kind: 'ux', severity: 'major', category: 'usability', screen: 'S-01', evidence: 'a.css:1', text: 'The primary button is hidden', claimedBy: 'qa-tester' }); attest(f, 'qa-tester');
  await sleep(20); put(p, 'b.css', 'y');
  assert.throws(() => D.findingResolve(p.id, f.findingId, { evidence: 'b.css:1', claimedBy: 'qa-tester' }), (e) => e.code === 'DESIGN_EVIDENCE_NOT_RELATED');
  const chk = D.checkTokens(p.id, {}); // a newer check record
  const ok = D.findingResolve(p.id, f.findingId, { evidence: chk.recId, claimedBy: 'qa-tester' }); attest(ok, 'qa-tester'); assert.equal(D.findingList(p.id, { open: true }).length, 0);
  // pure: a forged resolution record with unrelated evidence leaves the finding open
  const fr = { valid: true, recId: 'R-f', seq: 1, ts: 't', type: 'design.finding', findingId: 'F-aaaaaaaa', severity: 'major', category: 'usability', kind: 'ux', screen: 'S-01', claimedBy: 'qa-tester', evidence: { file: 'a.css' } };
  const rs = { valid: true, recId: 'R-r', seq: 2, ts: 't', type: 'design.finding.resolved', findingId: 'F-aaaaaaaa', evidence: { file: 'b.css' }, claimedBy: 'qa-tester' };
  const att = (r) => ({ agent_type: r.claimedBy, shadowed: false });
  assert.equal(SC.analyzeDesign({ product: {}, records: [fr, rs], attest: att }).open.length, 1);
  assert.equal(SC.analyzeDesign({ product: {}, records: [fr, { ...rs, evidence: { file: 'a.css' } }], attest: att }).open.length, 0);
  assert.equal(SC.analyzeDesign({ product: {}, records: [fr, { ...rs, evidence: { previewId: 'p-001' } }], previews: [{ id: 'p-001', screen: 's-01' }], attest: att }).open.length, 0);
  assert.equal(SC.analyzeDesign({ product: {}, records: [fr, { ...rs, evidence: { previewId: 'p-002' } }], previews: [{ id: 'p-002', screen: 'S-09' }], attest: att }).open.length, 1);
});
test('SEC-L2: only an ATTESTED critical finding blocks design-quality; an unattested one is shown as unverified', () => {
  const fr = { valid: true, recId: 'R-f', seq: 1, ts: 't', type: 'design.finding', findingId: 'F-aaaaaaaa', severity: 'critical', category: 'usability', kind: 'ux', screen: 'S-01', claimedBy: 'qa-tester', evidence: { file: 'a.css' } };
  const mk = (attest) => SC.designStatus({ product: { id: 'prd-00000001' }, records: [fr], previews: [], approvals: [], attest, rev: 'r', level: 'L2', ui: true });
  const un = mk(() => null); assert.equal(un.findings.openUnverified, 1);
  assert.notEqual(un.gates.find((g) => g.gate === 'design-quality').reason, 'no-critical-finding');
  const dod = un.dod.find((l) => l.id === 'critical'); assert.equal(dod.status, 'BLOCKED'); assert.equal(dod.reason, 'unverified-critical-findings');
  const at = mk((r) => ({ agent_type: r.claimedBy, shadowed: false })); assert.equal(at.gates.find((g) => g.gate === 'design-quality').reason, 'no-critical-finding'); assert.equal(at.dod.find((l) => l.id === 'critical').status, 'FAIL');
});

// ---------------------------------------------------------------- SEC-L3 / L4
test('SEC-L3: scanLiterals splits once, numbers lines incrementally and stops at 500 hits', () => {
  const css = Array.from({ length: 4000 }, (_, i) => `.c${i}{color:#ff${(i % 90 + 10)}00;}`).join('\n');
  const t0 = performance.now(); const hits = T.scanLiterals(css, 'big.css'); const ms = performance.now() - t0;
  assert.equal(hits.length, 500); assert.equal(hits[0].line, 1); assert.equal(hits[499].line, 500); assert.ok(ms < 1000, ms + ' ms');
  const js = 'const a = 1;\n\nconst c = "#ff0000"; // aih-allow-literal\nconst d = "#00ff00";\n'; assert.deepEqual(T.scanLiterals(js, 'x.js').map((h) => h.line), [4]);
});
test('SEC-L4: var() expansion is memoised and capped (an exponential token file cannot stall the check)', () => {
  const map = { t0: '#fff' }; for (let i = 1; i <= 7; i++) map['t' + i] = `var(--t${i - 1}) var(--t${i - 1})`; // 2^7 leaves
  const t0 = performance.now(); assert.equal(T.resolveValue('var(--t7)', map), Array(128).fill('#fff').join(' ')); assert.ok(performance.now() - t0 < 500);
  const deep = { t0: '#fff' }; for (let i = 1; i <= 40; i++) deep['t' + i] = `var(--t${i - 1}, #000)`; assert.equal(T.resolveValue('var(--t40)', deep), '#000', 'chains deeper than 8 fall back (cycle / depth guard)');
  const wide = {}; let big = ''; for (let i = 0; i < 12000; i++) big += 'var(--z) '; wide.z = '#fff';
  assert.equal(T.resolveValue(big, wide), null, 'more than ' + T.MAX_EXPANSIONS + ' expansions is refused'); assert.equal(T.MAX_EXPANSIONS, 10000);
});

// ---------------------------------------------------------------- SEC-L5
test('SEC-L5: designTemplate - markdown only, absolute, no dot segments, not in credential folders, secrets redacted', () => {
  const cfg = (v) => writeFileSync(join(AIH, 'config.json'), JSON.stringify({ designTemplate: v }));
  const tpl = join(HOME, 'tpl.md'); writeFileSync(tpl, '# Design for {{PRODUCT_NAME}}\npassword=hunter2hunter2\nSome text\n');
  cfg(tpl); const t = D.ownerTemplate(); assert.match(t, /Design for/); assert.ok(!t.includes('hunter2'), 'secrets are redacted');
  const txt = join(HOME, 'tpl.txt'); writeFileSync(txt, 'x'); cfg(txt); assert.equal(D.ownerTemplate(), null);
  cfg('relative/tpl.md'); assert.equal(D.ownerTemplate(), null);
  cfg(HOME + '/work/../tpl.md'); assert.equal(D.ownerTemplate(), null);
  mkdirSync(join(HOME, '.ssh'), { recursive: true }); const k = join(HOME, '.ssh', 'notes.md'); writeFileSync(k, '# secret notes'); cfg(k); assert.equal(D.ownerTemplate(), null);
  mkdirSync(join(HOME, '.aws'), { recursive: true }); const k2 = join(HOME, '.aws', 'x.md'); writeFileSync(k2, '# x'); cfg(k2); assert.equal(D.ownerTemplate(), null);
  cfg(tpl); assert.ok(D.ownerTemplate()); rmSync(join(AIH, 'config.json'));
});

// ---------------------------------------------------------------- SEC-L6
test('SEC-L6: evidence files over 5 MB are refused (hashing is bounded)', () => {
  const p = newProduct(); put(p, 'huge.css', 'x'.repeat(5 * 1024 * 1024 + 1)); put(p, 'ok.css', 'x');
  assert.throws(() => D.findingAdd(p.id, { kind: 'ux', severity: 'minor', category: 'usability', screen: 'S-01', evidence: 'huge.css', text: 'Too big evidence', claimedBy: 'qa-tester' }), (e) => e.code === 'DESIGN_BAD_EVIDENCE');
  assert.ok(D.findingAdd(p.id, { kind: 'ux', severity: 'minor', category: 'usability', screen: 'S-01', evidence: 'ok.css', text: 'Small evidence ok', claimedBy: 'qa-tester' }).findingId);
});

// ---------------------------------------------------------------- SEC-L7
test('SEC-L7: handoff N/A needs a reason per item; the handoff is re-hashed - a changed file no longer counts', () => {
  const p = newProduct(); house(['design', 'init', '--product', p.id]); put(p, 'design/tokens/tokens.css', ':root{--bg:#fff;--text:#111}');
  const f = join(p.root, 'm.html'); writeFileSync(f, '<!doctype html><html lang="en"><head><title>x</title></head><body><h1>Orders</h1></body></html>');
  const pv = P.previewAdd({ productId: p.id, file: f, screen: 'S-01', title: 'Mock', artifact: 'mockup', review: true }); const id = pv.manifest.id;
  const ap = M.approvalRequest({ kind: 'design', title: 'x', reason: 'r', requestedBy: 'test', subject: { productId: p.id, previewId: id } }); void ap;
  const body = (resp, states) => `# Handoff S-01\n## Screen\nS-01 web\n## Approved previews\n| Preview ID | Approved | sha256 | Theme |\n|---|---|---|---|\n| ${id} | yes | ${pv.manifest.sha256} | light |\n## Layout and components\nHeader and a table.\n## Tokens\n- --bg, --text\n## States\n${states}\n## Interactions\nClick.\n## Responsive\n${resp}\n## Accessibility\nLabels.\n## Assets and licences\nN/A - none here\n## Acceptance criteria\n- AC-1\n## Edge cases\nLong names.\n## Reference screenshots\nNone yet.\n`;
  const check = () => house(['design', 'handoff', 'S-01', '--product', p.id]);
  put(p, 'design/handoff/S-01.md', body('390: stack. 820: n/a. 1280: wide.', 'default, loading, empty, error'));
  assert.match(check().out, /responsive-missing|preview-not-approved/);
  put(p, 'design/handoff/S-01.md', body('390: stack. 820: n/a: the tablet layout equals desktop here. 1280: wide.', 'default, loading, empty, n/a'));
  const r1 = check(); assert.match(r1.out, /state-missing\s+error|preview-not-approved/);
  // a handoff record, then the file changes
  const ap2 = M.manual().approvals.find((a) => a.subject && a.subject.previewId === id); void ap2;
  const hr = S.appendRecord(p.id, { type: 'design.handoff', writer: 'cli', screen: 'S-01', file: 'design/handoff/S-01.md', sha256: createHash('sha256').update(readFileSync(join(p.root, 'design/handoff/S-01.md'), 'utf8')).digest('hex'), previews: [], tokens: 2, deviations: 0, verdict: 'PASS' });
  void hr;
  const dod = (st) => st.dod.find((l) => l.id === 'handoff');
  assert.ok(!D.status(p.id).notes.includes('handoff-changed'));
  put(p, 'design/handoff/S-01.md', readFileSync(join(p.root, 'design/handoff/S-01.md'), 'utf8') + '\nEdited after validation.\n');
  const st = D.status(p.id); assert.ok(st.notes.includes('handoff-changed')); assert.equal(dod(st).status, 'FAIL');
});

// ---------------------------------------------------------------- SEC-L8 / CR-12 / SEC-L9
test('SEC-L8 / CR-12: a direction approval without subject.previewId of a concept is UNVERIFIED', () => {
  const mk = (subject, previews) => SC.analyzeDesign({ product: { id: 'prd-00000001' }, records: [], previews, approvals: [{ id: 'a1', kind: 'design', status: 'APPROVED', decidedVia: 'gui', subject: { productId: 'prd-00000001', stage: 'direction', ...subject } }], attest: () => null });
  const row = (A) => SC.designGateRow('design-direction', A, { level: 'L3', state: 'mandatory' });
  assert.equal(row(mk({}, [])).status, 'UNVERIFIED'); assert.equal(row(mk({}, [])).reason, 'approval-preview-not-a-concept');
  assert.equal(row(mk({ previewId: 'p-001' }, [{ id: 'p-001', artifact: 'mockup' }])).status, 'UNVERIFIED');
  assert.equal(row(mk({ previewId: 'p-001' }, [{ id: 'p-001', artifact: 'concept' }])).status, 'PASS');
});
test('SEC-L9: the attested agent type must equal the claimed one and must not be who built this version', () => {
  const fr = { valid: true, recId: 'R-f', seq: 1, ts: 't', type: 'design.finding', findingId: 'F-aaaaaaaa', severity: 'major', category: 'usability', kind: 'ux', screen: 'S-01', claimedBy: 'qa-tester', evidence: { file: 'a.css' } };
  const mk = (att, builders = []) => SC.analyzeDesign({ product: {}, records: [fr], attest: () => att, builders });
  assert.equal(mk({ agent_type: 'qa-tester', shadowed: false }).findings[0].attested, true);
  assert.equal(mk({ agent_type: 'pristupnost', shadowed: false }).findings[0].attested, false, 'claimed qa-tester, attested pristupnost');
  assert.equal(mk({ agent_type: 'qa-tester', shadowed: false }, ['qa-tester']).findings[0].attested, true, 'the builder may still file a finding (NEW-1)');
  assert.equal(mk({ agent_type: 'qa-tester', shadowed: true }).findings[0].attested, false);
  const A = (list) => F.designBuilders(list, (r) => ({ agent_type: 'developer' }));
  assert.deepEqual(A([{ valid: true, type: 'gate', gate: 'build', verdict: 'PASS', evidenceType: 'local-build', writer: 'exec-runner', recId: 'R-b' }]), ['developer']);
});

// ---------------------------------------------------------------- CR-10 / CR-11
test('CR-10: the UNROUNDED DQS is compared to the threshold (74.96 is not 75)', () => {
  let found = null;
  for (let a = 1; a < 40 && !found; a++) for (let b = 1; b < 40 && !found; b++) {
    const q = SC.computeDqs({ measured: { usability: { passed: a, failed: 1 }, consistency: { passed: b, failed: 1 }, a11y: { passed: 1, failed: 0 }, platform: { passed: 1, failed: 0 } } });
    if (q.blended.complete && q.blended.value > q.blended.exact) found = { q, a, b };
  }
  assert.ok(found, 'a combination whose rounded value is above the exact one exists');
  const thr = found.q.blended.value; // rounded up to the threshold
  const q2 = SC.computeDqs({ measured: { usability: { passed: found.a, failed: 1 }, consistency: { passed: found.b, failed: 1 }, a11y: { passed: 1, failed: 0 }, platform: { passed: 1, failed: 0 } }, threshold: thr });
  assert.equal(q2.meetsThreshold, false, `exact ${q2.blended.exact} < ${thr}`);
});
test('CR-11: design status honours an owner N/A (Control Center) exactly like readiness', () => {
  const p = newProduct(); F.ownerDecide(p.id, { gate: 'accessibility', reason: 'owner accepts: no browser checks for this internal tool' }, { channel: 'gui' });
  const st = D.status(p.id); const a = st.gates.find((g) => g.gate === 'accessibility'); assert.equal(a.status, 'NA'); assert.equal(a.via, 'owner');
  const rd = JSON.parse(house(['readiness', '--product', p.id, '--json']).out); assert.equal(rd.gates.find((g) => g.gate === 'accessibility').status, 'NA');
  assert.equal(st.dod.find((l) => l.id === 'a11y').status, 'N/A');
});

// ---------------------------------------------------------------- CR-14 / docs
test('CR-14 / CR-3: MANUAL section 12 documents the exit codes, the ad-hoc and change rules; PLAN 3.4 records the DELIVERY decision', () => {
  const man = readFileSync(join(REPO, 'docs/MANUAL.md'), 'utf8'); const sec = man.slice(man.indexOf('## 12. Design'), man.indexOf('## 13.'));
  for (const w of [/Exit codes/i, /ad.hoc/i, /--claimed-by design-director/, /phase V/i]) assert.match(sec, w);
  const plan = join(REPO, 'docs/internal/extension-5-6/PLAN.md');
  if (existsSync(plan)) assert.match(readFileSync(plan, 'utf8'), /group DELIVERY/i);
});

// ---------------------------------------------------------------- second review
test('NEW-1: the builder may still FILE a finding - it is attested and blocks design-quality; its positive judgments do not count', () => {
  const fr = { valid: true, recId: 'R-f', seq: 1, ts: 't', type: 'design.finding', findingId: 'F-aaaaaaaa', severity: 'critical', category: 'a11y', kind: 'a11y', screen: 'S-01', claimedBy: 'qa-tester', evidence: { file: 'a.css' } };
  const att = (r) => ({ agent_type: r.claimedBy, shadowed: false });
  const st = SC.designStatus({ product: { id: 'prd-00000001' }, records: [fr], previews: [], approvals: [], attest: att, builders: ['qa-tester'], rev: 'r', level: 'L2', ui: true });
  assert.equal(st.findings.openUnverified, 0); assert.equal(st.gates.find((g) => g.gate === 'design-quality').reason, 'no-critical-finding');
  const rs = { valid: true, recId: 'R-r', seq: 2, ts: 't', type: 'design.finding.resolved', findingId: 'F-aaaaaaaa', evidence: { file: 'a.css' }, claimedBy: 'qa-tester' };
  assert.equal(SC.analyzeDesign({ product: {}, records: [fr, rs], attest: att, builders: ['qa-tester'] }).open.length, 1, 'the builder cannot close it');
  const as = { valid: true, recId: 'R-a', seq: 3, ts: 't', type: 'design.assessment', mode: 'assessment', claimedBy: 'qa-tester', vision: true, ratings: { usability: { rating: 5, evidence: [] } } };
  assert.equal(SC.analyzeDesign({ product: {}, records: [as], attest: att, builders: ['qa-tester'] }).assessments[0].attested, false);
});
test('NEW-2: an ignored (builder / unrelated) resolve does not lock the finding; only a resolve that really closes it does', async () => {
  const p = newProduct(); put(p, 'a.css', 'x');
  const b = S.appendRecord(p.id, { type: 'gate', gate: 'build', verdict: 'PASS', evidenceType: 'local-build', writer: 'exec-runner', exitCode: 0, revStart: 'r', revEnd: 'r' }); attest(b, 'qa-tester');
  const f = D.findingAdd(p.id, { kind: 'a11y', severity: 'critical', category: 'a11y', screen: 'S-01', evidence: 'a.css:1', text: 'Focus ring missing on buttons', claimedBy: 'qa-tester' }); attest(f, 'qa-tester');
  await sleep(20); put(p, 'a.css', 'y');
  const r1 = D.findingResolve(p.id, f.findingId, { evidence: 'a.css:1', claimedBy: 'qa-tester' }); attest(r1, 'qa-tester'); // the builder: ignored by the analysis
  assert.equal(D.findingList(p.id, { open: true }).length, 1);
  await sleep(20); put(p, 'a.css', 'z');
  const r2 = D.findingResolve(p.id, f.findingId, { evidence: 'a.css:1', claimedBy: 'pristupnost' }); attest(r2, 'pristupnost');
  assert.equal(D.findingList(p.id, { open: true }).length, 0);
  assert.throws(() => D.findingResolve(p.id, f.findingId, { evidence: 'a.css:1', claimedBy: 'pristupnost' }), (e) => e.code === 'DESIGN_ALREADY_RESOLVED');
});
test('LOW: varReferences is linear (500 KB in well under a second) and capped (5000 without skip, 200 unknown with skip)', () => {
  const text = Array.from({ length: 20000 }, (_, i) => `.a${i}{color:var(--x${i})}`).join('\n');
  const t0 = performance.now(); const r = T.varReferences(text); assert.ok(performance.now() - t0 < 1000); assert.equal(r.length, 5000); assert.equal(r[4999].line, 5000);
  const u = T.varReferences(text, { skip: new Set(['x0']) }); assert.equal(u.length, 200); assert.equal(u[0].name, 'x1'); assert.equal(u[199].line, 201);
});
test('LOW: every DoD reason code of design-score has a design.why / factory.why text in en and sk; QA: Slovak label and demo design rows', () => {
  const src = readFileSync(join(REPO, 'ai-house/lib/design-score.mjs'), 'utf8').slice(readFileSync(join(REPO, 'ai-house/lib/design-score.mjs'), 'utf8').indexOf('export function dodLines'));
  const codes = new Set(); for (const m of src.matchAll(/L\('[a-z]+', '(?:PASS|FAIL|BLOCKED|N\/A)', '([a-z-]+)'/g)) codes.add(m[1]); codes.delete('director-recommends-'); codes.add('director-recommends-fail');
  for (const l of ['en', 'sk']) { const d = JSON.parse(readFileSync(join(REPO, `ai-house/lib/messages/design.${l}.json`), 'utf8')); const f = JSON.parse(readFileSync(join(REPO, `ai-house/lib/messages/factory.${l}.json`), 'utf8'));
    assert.deepEqual([...codes].filter((c) => !(('design.why.' + c) in d) && !(('factory.why.' + c) in f)), [], l); }
  const sks = JSON.parse(readFileSync(join(REPO, 'dashboard/i18n/sk.json'), 'utf8')); assert.equal(sks.Accessibility, 'Prístupnosť'); assert.equal(sks['Not ready, because'], 'Nie je pripravené, lebo');
  const demo = readFileSync(join(REPO, 'dashboard/demo-data.mjs'), 'utf8'); for (const g of ['design-direction', 'accessibility', 'design-quality']) assert.match(demo, new RegExp(`G\\('${g}'`)); assert.match(demo, /Spustite: house\.mjs design check/);
});

test('NEW-3: known var() references never hide a later unknown one (cap counts unknown references only)', async () => {
  const T = await import('../ai-house/lib/design-tokens.mjs');
  const text = Array.from({ length: 250 }, () => 'a{color:var(--known)}').join('\n') + '\nb{color:var(--typo-token)}\n';
  const unknown = T.varReferences(text, { skip: new Set(['known']) });
  assert.equal(unknown.length, 1); assert.equal(unknown[0].name, 'typo-token'); assert.equal(unknown[0].line, 251);
  assert.equal(T.varReferences(text).length, 251, 'without skip every reference is listed (bounded by the default cap)');
});
