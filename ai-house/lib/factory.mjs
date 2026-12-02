// AI Software House - factory readiness + gate writing (Extension 4, slice P1c, plan 2.3, 3.6-3.8).
//   readiness(input)     PURE and deterministic: the same input gives the same output (AC-07). No clock, no git, no disk, no network.
//   gateSet(...)         the `gate set` writer path (agent-review / declared / simulation / informational N/A), enforces the evidence-type matrix
//   ownerDecide(...)     the dashboard-only writer (manual-owner N/A); the server passes channel 'gui'
//   recordEnvironment()  the env-probe writer
//   readAttestations / attestationFor   the hook's `factory.attested` events (plan 2.3)   ·   chosenRecords / fileRefsOf / attestationIdsOf: ONE rule for the judged records
// Readiness is DERIVED evidence, not proof (threat model, plan section 0): it protects against accidents and shortcuts, not against a program written to forge files.
import { readFileSync, readdirSync, lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isInside } from './platform.mjs';
import { createHash } from 'node:crypto';
import * as S from './factory-store.mjs';
import { computeRev, TOO_LARGE } from './rev.mjs';
import { redactNote } from './redact.mjs';
import { DESIGN_GATES, analyzeDesign, designGateRow, isDesignRecord } from './design-score.mjs';

const err = (code, message, vars) => new S.StoreError(code, message, vars);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const argvHashOf = (argv) => sha256(S.canonical(argv));
export const ATTEST_WINDOW_MS = 120000;
export const VERDICTS = ['PASS', 'FAIL', 'BLOCKED', 'NA'];
const EXEC_TYPES = ['local-build', 'local-run', 'cross-build', 'adhoc'];
const COMMAND_GATES = new Set(['build', 'unit-tests', 'package']); // gates whose record must come from the LOCKED argv

// ---------------------------------------------------------------- attestation (plan 2.3)
// Reads the `factory.attested` events (hook-written). Without `recIds`: the last `months` monthly files. With `recIds` (the ids of the records readiness will
// actually judge): ALL monthly files, keeping only those ids - an old PASS is still attested months later (CR-7). -> [{ recId, nonceHash, ts, agent_type, agent_id, shadowed, tool_use_id, session_id }]
export function readAttestations({ eventsDir = join(S.aihRoot(), 'events'), months = 3, recIds = null } = {}) {
  let files = []; try { files = readdirSync(eventsDir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort(); } catch { return []; }
  if (recIds && !recIds.length) return [];
  const want = recIds ? new Set(recIds) : null; if (!want) files = files.slice(-months);
  const out = [];
  for (const f of files) {
    let text; try { text = readFileSync(join(eventsDir, f), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.includes('factory.attested')) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e && e.type === 'factory.attested' && typeof e.recId === 'string' && typeof e.nonceHash === 'string' && (!want || want.has(e.recId))) out.push({ recId: e.recId, nonceHash: e.nonceHash, ts: e.ts, agent_type: e.agent_type || null, agent_id: e.agent_id || null, shadowed: e.shadowed === true, tool_use_id: typeof e.tool_use_id === 'string' ? e.tool_use_id : null, session_id: e.session_id || null });
    }
  }
  return out;
}
// The FIRST attestation (by ts) whose recId and nonce hash match the record, within [start - 120 s, record ts + 120 s] and with a tool_use_id.
// (`start` = the run's start for exec records: `exec start` is attested when it returns, the final record is written much later.)
export function attestationFor(rec, attestations) {
  if (!rec || !Array.isArray(attestations)) return null;
  const t1 = Date.parse(rec.ts); const t0 = Date.parse(rec.startedAt || rec.ts);
  if (!Number.isFinite(t1) || !Number.isFinite(t0)) return null;
  const hits = attestations.filter((a) => a.recId === rec.recId && a.nonceHash === rec.nonceHash && a.tool_use_id && Number.isFinite(Date.parse(a.ts)) && Date.parse(a.ts) >= t0 - ATTEST_WINDOW_MS && Date.parse(a.ts) <= t1 + ATTEST_WINDOW_MS);
  hits.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  return hits[0] || null;
}

// agents that may do an independent gate for this product: the role's candidates in every division of the product
export function roleCandidates(product, gate) {
  const d = S.loadDivisions(); const role = d.gateRoles[gate]; if (!role) return [];
  return [...new Set(S.productDivisionIds(product).flatMap((id) => d.divisions[id]?.roles?.[role] || []))];
}

// ---------------------------------------------------------------- readiness (pure)
const STATUS_S = { PASS: 1, STALE: 0.5 };
const sOf = (st) => STATUS_S[st] ?? 0;
const refPaths = (rec) => [...(rec.artifacts || []).map((a) => a.path), ...(rec.report && rec.report.path && rec.report.path !== 'log' ? [rec.report.path] : [])];
// The record readiness judges for a gate = the latest valid record whose evidence type may be written by its writer AND may satisfy the gate (ONE rule, shared).
export function chosenRecords(records) {
  const latest = new Map();
  for (const r of records) if (r.valid && r.type === 'gate' && typeof r.gate === 'string' && S.isWriterAllowed(r.evidenceType, r.writer, r.gate)) latest.set(r.gate, r);
  return [...latest.values()];
}
// paths whose current sha the caller should compute (the chosen record of each gate) - used by gatherers, not by readiness itself
export const fileRefsOf = (records) => [...new Set(chosenRecords(records).flatMap(refPaths))];
// record ids whose attestations readiness needs (readAttestations({ recIds })): the chosen gate records AND every design / a11y / visual record (the design gates are derived from them, CR-1)
export const attestationIdsOf = (records) => [...new Set([...chosenRecords(records).map((r) => r.recId), ...records.filter((r) => r.valid && isDesignRecord(r)).map((r) => r.recId)])];
// the agent that attested the chosen BUILD record: it may not judge the design of that build (SEC-L9)
export function designBuilders(records, attest) { const b = chosenRecords(records).find((r) => r.gate === 'build'); let a = null; try { a = b ? attest(b) : null; } catch { a = null; } return a && a.agent_type ? [a.agent_type] : []; }
const subj = (a) => a.subject || {};

/**
 * input = { product, integrity: {status, brokenAt}, records: [chain records with .valid], approvals: [all approvals], previews: [manifests],
 *           attestations: [...], rev: <current rev | null>, revMode: <'git'|'walk'|null>, fileChecks: { <path>: sha256 | null } | null (null = not re-checked), openIssues: [{severity}] | null }
 * -> { schema, productId, derived: true, status: 'OK'|'BLOCKED', level, ..., score, codeVerified, deliveryReady, gates[], blockers[] }
 */
export function readiness(input) {
  const { product, integrity = { status: 'ok', brokenAt: null }, records = [], approvals = [], previews = [], attestations = [], rev = null, revMode = null, fileChecks = null, openIssues = null } = input;
  const cat = S.loadGates(); const plan = product.planLocked || null;
  const level = (plan && plan.level) || product.level || null;
  const ui = plan ? !!plan.ui : !!product.ui; const authDataPii = plan ? !!plan.authDataPii : !!product.authDataPii;
  const head = { schema: 1, productId: product.id, derived: true, rev, level, planLocked: !!plan, ui, authDataPii, integrity: { status: integrity.status, brokenAt: integrity.brokenAt || null }, labelKeys: { codeVerified: 'factory.readiness.label.code', deliveryReady: 'factory.readiness.label.delivery' } };
  if (!level) return { ...head, status: 'BLOCKED', blockedBy: 'no-level', score: null, codeVerified: false, deliveryReady: false, gates: [], blockers: [{ gate: null, status: 'BLOCKED', reason: 'no-level' }], notes: [] };

  const gateRecs = records.filter((r) => r.valid && r.type === 'gate' && typeof r.gate === 'string');
  const myApprovals = approvals.filter((a) => subj(a).productId === product.id);
  const chosen = {}; const info = {};
  for (const g of Object.keys(cat.gates)) {
    const mine = gateRecs.filter((r) => r.gate === g);
    const eligible = mine.filter((r) => S.isWriterAllowed(r.evidenceType, r.writer, g));
    chosen[g] = eligible.length ? eligible[eligible.length - 1] : null;
    info[g] = { other: mine.length - eligible.length };
  }
  const attested = (rec) => attestationFor(rec, attestations);
  // who built / tested this version: the attested agents; a build or test record nobody attested = "builder unknown" (shown as a warning, DERIVED)
  const buildRecs = (revEnd) => ['build', 'unit-tests'].map((g) => chosen[g]).filter((r) => r && r.revEnd === revEnd);
  const buildersOf = (revEnd) => new Set(buildRecs(revEnd).map((r) => attested(r)?.agent_type).filter(Boolean));
  const builderUnknown = (revEnd) => buildRecs(revEnd).some((r) => !attested(r)?.agent_type);

  const evalRecord = (g, spec, rec) => {
    const out = { recId: rec.recId, evidenceType: rec.evidenceType, writer: rec.writer, verdict: rec.verdict, revEnd: rec.revEnd ?? null };
    if (rec.verdict === 'BLOCKED') return { ...out, status: 'BLOCKED', reason: rec.reason || 'blocked' };
    if (rec.verdict !== 'PASS') return { ...out, status: 'FAIL', reason: rec.reason || 'fail' };
    const fresh = spec.freshness || 'rev';
    if (fresh === 'rev' && (rev === TOO_LARGE || rec.revEnd === TOO_LARGE || rec.revStart === TOO_LARGE)) return { ...out, status: 'UNVERIFIED', reason: 'rev-too-large' };
    if (COMMAND_GATES.has(g)) {
      const locked = product.commandsLocked && product.commandsLocked[g];
      if (!locked) return { ...out, status: 'UNVERIFIED', reason: 'not-locked' };
      if (rec.argvHash !== argvHashOf(locked)) return { ...out, status: 'UNVERIFIED', reason: 'argv-not-locked' };
      if (!product.buildDefHash) return { ...out, status: 'UNVERIFIED', reason: 'build-def-not-locked' };
      if (rec.buildDefHash !== product.buildDefHash) return { ...out, status: 'UNVERIFIED', reason: 'build-def-changed' };
    }
    let docChanged = false;
    if (fileChecks) for (const p of refPaths(rec)) {
      if (!Object.hasOwn(fileChecks, p)) return { ...out, status: 'UNVERIFIED', reason: 'artifact-not-rechecked', detail: p }; // the gatherer must check EVERY path of the judged record
      const want = (rec.artifacts || []).find((a) => a.path === p)?.sha256 || (rec.report && rec.report.path === p ? rec.report.sha256 : null);
      if (fileChecks[p] === null) return { ...out, status: 'UNVERIFIED', reason: 'artifact-missing', detail: p };
      if (want && fileChecks[p] !== want) { if (fresh === 'ref') docChanged = true; else return { ...out, status: 'UNVERIFIED', reason: 'artifact-changed', detail: p }; }
    }
    if (spec.independent) {
      const att = attested(rec);
      if (!att) return { ...out, status: 'UNVERIFIED', reason: 'not-attested' };
      if (att.shadowed) return { ...out, status: 'UNVERIFIED', reason: 'shadowed', attested: { agentType: att.agent_type, shadowed: true } };
      const cands = roleCandidates(product, g);
      if (!att.agent_type || !cands.includes(att.agent_type)) return { ...out, status: 'UNVERIFIED', reason: 'reviewer-not-in-role', attested: { agentType: att.agent_type, shadowed: false } };
      if (buildersOf(rec.revEnd).has(att.agent_type)) return { ...out, status: 'UNVERIFIED', reason: 'not-independent', attested: { agentType: att.agent_type, shadowed: false } };
      out.attested = { agentType: att.agent_type, shadowed: false };
      if (builderUnknown(rec.revEnd)) out.warnings = ['builder-unknown'];
    } else { const att = attested(rec); if (att) out.attested = { agentType: att.agent_type, shadowed: att.shadowed }; }
    if (fresh === 'none') return { ...out, status: 'PASS' };
    if (fresh === 'ref') return docChanged ? { ...out, status: 'STALE', reason: 'document-changed' } : { ...out, status: 'PASS' };
    if (fresh === 'rev' && rec.revModeStart && rec.revMode && rec.revModeStart !== rec.revMode) return { ...out, status: 'STALE', reason: 'rev-mode-changed' };
    if (fresh === 'rev' && rec.revMode && revMode && rec.revMode !== revMode) return { ...out, status: 'STALE', reason: 'rev-mode-changed' };
    if (rec.staleDuringRun) return { ...out, status: 'STALE', reason: 'stale-during-run' };
    if (rev == null || rec.revEnd !== rev) return { ...out, status: 'STALE', reason: 'stale' };
    return { ...out, status: 'PASS' };
  };
  const approvedGui = (kind) => myApprovals.filter((a) => a.kind === kind && a.status === 'APPROVED' && (a.decidedVia === 'gui' || (a.decidedVia === 'chat' && !!a.decisionQuote))); // chat decisions count only with the owner's literal quote
  const chOf = (a) => ({ channel: a.decidedVia === 'chat' ? 'chat' : 'gui', ...(a.decidedVia === 'chat' ? { manualUnverified: true } : {}) });

  const gates = []; let designA = null;
  for (const [g, spec] of Object.entries(cat.gates)) {
    const ap = S.gateApplicability(g, level, { ui, authDataPii });
    const base = { gate: g, group: spec.group, state: ap.state, weight: spec.weight ?? 1 };
    const row = (extra) => { const r = { ...base, ...extra }; r.s = sOf(r.status); gates.push(r); };
    if (ap.state === 'na') { row({ status: 'NA', reason: ap.reason }); continue; }
    // a mandatory gate may be N/A only by an owner decision from the Control Center (never for the P2 tool gates: no N/A shortcut to "ready")
    const ownerNa = !spec.toolAvailableFrom && gateRecs.filter((r) => r.gate === g && r.evidenceType === 'manual-owner' && r.writer === 'dashboard-post' && r.verdict === 'NA' && r.reason).pop();
    if (ownerNa) { row({ status: 'NA', reason: ownerNa.reason, recId: ownerNa.recId, via: 'owner' }); continue; }
    if (spec.toolAvailableFrom) { row({ status: 'BLOCKED', reason: 'tool-not-yet-available', detail: spec.toolAvailableFrom }); continue; }
    if (g === 'signing') { const a = approvedGui('signing')[0]; row(a ? { status: 'PASS', reason: 'owner-signing-approved', via: 'owner', ...chOf(a) } : { status: 'BLOCKED', reason: 'signing' }); continue; }
    if (g === 'release') {
      if (rev === TOO_LARGE) { row({ status: 'UNVERIFIED', reason: 'rev-too-large', via: 'owner' }); continue; } // an approval cannot be tied to a version nobody can fingerprint
      const list = approvedGui('release'); const cur = list.filter((a) => subj(a).rev && subj(a).rev === rev);
      if (cur.length) row({ status: 'PASS', via: 'owner', approvalId: cur[cur.length - 1].id, ...chOf(cur[cur.length - 1]) });
      else if (list.length) row({ status: 'STALE', reason: 'release-for-older-rev', via: 'owner', approvalId: list[list.length - 1].id, ...chOf(list[list.length - 1]) });
      else row({ status: 'MISSING', reason: 'no-release-approval' });
      continue;
    }
    if (g === 'visual-qa') {
      if (rev === TOO_LARGE) { row({ status: 'UNVERIFIED', reason: 'rev-too-large', via: 'owner' }); continue; }
      const list = approvedGui('acceptance').filter((a) => !subj(a).previewId); // an approval about a preview is never about the real app
      const cur = list.filter((a) => subj(a).rev && subj(a).rev === rev);
      if (cur.length) row({ status: 'PASS', via: 'owner', approvalId: cur[cur.length - 1].id, ...chOf(cur[cur.length - 1]) });
      else if (list.length) row({ status: 'STALE', reason: 'acceptance-for-older-rev', via: 'owner', approvalId: list[list.length - 1].id, ...chOf(list[list.length - 1]) });
      else row({ status: 'MISSING', reason: myApprovals.some((a) => a.kind === 'design' && a.status === 'APPROVED') ? 'preview-approval-is-not-acceptance' : 'no-acceptance' });
      continue;
    }
    if (DESIGN_GATES.includes(g)) { // Extension 5: derived from design records, findings, checks and owner approvals (lib/design-score.mjs, pure) - never from a `gate set` record
      designA ||= analyzeDesign({ product, records, previews, approvals, attest: attested, rev, level, ui, builders: designBuilders(records, attested) });
      const dp = (designA.design && designA.design.dqsProfile) || 'default'; const dt = designA.design && Number.isFinite(designA.design.threshold) ? designA.design.threshold : undefined;
      row({ ...designGateRow(g, designA, { level, state: ap.state, profile: dp, threshold: dt, rev }) }); continue;
    }
    let ev;
    const rec = chosen[g];
    if (rec) ev = evalRecord(g, spec, rec); else ev = { status: 'MISSING', reason: info[g].other ? 'evidence-not-accepted' : 'no-record' };
    if (g === 'design-review') { // path B: the owner approved every newest preview iteration (design approvals satisfy only design-review)
      const heads = previews.filter((p) => !p.supersededBy);
      const okB = heads.length > 0 && heads.every((p) => p.status === 'approved' && myApprovals.some((a) => a.id === p.approvalId && a.kind === 'design' && a.status === 'APPROVED'));
      if (okB && sOf(ev.status) < 1) ev = { status: 'PASS', via: 'owner-preview-approval' };
    }
    if (g === 'environment' && rec && rec.verdict === 'BLOCKED' && Array.isArray(rec.missing)) ev.missing = rec.missing;
    row(ev);
  }
  const counted = gates.filter((x) => x.state === 'mandatory' && x.status !== 'NA');
  const wsum = counted.reduce((a, x) => a + x.weight, 0);
  const score = wsum ? Math.round((100 * counted.reduce((a, x) => a + x.weight * x.s, 0)) / wsum) : null;
  const allOk = (group) => counted.filter((x) => x.group === group).every((x) => x.s === 1);
  const chainOk = integrity.status !== 'truncated';
  const highIssues = Array.isArray(openIssues) ? openIssues.filter((i) => ['high', 'critical'].includes(String(i.severity).toLowerCase())).length : 0;
  const applicable = counted.length > 0; // L0-L1: every gate is N/A - nothing was verified, so neither label is claimed
  const codeVerified = applicable && chainOk && allOk('CODE');
  const deliveryReady = codeVerified && allOk('DELIVERY') && highIssues === 0;
  const blockers = counted.filter((x) => x.s < 1).map((x) => ({ gate: x.gate, status: x.status, reason: x.reason || null, ...(x.detail ? { detail: x.detail } : {}), ...(x.hint ? { hint: x.hint } : {}) }));
  const notes = [];
  if (!applicable) notes.push('no-gates-apply');
  if (!plan) notes.push('plan-not-locked');
  if (gates.some((x) => x.warnings && x.warnings.includes('builder-unknown'))) notes.push('builder-unknown');
  if (integrity.status === 'broken') notes.push('integrity-broken');
  if (integrity.status === 'truncated') notes.push('integrity-truncated');
  if (openIssues == null) notes.push('issues-not-tracked');
  return { ...head, status: 'OK', score, codeVerified, deliveryReady, counts: { mandatory: counted.length, passed: counted.filter((x) => x.s === 1).length, stale: counted.filter((x) => x.s === 0.5).length, notPassed: blockers.length }, openIssues: { count: Array.isArray(openIssues) ? openIssues.length : null, high: highIssues, known: Array.isArray(openIssues) }, gates, blockers, notes };
}

// ---------------------------------------------------------------- writers
const NOTE_MIN_REVIEW = 10;
const recorded = (r, gate, verdict, type) => { S.emitEvent('gate.recorded', { gate, verdict, type }); return r; }; // telemetry: no model involved
function checkRef(product, ref) {
  const rel = S.normalizeProductPath(ref); if (rel === '.') throw err('GATE_BAD_REF', 'the reference must be a file inside the product folder', {});
  const base = product.productPath === '.' ? product.root : join(product.root, ...product.productPath.split('/'));
  const full = join(base, ...rel.split('/'));
  let st; try { st = lstatSync(full); } catch { throw err('GATE_BAD_REF', 'the referenced file does not exist', { ref: rel.slice(0, 80) }); }
  if (!st.isFile() || st.size === 0 || st.size > 5 * 1024 * 1024) throw err('GATE_BAD_REF', 'the reference must be a regular, non-empty file (symlinks are refused, at most 5 MB)', { ref: rel.slice(0, 80) });
  try { const rb = realpathSync.native(base); const rf = realpathSync.native(full); if (rf !== rb && !isInside(rb, rf)) throw new Error('outside'); } catch { throw err('GATE_BAD_REF', 'the reference leaves the product folder (a symlinked folder?)', { ref: rel.slice(0, 80) }); }
  return { path: rel, sha256: sha256(readFileSync(full)), bytes: st.size };
}
// `gate set`: the CLI writer path. Refusals are StoreErrors with code GATE_* (texts: factory.err.GATE_*).
export function gateSet(productId, { gate, verdict, type, note, reason, ref, claimedBy, rev: revIn, revExclude } = {}) {
  const product = S.requireProduct(productId); if (product.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id: productId });
  const cat = S.loadGates(); const spec = cat.gates[gate]; if (!spec) throw err('UNKNOWN_GATE', 'unknown gate', { gate: String(gate).slice(0, 30) });
  if (!VERDICTS.includes(verdict)) throw err('GATE_BAD_VERDICT', 'the verdict must be PASS, FAIL, BLOCKED or NA', {});
  const pc = S.planContext(product); const level = pc.level;
  const fields = { type: 'gate', gate, verdict, writer: 'gate-set', claimedBy: claimedBy ? String(claimedBy).replace(/[^\w.-]/g, '').slice(0, 60) : null, note: redactNote(note || '') };
  if (verdict === 'NA') {
    if (!reason || !String(reason).trim()) throw err('GATE_REASON_REQUIRED', 'N/A needs a reason', {});
    const ap = level ? S.gateApplicability(gate, level, { ui: pc.ui, authDataPii: pc.authDataPii }) : { state: 'mandatory' };
    if (ap.state === 'mandatory' || (spec.toolAvailableFrom && ap.state !== 'na')) throw err('GATE_NA_NEEDS_OWNER', 'a mandatory gate can be marked N/A only by an owner decision in the Control Center', { gate });
    return recorded(S.appendRecord(productId, { ...fields, evidenceType: 'none', reason: redactNote(reason, 300), revStart: null, revEnd: null }), gate, verdict, 'none');
  }
  if (!type) throw err('GATE_TYPE_REQUIRED', '--type is required', {});
  const et = cat.evidenceTypes[type]; if (!et) throw err('GATE_BAD_TYPE', 'unknown evidence type', { type: String(type).slice(0, 30) });
  if (EXEC_TYPES.includes(type)) throw err('GATE_EXEC_ONLY', 'this evidence type is written only by `house.mjs exec`', { type });
  if (type === 'ci') throw err('GATE_CI_NOT_AVAILABLE', 'CI evidence import arrives in a later slice (P2)', {});
  if (type === 'manual-owner') throw err('GATE_OWNER_ONLY', 'owner decisions come only from the Control Center', {});
  if (type === 'env-probe') throw err('GATE_ENV_ONLY', 'the environment gate is written only by `house.mjs env`', {});
  if (et.writer !== 'gate-set' && type !== 'simulation') throw err('GATE_BAD_TYPE', 'this evidence type cannot be written here', { type });
  if (type !== 'simulation' && !et.satisfies.includes(gate)) throw err('GATE_TYPE_MISMATCH', 'this evidence type cannot satisfy this gate', { type, gate });
  if (!['PASS', 'FAIL', 'BLOCKED'].includes(verdict)) throw err('GATE_BAD_VERDICT', 'bad verdict', {});
  if (type === 'agent-review') { if (verdict === 'BLOCKED') throw err('GATE_BAD_VERDICT', 'a review is PASS or FAIL', {}); if (String(note || '').trim().length < NOTE_MIN_REVIEW) throw err('GATE_NOTE_REQUIRED', 'a review needs a short summary in --note', {}); }
  if (type === 'declared') {
    if (verdict === 'PASS') { if (!ref) throw err('GATE_REF_REQUIRED', 'a declared gate needs --ref <document in the product folder>', {}); fields.artifacts = [checkRef(product, ref)]; }
    else if (!String(note || reason || '').trim()) throw err('GATE_NOTE_REQUIRED', 'give the reason in --note', {});
  }
  if (reason) fields.reason = redactNote(reason, 300);
  const rv = revIn != null ? { rev: revIn, mode: null } : computeRev({ root: product.root, productPath: product.productPath, revExclude: revExclude ?? S.revExcludeOf(product) });
  return recorded(S.appendRecord(productId, { ...fields, evidenceType: type, revStart: rv.rev, revEnd: rv.rev, ...(rv.mode ? { revMode: rv.mode, revModeStart: rv.mode } : {}) }), gate, verdict, type);
}

// Dashboard-only writer (D1 calls it from the POST handler with channel 'gui'): the owner declares a MANDATORY gate not applicable.
export function ownerDecide(productId, { gate, verdict = 'NA', reason, approvalId } = {}, { channel } = {}) {
  if (channel !== 'gui') throw err('GATE_OWNER_ONLY', 'owner decisions come only from the Control Center', {});
  const product = S.requireProduct(productId); const spec = S.loadGates().gates[gate]; if (!spec) throw err('UNKNOWN_GATE', 'unknown gate', { gate: String(gate).slice(0, 30) });
  if (verdict !== 'NA') throw err('GATE_BAD_VERDICT', 'only N/A is an owner gate decision (other owner gates come from approvals)', {});
  if (spec.toolAvailableFrom) throw err('GATE_NA_NEEDS_OWNER', 'this gate cannot be marked N/A before its tool exists', { gate });
  if (!reason || !String(reason).trim()) throw err('GATE_REASON_REQUIRED', 'N/A needs a reason', {});
  return recorded(S.appendRecord(product.id, { type: 'gate', gate, verdict: 'NA', evidenceType: 'manual-owner', writer: 'dashboard-post', reason: redactNote(reason, 300), approvalId: approvalId ? String(approvalId).slice(0, 60) : null, claimedBy: null, note: '', revStart: null, revEnd: null }), gate, 'NA', 'manual-owner');
}

// The environment gate (written only by the env command): PASS when every required probe was found, else BLOCKED with missing[].
export function recordEnvironment(productId, probe, { claimedBy } = {}) {
  const missing = probe.missing.map((m) => m.id);
  const none = probe.results.length === 0; // nothing was probed (no division / no probes for the target): that is no evidence, never a PASS (CR-6)
  const ok = probe.ok && !none; const reason = none ? 'no-probes-for-target' : ok ? undefined : 'tool-missing';
  const r = S.appendRecord(productId, { type: 'gate', gate: 'environment', verdict: ok ? 'PASS' : 'BLOCKED', ...(reason ? { reason } : {}), evidenceType: 'env-probe', writer: 'env-probe', host: probe.host,
    found: probe.results.filter((x) => x.found).map((x) => ({ id: x.id, version: x.version || null })), missing, revStart: null, revEnd: null, claimedBy: claimedBy || null, note: '' });
  return recorded(r, 'environment', ok ? 'PASS' : 'BLOCKED', 'env-probe');
}

// sha256 of files by product-relative path (null = missing / not a regular file) - the gatherer for readiness `fileChecks`
export function fileChecksFor(product, paths) {
  const base = product.productPath === '.' ? product.root : join(product.root, ...product.productPath.split('/')); const out = {};
  for (const p of paths) {
    try { const full = join(base, ...String(p).split('/')); const st = lstatSync(full); out[p] = st.isFile() ? sha256(readFileSync(full)) : null; } catch { out[p] = null; }
  }
  return out;
}
