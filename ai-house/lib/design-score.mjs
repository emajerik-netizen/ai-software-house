// AI Software House - Design Quality Score, design analysis, the 3 design gates and the Design Definition of Done
// (Extension 5, slice E1-1; plan 3.4 / 3.2 / MASTER-PROMPT 102-103). PURE and deterministic: no clock, no disk (except the one data file), no network.
// Everything here is DERIVED from chain records, previews, approvals and attestations - nothing is stored. factory.mjs readiness() calls designGates().
//   computeDqs(...)       the score (measured and assessed kept apart, coverage, "incomplete" below minCoverage)
//   analyzeDesign(...)    chain records -> { checks, assessments, findings, ... }
//   designGateRow(...)    one gate row (PASS | FAIL | BLOCKED | MISSING | UNVERIFIED | NA)
//   designStatus(...)     phase + gates + DQS + findings + the 15 DoD lines (the `design status --json` shape)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
let profiles = null;
export function loadProfiles() {
  if (!profiles) profiles = JSON.parse(readFileSync(join(here, '..', 'factory', 'design-profiles.json'), 'utf8'));
  return profiles;
}
export const DESIGN_GATES = ['design-direction', 'accessibility', 'design-quality'];
// writers of design.finding / design.finding.resolved / design.assessment (plan 3.2): attested agents; the author (ui-designer) and the developer never judge
export const ASSESSOR_AGENTS = ['design-director', 'qa-tester', 'pristupnost'];
export const DIRECTOR_AGENTS = ['design-director'];
export const CATEGORIES = () => loadProfiles().categories;
export const FINDING_KINDS = ['visual', 'a11y', 'ux', 'consistency', 'platform'];
export const SEVERITIES = ['critical', 'major', 'minor'];
export const CHECK_RECORD_TYPES = ['a11y.run', 'design.check', 'visual.test'];
// the records readiness / status / the Factory tab must load attestations for (CR-1 / SEC-M4): everything the design analysis judges
export const isDesignRecord = (r) => !!r && typeof r.type === 'string' && (r.type.startsWith('design.') || r.type === 'a11y.run' || r.type === 'visual.test');
// checks that are a fact for the Definition of Done only - never a measured usability result (CR-6)
export const NON_MEASURED_CHECKS = ['inventory-complete'];
const r1 = (x) => Math.round(x * 1000) / 10; // 0..1 -> percent with one decimal

// ---------------------------------------------------------------- DQS
// measured:  { cat: { passed, failed } }   (absent / 0 total = null: no applicable check ran)
// assessed:  { cat: { rating 1-5, evidence:[{ref,kind}], vision: true|false|'unknown' } }  (already restricted to attested assessments)
export function computeDqs({ profile = 'default', measured = {}, assessed = {}, threshold } = {}) {
  const P = loadProfiles(); const name = Object.hasOwn(P.profiles, profile) ? profile : 'default'; const weights = P.profiles[name];
  const cats = {}; let wAll = 0;
  for (const c of P.categories) {
    const w = weights[c] ?? 0; wAll += w;
    const mc = measured[c]; const tot = mc ? (mc.passed || 0) + (mc.failed || 0) : 0;
    const m = tot > 0 ? mc.passed / tot : null;
    const ac = assessed[c]; let a = null; let aReason = null;
    if (ac && Number.isFinite(ac.rating)) {
      if (P.visionCategories.includes(c) && ac.vision !== true) aReason = 'no-vision'; // SEC-M1: a visual category counts only when the assessor is KNOWN to see images, whatever evidence it cites
      else a = (Math.min(5, Math.max(1, ac.rating)) - 1) / 4;
    }
    const s = m !== null && a !== null ? (m + a) / 2 : m !== null ? m : a;
    cats[c] = { weight: w, measured: { value: m === null ? null : r1(m), passed: mc?.passed || 0, failed: mc?.failed || 0 }, assessed: { value: a === null ? null : r1(a), rating: ac?.rating ?? null, evidenceCount: ac?.evidence?.length || 0, ...(aReason ? { reason: aReason } : {}) }, score: s === null ? null : r1(s), _m: m, _a: a, _s: s };
  }
  const agg = (key) => { let num = 0; let den = 0; for (const c of P.categories) { const v = cats[c][key]; if (v !== null) { num += cats[c].weight * v; den += cats[c].weight; } } return { value: den ? r1(num / den) : null, raw: den ? (100 * num) / den : null, coverage: wAll ? Math.round((100 * den) / wAll) : 0 }; };
  const measuredAgg = agg('_m'); const assessedAgg = agg('_a'); const blendedAgg = agg('_s');
  const thr = Number.isFinite(threshold) ? threshold : P.defaultThreshold;
  const complete = blendedAgg.value !== null && blendedAgg.coverage >= P.minCoverage;
  for (const c of P.categories) { delete cats[c]._m; delete cats[c]._a; delete cats[c]._s; }
  return {
    profile: name, weights: { ...weights }, threshold: thr, categories: cats,
    measured: { value: measuredAgg.value, coverage: measuredAgg.coverage, label: 'measured' },
    assessed: { value: assessedAgg.value, coverage: assessedAgg.coverage, label: 'ai-subjective' },
    blended: { value: complete ? blendedAgg.value : null, rawValue: blendedAgg.value, exact: blendedAgg.raw, coverage: blendedAgg.coverage, complete, label: complete ? 'complete' : 'incomplete', minCoverage: P.minCoverage },
    meetsThreshold: complete ? blendedAgg.raw >= thr : null, // CR-10: the UNROUNDED score against the threshold (74.96 is not 75)
  };
}

// ---------------------------------------------------------------- analysis of the chain
const normStatus = (s) => (s === 'pass' || s === 'PASS' ? 'pass' : s === 'fail' || s === 'FAIL' ? 'fail' : s === 'na' || s === 'NA' || s === 'n/a' ? 'na' : 'notrun');
/**
 * input = { product, records (chain records with .valid, in chain order), previews, approvals, attest: (rec) => attestation|null, rev, level, ui }
 * -> { checks: {"cat:id": {id, category, status, recId, seq, detail?}}, assessments[], findings[], open[], resolved[], a11y, previews }
 */
export function analyzeDesign(input) {
  const { product = {}, records = [], previews = [], approvals = [], attest = () => null, rev = null, builders = [] } = input;
  const good = records.filter((r) => r && r.valid !== false);
  const builderSet = new Set((builders || []).filter(Boolean));
  // SEC-L9: the attested agent type must be an allowed one, EQUAL to the claimed one, and must not be who built this version (independence)
  // The builder exclusion applies to POSITIVE judgments only (assessments, statements, resolves, settings): a builder may still FILE a finding (NEW-1)
  const attOk = (rec, agents, { judge = true } = {}) => { let a = null; try { a = attest(rec); } catch { a = null; } return !!(a && !a.shadowed && agents.includes(a.agent_type) && a.agent_type === rec.claimedBy && !(judge && builderSet.has(a.agent_type))) ? a : null; };
  // SEC-M2: product.design is the FIRST init; a later change counts only when an attested design-director wrote it (`design init` re-run with --claimed-by)
  const design = { ...(product.design || {}) }; let designChanges = 0;
  const P0 = loadProfiles();
  for (const r of good) if (r.type === 'design.init' && r.change === true && attOk(r, DIRECTOR_AGENTS)) {
    if (typeof r.dqsProfile === 'string' && Object.hasOwn(P0.profiles, r.dqsProfile)) design.dqsProfile = r.dqsProfile;
    if (Number.isInteger(r.threshold) && r.threshold >= 1 && r.threshold <= 100) design.threshold = r.threshold;
    if (typeof r.systemPath === 'string') design.systemPath = r.systemPath;
    if (Array.isArray(r.platforms)) design.platforms = r.platforms;
    designChanges++;
  }
  // SCOPED scoring (CR-fix 1): a check result belongs to a SCOPE (a browser check: the URL it ran on; a static check: the record kind). Inside one scope the latest run wins (a re-run
  // of the same scope may fix or break it); ACROSS scopes the WORST status of the id counts (fail > pass > na > notrun). So an `na` / `notrun` result of another scope (a blank page,
  // `design check a11y-static` without previews, a run on another URL) can never wash away a measured FAIL.
  const STATUS_RANK = { fail: 3, pass: 2, na: 1, notrun: 0 };
  const perScope = {}; // 'cat:id' -> Map(scopeKey -> entry)
  // SEC-M3: a record written by an ad-hoc run (caller-chosen --file / --pairs) never counts
  for (const r of good) if (CHECK_RECORD_TYPES.includes(r.type) && Array.isArray(r.checks) && r.adhoc !== true) for (const c of r.checks) {
    if (!c || typeof c.id !== 'string' || typeof c.category !== 'string') continue;
    const scopeKey = c.scope ? 'url:' + String(c.scope) : [r.type, r.scope || r.check || '', Array.isArray(r.urls) ? [...r.urls].sort().join(',') : ''].join('|');
    const key = c.category + ':' + c.id;
    (perScope[key] ||= new Map()).set(scopeKey, { id: c.id, category: c.category, status: normStatus(c.status), recId: r.recId, seq: r.seq, ...(c.detail ? { detail: String(c.detail).slice(0, 200) } : {}) });
  }
  const checks = {};
  for (const [key, m] of Object.entries(perScope)) {
    const all = [...m.values()]; let best = all[0];
    for (const e of all) if (STATUS_RANK[e.status] > STATUS_RANK[best.status] || (STATUS_RANK[e.status] === STATUS_RANK[best.status] && e.seq > best.seq)) best = e;
    checks[key] = { ...best, ...(all.length > 1 ? { scopes: all.length } : {}) };
  }
  const assessments = [];
  for (const r of good) if (r.type === 'design.assessment') {
    const a = attOk(r, ASSESSOR_AGENTS); const mode = r.mode || 'assessment';
    const dir = (mode === 'direction' || mode === 'gate') ? attOk(r, DIRECTOR_AGENTS) : null;
    assessments.push({ recId: r.recId, seq: r.seq, ts: r.ts, mode, claimedBy: r.claimedBy || null, attested: !!a, agent: a ? a.agent_type : null, director: !!dir, verdict: r.verdict || null, ratings: r.ratings || {}, vision: r.vision === true ? true : r.vision === false ? false : 'unknown', note: r.note || '' });
  }
  const counted = assessments.filter((a) => a.attested && a.mode === 'assessment');
  const assessed = {};
  for (const a of counted) for (const [c, v] of Object.entries(a.ratings)) if (v && Number.isFinite(v.rating)) assessed[c] = { rating: v.rating, evidence: Array.isArray(v.evidence) ? v.evidence : [], vision: a.vision, recId: a.recId };
  const byId = new Map(); const findings = [];
  for (const r of good) if (r.type === 'design.finding' && typeof r.findingId === 'string' && !byId.has(r.findingId)) {
    const f = { findingId: r.findingId, recId: r.recId, seq: r.seq, ts: r.ts, kind: r.kind, severity: r.severity, category: r.category, screen: r.screen, evidence: r.evidence || null, text: r.text || '', claimedBy: r.claimedBy || null, attested: !!attOk(r, ASSESSOR_AGENTS, { judge: false }), open: true, resolution: null };
    byId.set(f.findingId, f); findings.push(f);
  }
  for (const r of good) if (r.type === 'design.finding.resolved') {
    const f = byId.get(r.findingId); if (!f || !f.open) continue;
    if (!(r.seq > f.seq) || !r.evidence || !attOk(r, ASSESSOR_AGENTS)) continue; // newer evidence + an attested assessor; anything else leaves the finding open (a LATER attested resolve may still close it, CR-3)
    if (!relatedEvidence(f, r.evidence, { records: good, previews })) continue; // SEC-L1
    f.open = false; f.resolution = { recId: r.recId, ts: r.ts, evidence: r.evidence, note: r.note || '' };
  }
  const open = findings.filter((f) => f.open);
  const myApprovals = approvals.filter((a) => (a.subject || {}).productId === product.id);
  const approved = (stage) => myApprovals.filter((a) => a.kind === 'design' && a.status === 'APPROVED' && (a.decidedVia === 'gui' || (a.decidedVia === 'chat' && !!a.decisionQuote)) && (a.subject || {}).stage === stage);
  const heads = previews.filter((p) => !p.supersededBy);
  return { checks, assessments, assessed, findings, open, openAttested: open.filter((f) => f.attested), openUnverified: open.filter((f) => !f.attested), resolved: findings.filter((f) => !f.open), approved, myApprovals, heads, previews, rev, design, designChanges };
}
// SEC-L1: a resolution counts only when its evidence is about THIS finding: a preview of the same screen, the same file, or a newer check record
export function relatedEvidence(f, ev, { records = [], previews = [] } = {}) {
  if (!f || !ev) return false;
  if (ev.recId) { const r = records.find((x) => x.recId === ev.recId); return !!r && CHECK_RECORD_TYPES.includes(r.type) && r.adhoc !== true && r.seq > f.seq; }
  if (ev.previewId) { const m = previews.find((p) => p.id === ev.previewId); return !!m && String(m.screen || '').toLowerCase() === String(f.screen || '').toLowerCase(); }
  if (ev.file) return !!f.evidence && f.evidence.file === ev.file;
  return false;
}
// measured per category from the latest check of every id
export function measuredOf(A) {
  const m = {};
  for (const c of Object.values(A.checks)) { if (c.status === 'notrun' || c.status === 'na' || NON_MEASURED_CHECKS.includes(c.id)) continue; (m[c.category] ||= { passed: 0, failed: 0 })[c.status === 'pass' ? 'passed' : 'failed']++; }
  return m;
}

// ---------------------------------------------------------------- gates (plan 3.4)
// ctx = { level, state: 'mandatory'|'optional', profile, threshold, rev }
export function designGateRow(gate, A, ctx) {
  const P = loadProfiles(); const L3 = ctx.level === 'L3' || ctx.level === 'L4';
  if (gate === 'design-direction') {
    const note = A.assessments.filter((a) => a.mode === 'direction' && a.attested && a.director && a.note).pop();
    const ap = A.approved('direction').pop();
    if (ap) {
      const pid = (ap.subject || {}).previewId; // SEC-L8 / CR-12: the direction approval must be about a concept preview (an approval with no preview, or about a mock-up, proves nothing)
      if (!pid || !A.previews.some((p) => p.id === pid && p.artifact === 'concept')) return { status: 'UNVERIFIED', reason: 'approval-preview-not-a-concept', via: 'owner', approvalId: ap.id };
      return { status: 'PASS', via: 'owner', approvalId: ap.id, channel: ap.decidedVia === 'chat' ? 'chat' : 'gui' };
    }
    if (A.myApprovals.some((a) => a.kind === 'design' && (a.subject || {}).stage === 'direction' && a.status === 'REJECTED')) return { status: 'FAIL', reason: 'direction-rejected' };
    if (!L3 && note) return { status: 'PASS', via: 'director-note', recId: note.recId };
    return { status: 'MISSING', reason: L3 ? 'no-direction-approval' : 'no-direction-note' };
  }
  const req = P.a11yRequiredChecks;
  const a11y = Object.values(A.checks).filter((c) => c.category === 'a11y');
  const failedIds = [...new Set(a11y.filter((c) => c.status === 'fail').map((c) => c.id))].sort();
  const notRunIds = req.filter((id) => !a11y.some((c) => c.id === id && (c.status === 'pass' || c.status === 'na'))).filter((id) => !failedIds.includes(id)); // 'na' = nothing to check (CR-13) satisfies the item, but is never counted as a measured pass
  if (gate === 'accessibility') {
    if (failedIds.length) return { status: 'FAIL', reason: 'a11y-check-failed', detail: failedIds.join(', ') };
    if (notRunIds.length) return { status: 'BLOCKED', reason: P.a11yBrowserChecks.some((id) => notRunIds.includes(id)) ? 'a11y-browser-checks-not-run' : 'a11y-not-run', detail: notRunIds.join(', '), hint: 'phase-v' };
    return { status: 'PASS', via: 'measured' };
  }
  // design-quality
  const conditions = [];
  const crit = A.open.filter((f) => f.attested && f.severity === 'critical' && P.criticalBlockCategories.includes(f.category)); // SEC-L2: only an ATTESTED finding blocks (an unattested one is shown as unverified)
  conditions.push({ id: 'no-critical-finding', status: crit.length ? 'FAIL' : 'PASS', ...(crit.length ? { detail: crit.map((f) => f.findingId).join(', ') } : {}) });
  const acc = designGateRow('accessibility', A, ctx);
  conditions.push({ id: 'a11y-measured', status: acc.status === 'PASS' ? 'PASS' : acc.status === 'FAIL' ? 'FAIL' : 'BLOCKED', ...(acc.detail ? { detail: acc.detail } : {}) });
  const dqs = computeDqs({ profile: ctx.profile, threshold: ctx.threshold, measured: measuredOf(A), assessed: A.assessed });
  conditions.push({ id: 'dqs-threshold', status: dqs.meetsThreshold === null ? 'BLOCKED' : dqs.meetsThreshold ? 'PASS' : 'FAIL', detail: dqs.blended.complete ? `${dqs.blended.value} / ${dqs.threshold}` : `incomplete (coverage ${dqs.blended.coverage}% < ${dqs.blended.minCoverage}%)` });
  const stmt = A.assessments.filter((a) => a.mode === 'gate' && a.attested && a.director).pop();
  conditions.push({ id: 'director-statement', status: !stmt ? 'MISSING' : stmt.verdict === 'pass' ? 'PASS' : 'FAIL', ...(stmt ? { recId: stmt.recId } : {}) });
  if (ctx.state === 'mandatory' && L3) {
    const fin = A.approved('final'); const cur = fin.filter((a) => (a.subject || {}).rev && (a.subject || {}).rev === ctx.rev);
    conditions.push({ id: 'owner-final-approval', status: cur.length ? 'PASS' : fin.length ? 'STALE' : 'MISSING', ...(cur.length ? { channel: cur[cur.length - 1].decidedVia === 'chat' ? 'chat' : 'gui' } : {}) });
  }
  const has = (s) => conditions.some((c) => c.status === s);
  if (has('FAIL')) { const f = conditions.find((c) => c.status === 'FAIL'); return { status: 'FAIL', reason: f.id, ...(f.detail ? { detail: f.detail } : {}), conditions }; }
  if (has('BLOCKED')) { const f = conditions.find((c) => c.status === 'BLOCKED'); return { status: 'BLOCKED', reason: f.id, ...(f.detail ? { detail: f.detail } : {}), conditions, hint: f.id === 'a11y-measured' && acc.hint ? acc.hint : 'needs-vision-or-owner' }; }
  if (has('MISSING') || has('STALE')) { const f = conditions.find((c) => c.status === 'MISSING' || c.status === 'STALE'); return { status: f.status === 'STALE' ? 'STALE' : 'MISSING', reason: f.status === 'STALE' ? 'final-approval-for-older-rev' : f.id === 'owner-final-approval' ? 'no-final-approval' : 'no-director-statement', conditions }; }
  return { status: 'PASS', via: 'measured+assessed', conditions };
}
// all three rows for `design status` (applicability computed by the caller from gates.json: { gate: { state, reason } })
export function designGates(A, { level, applic = {}, profile, threshold, rev }) {
  return DESIGN_GATES.map((g) => {
    const ap = applic[g] || { state: 'mandatory' };
    if (ap.state === 'na') return { gate: g, state: 'na', status: 'NA', reason: ap.reason || 'not-applicable', ...(ap.via ? { via: ap.via } : {}), ...(ap.recId ? { recId: ap.recId } : {}) };
    return { gate: g, state: ap.state, ...designGateRow(g, A, { level, state: ap.state, profile, threshold, rev }) };
  });
}

// ---------------------------------------------------------------- derived phase
export const PHASES = ['not-started', 'discovery', 'direction', 'screens', 'system', 'handoff', 'review', 'done'];
export function derivePhase({ product, A, facts = {}, handoffs = [], gates = [] }) {
  let i = 0; const reach = (p) => { i = Math.max(i, PHASES.indexOf(p)); };
  if (product?.design) reach('discovery');
  if (A.previews.some((p) => p.artifact === 'concept')) reach('direction');
  if ((facts.inventory && facts.inventory.screens > 0) || A.previews.some((p) => ['wireframe', 'mockup'].includes(p.artifact))) reach('screens');
  if (A.previews.some((p) => p.artifact === 'tokens') || (facts.tokensFiles || []).length) reach('system');
  if (handoffs.length) reach('handoff');
  if (A.assessments.some((a) => a.attested) || A.findings.length) reach('review');
  if (gates.some((g) => g.gate === 'design-quality' && g.status === 'PASS')) reach('done');
  return PHASES[i];
}

// ---------------------------------------------------------------- Design Definition of Done (MASTER-PROMPT 103, templates/design/DESIGN.md section 8)
export const DOD_IDS = ['direction', 'inventory', 'designs', 'system', 'assets', 'scenarios', 'implemented', 'sizes', 'a11y', 'screenshots', 'review', 'critical', 'limits', 'handoff', 'statement'];
const GATE_TO_DOD = { PASS: 'PASS', FAIL: 'FAIL', BLOCKED: 'BLOCKED', NA: 'N/A' };
/** facts = { inventory: checkInventory()|null, designMd: bool, knownLimits: bool, tokensFiles: [rel], assetsDir: bool }, handoffs = [screen ids with a design.handoff record] */
export function dodLines({ ui = true, A, gates, facts = {}, handoffs = [] }) {
  const L = (id, status, reason = null, detail = null) => ({ id, n: DOD_IDS.indexOf(id) + 1, status, ...(reason ? { reason } : {}), ...(detail ? { detail } : {}) });
  if (!ui) return DOD_IDS.map((id) => L(id, 'N/A', 'not-ui'));
  const g = (id) => gates.find((x) => x.gate === id) || { status: 'NA' };
  const inv = facts.inventory || null; const real = inv && inv.screens > 0;
  const lines = [];
  const dir = g('design-direction');
  lines.push(L('direction', dir.status === 'PASS' ? 'PASS' : dir.status === 'NA' ? 'N/A' : dir.status === 'FAIL' ? 'FAIL' : 'FAIL', dir.reason || null));
  lines.push(!inv ? L('inventory', 'FAIL', 'no-screens-file') : !real ? L('inventory', 'FAIL', 'no-screens') : inv.problems.length ? L('inventory', 'FAIL', 'inventory-problems') : L('inventory', 'PASS', null, `${inv.screens} screens`));
  const designPrev = A.heads.filter((p) => ['wireframe', 'mockup'].includes(p.artifact));
  if (!real) lines.push(designPrev.length ? L('designs', 'PASS', null, `${designPrev.length} previews`) : L('designs', 'FAIL', 'no-wireframes-or-mockups'));
  else {
    const missing = (facts.screenNames || []).filter((s) => !designPrev.some((p) => [s.id, s.name].map((x) => String(x).toLowerCase()).includes(String(p.screen).toLowerCase()))).map((s) => s.id);
    lines.push(missing.length ? L('designs', 'FAIL', 'screens-without-design', missing.slice(0, 10).join(', ')) : L('designs', 'PASS'));
  }
  lines.push((facts.tokensFiles || []).length || A.heads.some((p) => p.artifact === 'tokens') ? L('system', 'PASS') : L('system', 'FAIL', 'no-tokens'));
  lines.push(A.heads.some((p) => p.artifact === 'brand') || facts.assetsDir ? L('assets', 'BLOCKED', 'licences-not-machine-verifiable', 'owner or design director verifies licences') : L('assets', 'N/A', 'no-brand-assets'));
  lines.push(!real ? L('scenarios', 'FAIL', 'no-screens') : inv.gaps.scenario.length ? L('scenarios', 'FAIL', 'mandatory-without-scenario', inv.gaps.scenario.map((x) => x.id).join(', ')) : L('scenarios', 'PASS'));
  if (!real) lines.push(L('implemented', 'FAIL', 'no-screens'));
  else {
    const impl = (facts.screenNames || []).filter((s) => s.status === 'IMPLEMENTED');
    if (!impl.length) lines.push(L('implemented', 'FAIL', 'no-implemented-screens'));
    else if (inv.gaps.states.length) lines.push(L('implemented', 'FAIL', 'states-missing', inv.gaps.states.map((x) => x.id + ':' + x.missing.join('/')).join(', ').slice(0, 160)));
    else lines.push(L('implemented', 'PASS', null, `${impl.length} implemented`));
  }
  const resp = Object.values(A.checks).filter((c) => c.category === 'responsive');
  lines.push(resp.some((c) => c.status === 'fail') ? L('sizes', 'FAIL', 'responsive-check-failed') : resp.some((c) => c.status === 'pass') ? L('sizes', 'PASS') : L('sizes', 'BLOCKED', 'not-run', 'run: house.mjs design check responsive --url <loopback url> (390 / 820 / 1280 px)'));
  const a11y = g('accessibility'); lines.push(L('a11y', GATE_TO_DOD[a11y.status] || 'FAIL', a11y.reason || null, a11y.detail || null));
  lines.push(A.previews.some((p) => p.kind === 'screenshot') ? L('screenshots', 'PASS') : L('screenshots', 'BLOCKED', 'no-real-screenshots', 'run: house.mjs design visual capture --url <loopback url> --screen <name> --fixture <name>'));
  // CR-9: an independent VISUAL review = the design-director who can see images (vision === true), or the owner's review (a GUI-approved design approval of stage review / final)
  const rev = A.assessments.filter((a) => a.attested && a.mode === 'assessment' && a.agent === 'design-director' && a.vision === true);
  const ownerRev = A.approved('final').filter((a) => (a.subject || {}).rev && (a.subject || {}).rev === A.rev); const ownerOld = A.approved('final').length > 0;
  lines.push(rev.length ? L('review', 'PASS', null, rev[rev.length - 1].agent) : ownerRev.length ? L('review', 'PASS', 'owner-review') : ownerOld ? L('review', 'FAIL', 'final-approval-for-older-rev') : L('review', 'FAIL', A.assessments.some((a) => a.attested && a.mode === 'assessment') ? 'review-needs-vision-or-owner' : 'no-attested-review'));
  const critical = A.open.filter((f) => f.attested && f.severity === 'critical'); const unverified = A.open.filter((f) => !f.attested && f.severity === 'critical');
  lines.push(critical.length ? L('critical', 'FAIL', 'open-critical-findings', critical.map((f) => f.findingId).join(', ')) : unverified.length ? L('critical', 'BLOCKED', 'unverified-critical-findings', unverified.map((f) => f.findingId).join(', ')) : L('critical', 'PASS'));
  lines.push(facts.knownLimits ? L('limits', 'PASS') : L('limits', 'FAIL', facts.designMd ? 'no-known-limits-section' : 'no-design-md'));
  if (real) {
    const need = (facts.screenNames || []).filter((s) => s.status === 'IMPLEMENTED' || s.status === 'APPROVED').map((s) => s.id);
    const miss = need.filter((id) => !handoffs.includes(id));
    lines.push(!need.length ? L('handoff', handoffs.length ? 'PASS' : 'FAIL', handoffs.length ? null : 'no-handoff') : miss.length ? L('handoff', 'FAIL', 'screens-without-handoff', miss.join(', ')) : L('handoff', 'PASS'));
  } else lines.push(handoffs.length ? L('handoff', 'PASS') : L('handoff', 'FAIL', 'no-handoff'));
  const stmt = A.assessments.filter((a) => a.mode === 'gate' && a.attested && a.director).pop();
  lines.push(!stmt ? L('statement', 'FAIL', 'no-director-statement') : stmt.verdict === 'pass' ? L('statement', 'PASS') : L('statement', 'FAIL', 'director-recommends-' + (stmt.verdict || 'fail')));
  return lines;
}

/**
 * The `design status --json` shape. input = analyzeDesign input + { facts, handoffs, applic, profile, threshold }
 */
export function designStatus(input) {
  const { product = {}, level = null, ui = true, facts = {}, handoffs = [], applic = {}, rev = null } = input;
  const A = analyzeDesign(input);
  const d = A.design || {}; const profile = input.profile || d.dqsProfile || 'default'; const threshold = Number.isFinite(input.threshold) ? input.threshold : Number.isFinite(d.threshold) ? d.threshold : loadProfiles().defaultThreshold;
  const dqs = computeDqs({ profile, threshold, measured: measuredOf(A), assessed: A.assessed });
  const gates = ui ? designGates(A, { level, applic, profile, threshold, rev }) : DESIGN_GATES.map((g) => ({ gate: g, state: 'na', status: 'NA', reason: 'not-ui' }));
  const dod = dodLines({ ui, A, gates, facts, handoffs });
  const sev = (k) => A.open.filter((f) => f.severity === k).length;
  const notes = [];
  if (!product.design) notes.push('design-not-initialised');
  if (A.assessments.some((a) => !a.attested)) notes.push('assessment-not-attested');
  if (A.findings.some((f) => !f.attested)) notes.push('finding-not-attested');
  if (threshold < loadProfiles().defaultThreshold) notes.push('threshold-below-default'); // SEC-M2: a lowered bar is always visible
  if (A.designChanges) notes.push('design-settings-changed');
  if (input.staleHandoffs && input.staleHandoffs.length) notes.push('handoff-changed');
  if (!dqs.blended.complete) notes.push('dqs-incomplete');
  return { schema: 1, productId: product.id || null, derived: true, ui, level, rev, phase: derivePhase({ product, A, facts, handoffs, gates }), profile, threshold, gates, dqs,
    findings: { total: A.findings.length, open: A.open.length, openUnverified: A.openUnverified.length, openCritical: sev('critical'), openMajor: sev('major'), openMinor: sev('minor'), resolved: A.resolved.length },
    dod, dodSummary: { pass: dod.filter((x) => x.status === 'PASS').length, fail: dod.filter((x) => x.status === 'FAIL').length, blocked: dod.filter((x) => x.status === 'BLOCKED').length, na: dod.filter((x) => x.status === 'N/A').length },
    checks: Object.values(A.checks).sort((a, b) => (a.category + a.id).localeCompare(b.category + b.id)).map(({ id, category, status, recId, detail }) => ({ id, category, status, recId, ...(detail ? { detail } : {}) })),
    assessments: A.assessments.map(({ recId, mode, agent, attested, verdict, vision }) => ({ recId, mode, agent, attested, verdict, vision })), design: { dqsProfile: profile, threshold, ...(d.systemPath ? { systemPath: d.systemPath } : {}) }, notes };
}
