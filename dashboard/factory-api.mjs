// Control Center "Factory" tab (Extension 4 / P1d, Mission Control style): read-only data for GET /api/agents/factory and /factory-product?id=.
// Source: the protected per-product store (factory-store.mjs, read functions only) + the PURE readiness() of factory.mjs. The dashboard never
// spawns git or any tool: the product fingerprint (rev) is the one stored by the last `house.mjs readiness` run, so a result is labelled with
// the time of that check. Nothing is written. No absolute path, nonce or hash chain internal leaves this module (artifact paths stay relative).
// ctx = { lib(name) -> module|null, mg() -> manage module, tt: { t }, analytics() -> analytics module|null, demo: <demo factory data>|null }
import { join } from 'node:path';
import { readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';

const clip = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n));
const PID_RE = /^prd-[a-f0-9]{8}$/;
const GATE_RE = /^[a-z][a-z0-9-]{1,30}$/;
const safeRel = (p) => { const s = String(p == null ? '' : p).replace(/\\/g, '/'); if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').includes('..')) return clip(s.split('/').pop(), 120); return clip(s, 200); };
const short = (h) => (typeof h === 'string' && /^[a-f0-9]{64}$/.test(h) ? h : null);
const whyText = (tt, reason, detail) => { if (!reason) return null; const key = 'factory.why.' + reason; const s = tt.t(key, { detail: clip(detail, 80) || '' }); return s === key ? null : s; };
const hintText = (tt, hint) => { if (!hint) return null; const key = 'factory.hint.' + hint; const s = tt.t(key); return s === key ? null : s; };
const noteText = (tt, n) => { const key = 'factory.readiness.note.' + n; const s = tt.t(key); return s === key ? null : s; };

// ---- "what to do next" per gate: a text class + an exact CLI command string shown to the owner (never executed here), built ONLY from the validated product id and gate name
const RUN_GATES = ['build', 'unit-tests', 'package', 'checksums'];
const NEXT_CLASS = { 'no-level': 'level', 'tool-missing': 'env', 'no-probes-for-target': 'env', 'a11y-not-run': 'a11y', 'a11y-browser-checks-not-run': 'a11y', 'tool-not-yet-available': 'later',
  'not-locked': 'lock', 'argv-not-locked': 'lock', 'build-def-not-locked': 'lock', 'build-def-changed': 'lock',
  'not-attested': 'review', 'not-independent': 'review', 'reviewer-not-in-role': 'review', 'no-director-statement': 'review', shadowed: 'review',
  signing: 'approve', 'no-release-approval': 'approve', 'no-acceptance': 'approve', 'release-for-older-rev': 'approve', 'acceptance-for-older-rev': 'approve', 'preview-approval-is-not-acceptance': 'approve' };
const RUN_REASONS = ['no-record', 'evidence-not-accepted', 'exit-code', 'tests-failed', 'stale', 'stale-during-run', 'rev-mode-changed', 'timeout', 'interrupted', 'no-artifact', 'no-report', 'no-tests-ran', 'artifact-changed', 'artifact-missing'];
export const NEXT_CMDS = {
  level: (id) => `house.mjs product set ${id} level=L2`,
  run: (id, g) => `house.mjs exec run --product ${id} --gate ${g}`,
  lock: (id) => `house.mjs product lock ${id} --standard`,
  env: (id) => `house.mjs env --product ${id}`,
  a11y: (id) => `house.mjs design check a11y --product ${id} --url http://127.0.0.1:<port>`,
  check: (id) => `house.mjs readiness --product ${id}`,
};
export function nextStep(tt, g, productId) {
  const ok = PID_RE.test(String(productId)) && GATE_RE.test(String(g && g.gate));
  let cls = NEXT_CLASS[g && g.reason] || null;
  if (!cls && g && RUN_REASONS.includes(g.reason)) cls = RUN_GATES.includes(g.gate) ? 'run' : 'review';
  if (!cls) cls = g && g.status && g.status !== 'PASS' && g.status !== 'NA' ? 'check' : null;
  const key = cls ? 'factory.next.' + cls : null; let text = null;
  if (key) { const s = tt.t(key); text = s === key ? null : s; }
  const cmd = ok ? (cls && NEXT_CMDS[cls] ? NEXT_CMDS[cls](productId, g.gate) : g && g.status === 'PASS' ? null : NEXT_CMDS.check(productId)) : null;
  return { text, cmd };
}

// ---- readiness output -> the API shape (plain words for the owner, details for "Pre pokročilých")
export function shapeReadiness(ready, tt, productId) {
  const gates = (ready.gates || []).map((g) => ({ gate: g.gate, group: g.group, state: g.state, status: g.status, weight: g.weight, reason: clip(g.reason, 60), text: whyText(tt, g.reason, g.detail), hint: hintText(tt, g.hint), next: nextStep(tt, g, productId), via: g.via || null, evidenceType: g.evidenceType || null, writer: g.writer || null,
    attested: g.attested ? { agentType: clip(g.attested.agentType, 60), shadowed: !!g.attested.shadowed } : null, missing: Array.isArray(g.missing) ? g.missing.slice(0, 20).map((m) => clip(typeof m === 'string' ? m : (m && (m.id || m.name)), 60)) : null, warnings: g.warnings || null }));
  const blockers = (ready.blockers || []).slice(0, 30).map((b) => ({ gate: b.gate, status: b.status, reason: clip(b.reason, 60), next: b.gate ? nextStep(tt, b, productId) : null, text: b.gate == null && b.reason ? (tt.t('factory.readiness.blocked.' + b.reason) !== 'factory.readiness.blocked.' + b.reason ? tt.t('factory.readiness.blocked.' + b.reason) : whyText(tt, b.reason, b.detail)) : whyText(tt, b.reason, b.detail), hint: hintText(tt, b.hint) }));
  const state = ready.deliveryReady ? 'delivery' : ready.codeVerified ? 'code' : 'none';
  return { state, codeVerified: !!ready.codeVerified, deliveryReady: !!ready.deliveryReady, status: ready.status, score: Number.isFinite(ready.score) ? ready.score : null, level: ready.level || null, counts: ready.counts || null,
    integrity: ready.integrity ? { status: ready.integrity.status } : null, gates, blockers, notes: (ready.notes || []).map((n) => ({ id: n, text: noteText(tt, n) })) };
}

// ---- totals of tokens per stored project key ("MEASURED (per repository folder)", shared keys counted once)
async function tokenIndex(ctx) {
  try {
    const A = await ctx.analytics(); if (!A) return null;
    const m = A.build({ days: 90 }); const by = new Map();
    for (const r of A.usageBy(m, 'project')) by.set(r.key, r.usage && Number.isFinite(r.usage.total) ? r.usage.total : null);
    return by;
  } catch { return null; }
}
function tokensOf(product, products, idx) {
  const key = product.projectKey || null; const shared = key ? products.filter((p) => p.projectKey === key).length : 0;
  const base = { quality: 'MEASURED', basis: 'repository-folder', days: 90, shared };
  if (!key || !idx || !idx.has(key)) return { ...base, value: null };
  return { ...base, value: idx.get(key) };
}

// ---- store access (real data)
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
function storedRev(S, id) { const j = readJson(join(S.productDir(id), 'readiness.json')); return j && typeof j === 'object' ? { rev: typeof j.rev === 'string' ? j.rev : null, at: typeof j.generatedAt === 'string' ? j.generatedAt : null } : { rev: null, at: null }; }
// CR-2: readiness gets ALL valid records (the design gates are derived from design.* / a11y.run records); only history / artifacts filter by type 'gate'.
// CR-4: attestations are read ONCE per request (`pre.attestations` = the union of every product's record ids), not once per product.
function load(S, id) { return { product: S.requireProduct(id), records: S.readRecords(id).records }; }
function gather(S, F, P, X, id, pre) {
  const { product, records } = pre && pre.loaded && pre.loaded.get(id) ? pre.loaded.get(id) : load(S, id); const v = S.verifyChain(id);
  let previews = []; try { previews = P ? P.listPreviews(id) : []; } catch { previews = []; }
  const approvals = X.manual().approvals;
  const stored = storedRev(S, id);
  let attestations = [];
  if (pre && pre.attestations) { const mine = new Set(F.attestationIdsOf(records)); attestations = pre.attestations.filter((a) => mine.has(a.recId)); }
  else { try { attestations = F.readAttestations({ recIds: F.attestationIdsOf(records) }); } catch { attestations = []; } }
  const ready = F.readiness({ product, integrity: { status: v.status, brokenAt: v.brokenAt }, records, approvals, previews, attestations, rev: stored.rev, revMode: null, fileChecks: null, openIssues: null });
  return { product, records, approvals, previews, ready, checkedAt: stored.at, hasRev: !!stored.rev };
}
const pendingFor = (approvals, id) => approvals.filter((a) => a && a.subject && a.subject.productId === id && a.status === 'PENDING').map((a) => ({ id: clip(a.id, 60), kind: clip(a.kind, 30), title: clip(a.title, 160), created: a.created || null }));

// every gate the product is measured by (status only) - the lifecycle strip of the Factory list folds them into 8 stages; plain strings, no free text
const allGatesOf = (gates) => (gates || []).map((x) => ({ gate: x.gate, state: x.state, status: x.status, reason: x.reason || null }));
const isHard = (b) => b.status === 'FAIL' || b.status === 'BLOCKED'; // stopping problems first, "not yet done" after
function card(product, g, tt, tok) {
  const sh = shapeReadiness(g.ready, tt, product.id);
  const lite = ['build', 'unit-tests', 'security', 'design-review', 'visual-qa'].map((k) => sh.gates.find((x) => x.gate === k)).filter((x) => x && x.state !== 'na').map((x) => ({ gate: x.gate, status: x.status }));
  return { id: product.id, name: clip(product.name, 80), targets: (product.targets || []).slice(0, 6).map((t) => clip(t, 30)), version: clip(product.version, 40), phase: clip(product.phase, 30), status: clip(product.status, 20), level: sh.level, ui: !!(product.planLocked ? product.planLocked.ui : product.ui),
    state: sh.state, codeVerified: sh.codeVerified, deliveryReady: sh.deliveryReady, score: sh.score, blockers: sh.blockers.slice().sort((a, b) => (isHard(a) === isHard(b) ? 0 : isHard(a) ? -1 : 1)).slice(0, 3), blockerCount: sh.blockers.length, notes: sh.notes, integrity: sh.integrity, gates: lite, allGates: allGatesOf(sh.gates),
    pending: pendingFor(g.approvals, product.id), previewCount: g.previews.length, tokens: tok, checkedAt: g.checkedAt, planLocked: !!product.planLocked, updatedAt: product.updatedAt || null, designOnly: false, designOnlyIgnored: !!product.designOnly, _sh: sh };
}
// design-only products (registered just to show mockups): only while NOTHING in the Factory has been done for them. A locked plan, locked commands or any
// recorded gate result means real work exists, so the flag is ignored (shown and counted normally, labelled designOnlyIgnored).
export function designOnlyOf(product, records) {
  if (!product || !product.designOnly) return { on: false, ignored: false };
  const real = !!product.planLocked || !!product.commandsLocked || (records || []).some((r) => r && r.valid && r.type === 'gate');
  return { on: !real, ignored: real };
}
function designCard(product, g, tok) {
  return { id: product.id, name: clip(product.name, 80), targets: (product.targets || []).slice(0, 6).map((t) => clip(t, 30)), version: clip(product.version, 40), phase: clip(product.phase, 30), designOnly: true, state: 'design-only', codeVerified: false, deliveryReady: false, score: null,
    gates: [], allGates: [], blockers: [], blockerCount: 0, pending: pendingFor(g.approvals, product.id), previewCount: g.previews.length, tokens: tok, updatedAt: product.updatedAt || null };
}
function gatherLite(P, X, id, loaded) {
  let previews = []; try { previews = P ? P.listPreviews(id) : []; } catch { previews = []; }
  return { product: loaded.product, records: loaded.records, previews, approvals: X.manual().approvals };
}
const strip = (c) => { const { _sh, ...rest } = c; return rest; };

export async function factoryList(ctx) {
  if (ctx.demo) return { available: true, demo: true, products: ctx.demo.products.map((p) => ({ ...strip(p.card), allGates: allGatesOf(p.detail && p.detail.gates) })) };
  const S = await ctx.lib('factory-store.mjs'), F = await ctx.lib('factory.mjs');
  if (!S || !F) return { available: true, demo: false, products: [] };
  const P = await ctx.lib('preview.mjs'); const X = await ctx.mg();
  let list = []; try { list = S.listProducts().slice(0, 100); } catch { return { available: true, demo: false, products: [] }; }
  if (!list.length) return { available: true, demo: false, products: [] };
  const idx = await tokenIndex(ctx); const products = [];
  const loaded = new Map(); const ids = new Set();
  for (const e of list) { try { const l = load(S, e.id); loaded.set(e.id, l); for (const x of F.attestationIdsOf(l.records)) ids.add(x); } catch { /* shown as an error card below */ } }
  let attestations = []; try { attestations = F.readAttestations({ recIds: [...ids] }); } catch { attestations = []; }
  const pre = { loaded, attestations };
  for (const e of list) {
    try {
      const l = loaded.get(e.id);
      if (l && designOnlyOf(l.product, l.records).on) { products.push(designCard(l.product, gatherLite(P, X, e.id, l), tokensOf(l.product, list, idx))); continue; }
      const g = gather(S, F, P, X, e.id, pre); products.push(strip(card(g.product, g, ctx.tt, tokensOf(g.product, list, idx))));
    } catch { products.push({ id: e.id, name: clip(e.name, 80), error: true, state: 'none', blockers: [], gates: [], pending: [], tokens: { quality: 'MEASURED', value: null } }); } // one broken product must not hide the others
  }
  products.sort((a, b) => ((a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1));
  return { available: true, demo: false, products };
}

function logTail(S, id, rec) {
  const p = rec && rec.logRef && rec.logRef.path; if (typeof p !== 'string' || !/^evidence\/[\w.-]{1,90}\.log$/.test(p)) return null;
  try {
    const f = join(S.productDir(id), ...p.split('/')); const st = statSync(f); const n = Math.min(st.size, 4096); const fd = openSync(f, 'r'); const b = Buffer.alloc(n);
    try { readSync(fd, b, 0, n, st.size - n); } finally { closeSync(fd); }
    return b.toString('utf8').split(/\r?\n/).slice(-14).map((l) => clip(l, 200)).join('\n');
  } catch { return null; }
}
const historyOf = (S, id, records, withLog) => records.filter((r) => r.valid && r.type === 'gate' && ['build', 'unit-tests', 'package', 'checksums'].includes(r.gate)).slice(-12).reverse().map((r, i) => ({ recId: clip(r.recId, 80), gate: r.gate, verdict: r.verdict, ts: r.ts, evidenceType: clip(r.evidenceType, 30), writer: clip(r.writer, 30), exitCode: Number.isInteger(r.exitCode) ? r.exitCode : null, durationMs: Number.isFinite(r.durationMs) ? r.durationMs : null,
  testCount: Number.isFinite(r.testCount) ? r.testCount : null, reason: clip(r.reason, 60), host: clip(r.host, 20), claimedBy: clip(r.claimedBy, 60), argv: (r.argv || []).slice(0, 20).map((a) => clip(a, 120)), logTail: withLog && i < 3 ? logTail(S, id, r) : null }));
function artifactsOf(records, ready) {
  const out = []; const seen = new Set(); const gate = (g) => (ready.gates || []).find((x) => x.gate === g);
  const chosen = new Map(); for (const r of records) if (r.valid && r.type === 'gate' && r.verdict === 'PASS') chosen.set(r.gate, r);
  for (const [g, r] of chosen) for (const a of (r.artifacts || []).slice(0, 20)) { const key = g + '|' + a.path; if (seen.has(key)) continue; seen.add(key); out.push({ gate: g, kind: g === 'package' ? 'package' : 'artifact', path: safeRel(a.path), bytes: Number.isFinite(a.bytes) ? a.bytes : null, sha256: short(a.sha256), status: (gate(g) || {}).status || null }); }
  for (const [g, r] of chosen) if (r.report && r.report.path && r.report.path !== 'log') { const key = g + '|' + r.report.path; if (!seen.has(key)) { seen.add(key); out.push({ gate: g, kind: 'report', path: safeRel(r.report.path), bytes: Number.isFinite(r.report.bytes) ? r.report.bytes : null, sha256: short(r.report.sha256), status: (gate(g) || {}).status || null }); } }
  return out.slice(0, 40);
}
function envOf(S, id) {
  const j = readJson(join(S.productDir(id), 'environment.json')); if (!j) return null;
  return { host: clip(j.host, 20), ok: !!j.ok, results: (j.results || []).slice(0, 30).map((r) => ({ id: clip(r.id, 40), found: !!r.found, version: clip(r.version, 40), required: !!r.required })), missing: (j.missing || []).slice(0, 20).map((m) => ({ id: clip(m.id, 40) })) };
}

export async function factoryProduct(ctx, id) {
  if (typeof id !== 'string' || !PID_RE.test(id)) throw Object.assign(new Error('invalid request'), { status: 400, code: 'INVALID_ID' });
  if (ctx.demo) { const p = ctx.demo.products.find((x) => x.card.id === id); if (!p) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' }); const dg = (p.detail && p.detail.gates || []).map((g) => (g.next ? g : { ...g, next: nextStep(ctx.tt, g, id) })); return { available: true, demo: true, ...strip(p.card), ...p.detail, gates: dg }; }
  const S = await ctx.lib('factory-store.mjs'), F = await ctx.lib('factory.mjs');
  if (!S || !F) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' });
  const PV = await ctx.lib('preview.mjs');
  let lite = null; try { const l = load(S, id); if (designOnlyOf(l.product, l.records).on) lite = gatherLite(PV, await ctx.mg(), id, l); } catch { lite = null; }
  if (lite) {
    let all0 = []; try { all0 = S.listProducts(); } catch { all0 = []; }
    const d = designCard(lite.product, lite, tokensOf(lite.product, all0, await tokenIndex(ctx)));
    return { available: true, demo: false, ...d, approvals: lite.approvals.filter((a) => a && a.subject && a.subject.productId === id).slice(-20).reverse().map((a) => ({ id: clip(a.id, 60), kind: clip(a.kind, 30), title: clip(a.title, 160), status: clip(a.status, 20), created: a.created || null })) };
  }
  let g; try { g = gather(S, F, PV, await ctx.mg(), id); } catch (e) { throw Object.assign(new Error('not found'), { status: e && e.code === 'NOT_FOUND' ? 404 : 400, code: e && e.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'INVALID' }); }
  let all = []; try { all = S.listProducts(); } catch { all = []; }
  const c = card(g.product, g, ctx.tt, tokensOf(g.product, all, await tokenIndex(ctx)));
  const attestedAgents = [...new Set(c._sh.gates.map((x) => x.attested && x.attested.agentType).filter(Boolean))];
  const team = [...new Set([...(g.product.team || []), ...attestedAgents])].slice(0, 40).map((a) => ({ agent: clip(a, 60), planned: (g.product.team || []).includes(a), attestedOn: c._sh.gates.filter((x) => x.attested && x.attested.agentType === a).map((x) => x.gate) }));
  const approvals = g.approvals.filter((a) => a && a.subject && a.subject.productId === id).slice(-20).reverse().map((a) => ({ id: clip(a.id, 60), kind: clip(a.kind, 30), title: clip(a.title, 160), status: clip(a.status, 20), created: a.created || null, decidedAt: a.decidedAt || null, decidedVia: clip(a.decidedVia, 20) }));
  return { available: true, demo: false, ...strip(c), gates: c._sh.gates, allBlockers: c._sh.blockers, team, approvals, artifacts: artifactsOf(g.records, g.ready), history: historyOf(S, id, g.records, true), env: envOf(S, id), hasRev: g.hasRev };
}
export { PID_RE, GATE_RE };
