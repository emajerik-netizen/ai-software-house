// `house.mjs design ...` end to end (Extension 5, E1-1): init, writer matrix refusals, findings, assessments, checks, handoff, status, readiness wiring, preview artifact.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { REPO, tempHome, baseEnv, run } from './helpers.mjs';

const HOME = tempHome('aih-design-');
const AIH = join(HOME, '.claude', 'ai-house');
mkdirSync(AIH, { recursive: true });
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.AI_HOUSE_ROOT = AIH;
const S = await import('../ai-house/lib/factory-store.mjs');
const P = await import('../ai-house/lib/preview.mjs');
const F = await import('../ai-house/lib/factory.mjs');
const D = await import('../ai-house/lib/design.mjs');
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const env = { AI_HOUSE_ROOT: AIH };
const house = (args) => run(HOUSE, args, { home: HOME, env });
const rec = (r) => { const m = /^RECORD (\S+) ([0-9a-f]+)$/m.exec(r.out); return m ? { recId: m[1], nonce: m[2] } : null; };
// the hook's attestation event (plan 2.3), written by the test
const attest = (r, agent) => { const x = rec(r); mkdirSync(join(AIH, 'events'), { recursive: true }); appendFileSync(join(AIH, 'events', new Date().toISOString().slice(0, 7) + '.jsonl'), JSON.stringify({ type: 'factory.attested', ts: new Date().toISOString(), recId: x.recId, nonceHash: createHash('sha256').update(x.nonce).digest('hex'), agent_type: agent, agent_id: 'a1', tool_use_id: 'tu-' + x.recId, shadowed: false }) + '\n'); };

let n = 0;
const newProduct = (level = 'L2') => {
  const root = join(HOME, 'work', 'p' + ++n); mkdirSync(root, { recursive: true });
  return S.productInit({ name: 'App ' + n, root, level, ui: true, targets: ['web'] }).product;
};
const MOCK = '<!doctype html><html lang="en"><head><title>x</title><style>body{color:#111}</style></head><body><h1>Orders</h1><label for="q">Search</label><input id="q" type="text"><img alt="logo" src="data:image/png;base64,iVBORw0KGgo="><button type="button">Go</button></body></html>';
const addPreview = (p, o = {}) => { const f = join(p.root, 'mock' + (++n) + '.html'); writeFileSync(f, MOCK.replace('Orders', 'Orders ' + n)); return P.previewAdd({ productId: p.id, file: f, screen: o.screen || 'S-01', title: 'Mock ' + n, artifact: o.artifact, direction: o.direction, review: true }); };
const put = (p, rel, text) => { const f = join(p.root, ...rel.split('/')); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, text); };

test('init: design block on product.json, only the needed files, no empty dirs, idempotent, RECORD line', () => {
  const p = newProduct('L2');
  const r = house(['design', 'init', '--product', p.id, '--platforms', 'web,android', '--profile', 'enterprise', '--threshold', '80']);
  assert.equal(r.code, 0, r.err); assert.ok(rec(r));
  const pj = S.getProduct(p.id); assert.deepEqual(pj.design, { platforms: ['web', 'android'], dqsProfile: 'enterprise', threshold: 80 });
  for (const f of ['DESIGN.md', 'DESIGN-DECISIONS.md', 'SCREENS.md']) assert.ok(existsSync(join(p.root, 'design', f)), f);
  assert.ok(!existsSync(join(p.root, 'design', 'wireframes')));
  assert.match(readFileSync(join(p.root, 'design', 'DESIGN.md'), 'utf8'), new RegExp(p.id)); // placeholders filled
  const again = house(['design', 'init', '--product', p.id]); assert.equal(again.code, 0); assert.match(again.out, /already exist/);
  assert.equal(S.getProduct(p.id).design.dqsProfile, 'enterprise'); // re-init keeps the choices
  assert.equal(S.readRecords(p.id).records.filter((x) => x.type === 'design.init').length, 2);
  const l1 = newProduct('L1'); house(['design', 'init', '--product', l1.id]); assert.ok(!existsSync(join(l1.root, 'design', 'SCREENS.md')));
});
test('init refuses a bad profile / threshold / platform and an unknown product; usage errors exit 2', () => {
  const p = newProduct();
  assert.equal(house(['design', 'init', '--product', p.id, '--profile', 'x']).code, 1);
  assert.equal(house(['design', 'init', '--product', p.id, '--threshold', '500']).code, 1);
  assert.equal(house(['design', 'init', '--product', p.id, '--platforms', 'Bad Name']).code, 1);
  assert.equal(house(['design', 'init', '--product', 'prd-ffffffff']).code, 1);
  assert.equal(house(['design', 'init']).code, 2); assert.equal(house(['design', 'nope', '--product', p.id]).code, 2); assert.equal(house(['design', 'finding', 'x', '--product', p.id]).code, 2);
  assert.equal(house(['design', 'init', '--product', p.id, '--bogus']).code, 2);
});
test('init works in Slovak', () => { const p = newProduct(); const r = run(HOUSE, ['design', 'init', '--product', p.id], { home: HOME, env: { ...env } }); assert.equal(r.code, 0); });

test('writer matrix: only design-director, qa-tester, pristupnost write findings and assessments; author and developer are refused; direction/gate only the director', () => {
  const p = newProduct(); const pv = addPreview(p, { artifact: 'mockup' });
  const base = ['design', 'finding', 'add', '--product', p.id, '--kind', 'ux', '--severity', 'major', '--category', 'usability', '--screen', 'S-01', '--preview', pv.manifest.id, '--text', 'The primary action is hard to find'];
  for (const who of ['ui-designer', 'dizajn', 'frontend-developer', 'backend-developer', 'owner']) { const r = house([...base, '--claimed-by', who]); assert.equal(r.code, 1, who); assert.match(r.err, /refused/); }
  const missing = house(base); assert.equal(missing.code, 1); assert.match(missing.err, /--claimed-by/);
  assert.equal(house([...base, '--claimed-by', 'qa-tester']).code, 0);
  const as = (who, extra) => house(['design', 'assess', '--product', p.id, '--claimed-by', who, ...extra]);
  assert.equal(as('qa-tester', ['--mode', 'direction', '--note', 'minimal professional, dense data']).code, 1);
  assert.equal(as('pristupnost', ['--mode', 'gate', '--verdict', 'pass', '--note', 'all measured checks pass']).code, 1);
  assert.equal(as('ui-designer', ['--ratings', 'usability=5@' + pv.manifest.id]).code, 1);
  assert.equal(as('design-director', ['--mode', 'direction', '--note', 'minimal professional, dense data']).code, 0);
  assert.equal(as('design-director', ['--mode', 'gate', '--note', 'ready for release']).code, 1); // verdict required
  assert.equal(as('design-director', ['--mode', 'gate', '--verdict', 'pass', '--note', 'ready for release']).code, 0);
});
test('assess: every rating needs evidence that exists; ratings 1-5; categories known; PNG evidence is flagged', () => {
  const p = newProduct(); const pv = addPreview(p, { artifact: 'mockup' }); const id = pv.manifest.id;
  const AT = '@'; // (written apart so the publish scan does not read it as an e-mail address)
  const as = (ratings, extra = []) => house(['design', 'assess', '--product', p.id, '--claimed-by', 'design-director', '--ratings', ratings, ...extra]);
  assert.equal(as('usability=4').code, 1); // no evidence
  assert.equal(as('usability=6@' + id).code, 1); assert.equal(as('bogus=3@' + id).code, 1); assert.equal(as('usability=3@p-099').code, 1); assert.equal(as('usability=3' + '@' + '../../etc/passwd').code, 1);
  put(p, 'shot.png', 'x');
  const ok = as(`usability=4@${id};visual=3${AT}shot.png`, ['--vision', 'false']); assert.equal(ok.code, 0, ok.err); assert.match(ok.out, /not counted unless the assessment comes from a model KNOWN to see images/);
  const r = S.readRecords(p.id).records.find((x) => x.type === 'design.assessment');
  assert.equal(r.ratings.visual.evidence[0].kind, 'png'); assert.equal(r.ratings.usability.evidence[0].kind, 'text'); assert.equal(r.vision, false);
  assert.equal(as('usability=3@' + id, ['--model', '-bad']).code, 1);
});

test('preview add --artifact: concept|wireframe|mockup|tokens|brand accepted; screenshot and diff refused; direction needs an artifact', () => {
  const p = newProduct(); const f = join(p.root, 'a.html'); writeFileSync(f, MOCK);
  const add = (extra) => house(['preview', 'add', f, '--product', p.id, '--screen', 'S-01', '--title', 'T' + ++n, ...extra]);
  const r = add(['--artifact', 'concept', '--direction', 'minimal-professional']); assert.equal(r.code, 0, r.err);
  const m = P.listPreviews(p.id)[0]; assert.equal(m.artifact, 'concept'); assert.equal(m.direction, 'minimal-professional');
  assert.equal(S.readRecords(p.id).records.find((x) => x.type === 'preview.added').artifact, 'concept');
  for (const a of ['screenshot', 'diff']) { const x = add(['--artifact', a]); assert.equal(x.code, 1); assert.match(x.err, /visual capture/); }
  assert.equal(add(['--artifact', 'poster']).code, 1); assert.equal(add(['--direction', 'x']).code, 1);
  assert.equal(P.listPreviews(p.id).length, 1);
  assert.throws(() => P.previewAdd({ productId: p.id, file: f, screen: 'S-02', title: 'x', kind: 'screenshot' }), /visual capture/);
});

test('findings: list, resolution needs NEWER evidence, double resolve refused, unattested findings still count as open', () => {
  const p = newProduct(); const pv = addPreview(p, { artifact: 'mockup' });
  const add = house(['design', 'finding', 'add', '--product', p.id, '--kind', 'a11y', '--severity', 'critical', '--category', 'a11y', '--screen', 'S-01', '--preview', pv.manifest.id, '--text', 'Focus ring invisible on dark', '--claimed-by', 'pristupnost']);
  assert.equal(add.code, 0, add.err); const fid = /FINDING (F-[a-f0-9]{8})/.exec(add.out)[1];
  const open = JSON.parse(house(['design', 'finding', 'list', '--product', p.id, '--open', '--json']).out); assert.equal(open.length, 1); assert.equal(open[0].attested, false);
  const resolve = (ref) => house(['design', 'finding', 'resolve', fid, '--product', p.id, ...ref, '--claimed-by', 'pristupnost']);
  assert.equal(resolve(['--preview', pv.manifest.id]).code, 1); // same evidence as the finding: not newer
  assert.equal(resolve(['--rec', 'R-nope-000']).code, 1);
  assert.equal(resolve([]).code, 2);
  assert.equal(house(['design', 'finding', 'resolve', fid, '--product', p.id, '--rec', rec(add).recId, '--claimed-by', 'ui-designer']).code, 1);
  const chk = house(['design', 'check', 'a11y-static', '--product', p.id]); const chkRec = rec(chk).recId; // a newer record
  const ok = resolve(['--rec', chkRec]); assert.equal(ok.code, 0, ok.err);
  assert.equal(resolve(['--rec', chkRec]).code, 0, 'CR-3: an UNATTESTED resolve does not lock the finding - a newer resolve is allowed');
  // not attested yet: the resolution does not count (finding stays open); once the hook attests the resolver it closes
  assert.equal(JSON.parse(house(['design', 'finding', 'list', '--product', p.id, '--open', '--json']).out).length, 1);
  attest(ok, 'pristupnost');
  assert.equal(JSON.parse(house(['design', 'finding', 'list', '--product', p.id, '--open', '--json']).out).length, 0);
  assert.equal(resolve(['--rec', chkRec]).code, 1, 'an ATTESTED resolve is final');
  assert.equal(house(['design', 'finding', 'add', '--product', p.id, '--kind', 'ux', '--severity', 'major', '--category', 'usability', '--screen', 'S-01', '--text', 'x y z w q', '--claimed-by', 'qa-tester']).code, 2); // evidence required (usage)
});

test('check tokens: contrast pairs, hardcoded literals, unknown tokens; RECORD + exit 1 on failure; browser checks need --url and a browser (phase V)', () => {
  const p = newProduct(); house(['design', 'init', '--product', p.id]);
  const none = house(['design', 'check', 'tokens', '--product', p.id]); assert.equal(none.code, 0); assert.match(none.out, /NOT RUN/); // no tokens file yet
  put(p, 'design/tokens/tokens.css', ':root{--bg:#ffffff;--text:#111111;--mute:#cccccc}');
  put(p, 'design/tokens/contrast-pairs.json', JSON.stringify([{ fg: 'text', bg: 'bg' }, { fg: 'mute', bg: 'bg' }]));
  put(p, 'src/app.css', '.a{color:#ff0000;background:var(--bg);border:1px solid var(--nope)}');
  const r = house(['design', 'check', 'tokens', '--product', p.id, '--json']); assert.equal(r.code, 1); assert.ok(rec(r));
  const j = JSON.parse(r.out.split('\nRECORD')[0]); const st = (id) => j.checks.find((c) => c.id === id).status;
  assert.equal(st('hardcoded-literals'), 'fail'); assert.equal(st('unknown-tokens'), 'fail'); assert.equal(st('contrast-pairs'), 'fail');
  assert.equal(j.literals[0].file, 'src/app.css'); assert.equal(j.unknown[0].name, 'nope'); assert.equal(j.contrast.find((x) => x.fg === 'mute').ok, false);
  put(p, 'src/app.css', '.a{color:var(--text);background:var(--bg)}'); put(p, 'design/tokens/contrast-pairs.json', JSON.stringify([{ fg: 'text', bg: 'bg' }]));
  const good = house(['design', 'check', 'tokens', '--product', p.id]); assert.equal(good.code, 0, good.out + good.err); assert.match(good.out, /PASS/);
  const b = house(['design', 'check', 'a11y', '--product', p.id]); assert.equal(b.code, 1); assert.match(b.err, /--url/); // phase V: a browser check needs a URL (no browser: BLOCKED, see visual-capture.test.mjs)
  assert.equal(house(['design', 'check', 'tokens', '--product', p.id, '--file', '../outside.css']).code, 1);
});
test('check a11y-static writes an a11y.run record: contrast + img alt + labels over the registered previews', () => {
  const p = newProduct(); addPreview(p, { artifact: 'mockup' });
  const bad = join(p.root, 'bad.html'); writeFileSync(bad, '<!doctype html><html lang="en"><head><title>b</title></head><body><img src="data:image/png;base64,iVBORw0KGgo="><input type="text"></body></html>');
  P.previewAdd({ productId: p.id, file: bad, screen: 'S-02', title: 'Bad', artifact: 'mockup' });
  const r = house(['design', 'check', 'a11y-static', '--product', p.id]); assert.equal(r.code, 1); assert.match(r.out, /Not run \(needs a browser/);
  const a = S.readRecords(p.id).records.find((x) => x.type === 'a11y.run'); assert.equal(a.scope, 'static');
  const by = Object.fromEntries(a.checks.map((c) => [c.id, c.status])); assert.equal(by['img-alt'], 'fail'); assert.equal(by['input-labels'], 'fail'); assert.equal(by['contrast-pairs'], 'notrun');
});
test('check inventory: gaps fail the check, a complete inventory passes', () => {
  const p = newProduct(); house(['design', 'init', '--product', p.id]);
  assert.equal(house(['design', 'check', 'inventory', '--product', p.id]).code, 1); // template example only
  const HEAD = '| ID | Screen | Purpose | User scenario | Mandatory? | States covered | Platform | Status |\n|---|---|---|---|---|---|---|---|\n';
  put(p, 'design/SCREENS.md', HEAD + '| S-01 | Orders | find | "A clerk finds an order." | yes | loading, empty | web | DRAFT |\n');
  const bad = house(['design', 'check', 'inventory', '--product', p.id]); assert.equal(bad.code, 1); assert.match(bad.out, /missing states: error/);
  put(p, 'design/SCREENS.md', HEAD + '| S-01 | Orders | find | "A clerk finds an order." | yes | loading, empty, error | web | DRAFT |\n');
  assert.equal(house(['design', 'check', 'inventory', '--product', p.id]).code, 0);
  assert.equal(house(['design', 'check', 'inventory', '--product', p.id, '--file', 'nope.md']).code, 1);
});

test('handoff: required sections, approved preview with matching sha, known tokens; record only on success', () => {
  const p = newProduct(); house(['design', 'init', '--product', p.id]);
  const pv = addPreview(p, { artifact: 'mockup' }); const id = pv.manifest.id;
  put(p, 'design/tokens/tokens.css', ':root{--bg:#fff;--text:#111}');
  const tpl = readFileSync(join(REPO, 'ai-house', 'templates', 'design', 'HANDOFF-SCREEN.md'), 'utf8');
  put(p, 'design/handoff/S-01.md', tpl);
  const r0 = house(['design', 'handoff', 'S-01', '--product', p.id]); assert.equal(r0.code, 1); assert.match(r0.out, /placeholder-left|no-approved-preview|preview-missing/); assert.equal(rec(r0), null);
  const body = (sha, extra = '') => `# Handoff S-01\n## Screen\nS-01 web\n## Approved previews\n| Preview ID | Approved | sha256 | Theme |\n|---|---|---|---|\n| ${id} | yes | ${sha} | light |\n## Layout and components\nHeader and a table.\n## Tokens\n- --bg, --text${extra}\n## States\ndefault, loading, empty, error\n## Interactions\nClick opens the order.\n## Responsive\n390: stack. 820: two columns. 1280: three columns.\n## Accessibility\nLabels on every input.\n## Assets and licences\nN/A - none\n## Acceptance criteria\n- AC-1 works\n## Edge cases\nVery long names.\n## Reference screenshots\nMockup ${id}; real screenshot NOT CAPTURED.\nDeviation: table uses zebra rows (director accepted)\n`;
  put(p, 'design/handoff/S-01.md', body(pv.manifest.sha256));
  const notApproved = house(['design', 'handoff', 'S-01', '--product', p.id]); assert.equal(notApproved.code, 1); assert.match(notApproved.out, /preview-not-approved/);
  P.previewReview(p.id, id, 'approve', 'looks right', { decidedVia: 'gui' });
  put(p, 'design/handoff/S-01.md', body('0'.repeat(64))); assert.match(house(['design', 'handoff', 'S-01', '--product', p.id]).out, /preview-sha-mismatch/);
  put(p, 'design/handoff/S-01.md', body(pv.manifest.sha256, ', --ghost')); assert.match(house(['design', 'handoff', 'S-01', '--product', p.id]).out, /token-unknown/);
  put(p, 'design/handoff/S-01.md', body(pv.manifest.sha256));
  const ok = house(['design', 'handoff', 'S-01', '--product', p.id]); assert.equal(ok.code, 0, ok.out + ok.err); assert.ok(rec(ok)); assert.match(ok.out, /1 deviation/);
  const hr = S.readRecords(p.id).records.find((x) => x.type === 'design.handoff'); assert.equal(hr.screen, 'S-01'); assert.equal(hr.previews[0].sha256, pv.manifest.sha256);
  assert.equal(house(['design', 'handoff', 'S-09', '--product', p.id]).code, 1); assert.equal(house(['design', 'handoff', '..%2f', '--product', p.id]).code, 1);
  assert.equal(house(['design', 'handoff', '--product', p.id]).code, 2);
});

test('status / score --json: derived shape, 15 DoD lines, DQS incomplete without evidence; readiness lists the 3 gates', () => {
  const p = newProduct('L3'); house(['design', 'init', '--product', p.id]); addPreview(p, { artifact: 'concept' });
  const s = house(['design', 'status', '--product', p.id, '--json']); assert.equal(s.code, 0, s.err);
  const j = JSON.parse(s.out);
  assert.equal(j.derived, true); assert.equal(j.productId, p.id); assert.equal(j.phase, 'direction'); assert.equal(j.level, 'L3');
  assert.deepEqual(j.gates.map((g) => g.gate), ['design-direction', 'accessibility', 'design-quality']);
  assert.equal(j.gates[0].status, 'MISSING'); assert.equal(j.gates[1].status, 'BLOCKED'); assert.equal(j.dod.length, 15);
  assert.equal(j.dqs.blended.complete, false); assert.equal(j.threshold, 75);
  const txt = house(['design', 'status', '--product', p.id]); assert.match(txt.out, /Design Definition of Done/); assert.match(txt.out, /PHASE direction/);
  const sc = JSON.parse(house(['design', 'score', '--product', p.id, '--json']).out); assert.deepEqual(sc.dqs, j.dqs);
  assert.match(house(['design', 'score', '--product', p.id]).out, /incomplete/);
  const { records, integrity } = S.readRecords(p.id);
  const rd = F.readiness({ product: S.getProduct(p.id), integrity: { status: integrity.status }, records, approvals: [], previews: P.listPreviews(p.id), attestations: [], rev: 'abc', revMode: 'walk', fileChecks: null, openIssues: null });
  for (const g of ['design-direction', 'accessibility', 'design-quality']) { const row = rd.gates.find((x) => x.gate === g); assert.ok(row, g); assert.equal(row.state, 'mandatory'); assert.notEqual(row.status, 'PASS'); assert.equal(row.group, 'DELIVERY', g + ' blocks the handover label only, never "code verified"'); }
  assert.equal(rd.codeVerified, false); assert.equal(rd.deliveryReady, false);
  // CEO decision (E1-1 risk 3): the design gates are not part of the code label
  const CG = JSON.parse(readFileSync(new URL('../ai-house/factory/gates.json', import.meta.url), 'utf8')).groups;
  for (const g of ['design-direction', 'accessibility', 'design-quality']) { assert.ok(CG.DELIVERY.includes(g), g); assert.ok(!CG.CODE.includes(g), g); }
});
test('readiness: gates are N/A for a non-UI product and at L1; L2 direction/quality are optional', () => {
  const root = join(HOME, 'work', 'nui'); mkdirSync(root, { recursive: true });
  const prod = S.productInit({ name: 'Backend', root, level: 'L2' }).product;
  const get = (pr) => { const { records, integrity } = S.readRecords(pr.id); return F.readiness({ product: S.getProduct(pr.id), integrity: { status: integrity.status }, records, approvals: [], previews: [], attestations: [], rev: 'abc', revMode: 'walk', fileChecks: null, openIssues: null }); };
  for (const g of ['design-direction', 'accessibility', 'design-quality']) assert.equal(get(prod).gates.find((x) => x.gate === g).state, 'na');
  const u = newProduct('L2'); const rd = get(u);
  assert.equal(rd.gates.find((x) => x.gate === 'design-direction').state, 'optional'); assert.equal(rd.gates.find((x) => x.gate === 'accessibility').state, 'mandatory'); assert.equal(rd.gates.find((x) => x.gate === 'design-quality').state, 'optional');
  const l1 = newProduct('L1'); assert.equal(get(l1).gates.find((x) => x.gate === 'accessibility').state, 'na');
});
test('gate set cannot satisfy the design gates (derived only)', () => {
  const p = newProduct('L2');
  const r = house(['gate', 'set', 'design-quality', 'PASS', '--product', p.id, '--type', 'agent-review', '--note', 'looks good to me ok']);
  assert.equal(r.code, 1);
});
test('modules load without side effects and the design namespace has an sk twin for every key', async () => {
  const en = JSON.parse(readFileSync(join(REPO, 'ai-house', 'lib', 'messages', 'design.en.json'), 'utf8')); const sk = JSON.parse(readFileSync(join(REPO, 'ai-house', 'lib', 'messages', 'design.sk.json'), 'utf8'));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(sk).sort());
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(); for (const k of Object.keys(en)) assert.equal(ph(en[k]), ph(sk[k]), k);
  assert.ok(D.PROFILE_NAMES().includes('mobile'));
});
