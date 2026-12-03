// Control Center "Design Studio" (Extension 5 / E3, Mission Control style): read-only data for GET /api/agents/design and /design-product?id=&days=.
// Source: the protected per-product store (factory-store.mjs, read functions only), the PURE design analysis (design.mjs status() / design-score.mjs) and the
// analytics module (design agent utilisation, design event counts). Nothing is written, nothing is spawned (status() runs WITHOUT the git fingerprint).
// Design projects = factory products that have a `design` block. No absolute path, nonce, file content or hash chain internal leaves this module: evidence files
// stay relative, check details have absolute paths shortened, every text is clipped. Gate reasons come as plain text in the UI language (factory.why.* messages),
// the Design DoD reasons come as machine ids that the view translates (so the Slovak completeness test sees every text).
// ctx = { lib(name) -> module|null, mg() -> manage module, tt: { t }, analytics() -> analytics module|null, demo: <demo design data>|null }
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { createHash } from 'node:crypto';
const clip = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n));
const PID_RE = /^prd-[a-f0-9]{8}$/;
const PREVIEW_RE = /^p-\d{3,5}$/;
const DAYS = [1, 7, 30, 90];
const DESIGN_AGENTS = ['ui-designer', 'design-director', 'pristupnost', 'qa-tester'];
const SEV_ORDER = { critical: 0, major: 1, minor: 2 };
// a path-like word in a free text (check detail, finding text) is shortened to its last segment: nothing absolute leaves the server
const noPaths = (s) => (s == null ? null : String(s).replace(/(?:[A-Za-z]:[\\/]|\/)[^\s,;)]*[\\/][^\s,;)]+/g, (m) => m.split(/[\\/]/).filter(Boolean).pop() || ''));
const safeText = (v, n) => clip(noPaths(clip(v, n * 2)), n);
const safeRel = (p) => { const s = String(p == null ? '' : p).replace(/\\/g, '/'); if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').includes('..')) return clip(s.split('/').pop(), 120); return clip(s, 200); };
const whyText = (tt, reason, detail) => { if (!reason) return null; const key = 'factory.why.' + reason; const s = tt.t(key, { detail: safeText(detail, 80) || '' }); return s === key ? null : s; };
const hintText = (tt, hint) => { if (!hint) return null; const key = 'factory.hint.' + hint; const s = tt.t(key); return s === key ? null : s; };
export const days = (v) => { const n = Number(v); return DAYS.includes(n) ? n : 30; };

// ---- shapes
const gateRow = (g, tt) => ({ gate: g.gate, state: g.state, status: g.status, reason: clip(g.reason, 60), text: whyText(tt, g.reason, g.detail), hint: hintText(tt, g.hint), via: clip(g.via, 30) });
const dqsOf = (d) => ({ profile: clip(d.profile, 20), threshold: Number.isFinite(d.threshold) ? d.threshold : null,
  measured: { value: d.measured.value, coverage: d.measured.coverage }, assessed: { value: d.assessed.value, coverage: d.assessed.coverage },
  blended: { value: d.blended.value, rawValue: d.blended.rawValue, coverage: d.blended.coverage, complete: !!d.blended.complete, minCoverage: d.blended.minCoverage }, meetsThreshold: d.meetsThreshold, split: dqsSplit(d.categories),
  categories: Object.entries(d.categories).map(([id, c]) => ({ id, weight: c.weight, measured: { value: c.measured.value, passed: c.measured.passed, failed: c.measured.failed }, assessed: { value: c.assessed.value, rating: c.assessed.rating, reason: clip(c.assessed.reason, 30) }, score: c.score })) });
// DQS split (Mission Control v2): which categories are MEASURED, which have an AI estimate (rating 1-5) and which have not run. Counts only - the two kinds are never merged into one number.
// A category with both parts counts in both groups; notRun = neither. `cats` = an array or the object of computeDqs categories.
export const dqsSplit = (cats) => {
  const list = Array.isArray(cats) ? cats : Object.values(cats || {});
  const m = (c) => c && c.measured && c.measured.value != null; const a = (c) => c && c.assessed && Number.isFinite(c.assessed.rating);
  return { total: list.length, measured: list.filter(m).length, ai: list.filter(a).length, notRun: list.filter((c) => !m(c) && !a(c)).length };
};
const dodOf = (list) => list.map((l) => ({ id: l.id, n: l.n, status: l.status, reason: clip(l.reason, 60), detail: safeText(l.detail, 160) }));
const findingsCount = (f) => ({ open: f.open, openCritical: f.openCritical, openMajor: f.openMajor, openMinor: f.openMinor, openUnverified: f.openUnverified, resolved: f.resolved, total: f.total });

// measured checks: what ran (latest result per id) + what the plan still expects. Browser checks (and responsive / visual / interaction categories) wait for phase V.
function checksOf(st, profiles) {
  const have = new Map(st.checks.map((c) => [c.category + ':' + c.id, c]));
  const out = st.checks.map((c) => ({ id: c.id, category: c.category, status: c.status, detail: safeText(c.detail, 160), hint: null }));
  const browser = new Set((profiles && profiles.a11yBrowserChecks) || []);
  for (const id of (profiles && profiles.a11yRequiredChecks) || []) if (!have.has('a11y:' + id)) out.push({ id, category: 'a11y', status: 'notrun', detail: null, hint: browser.has(id) ? 'phase-v' : null });
  for (const id of ['hardcoded-literals', 'unknown-tokens']) if (!have.has('consistency:' + id)) out.push({ id, category: 'consistency', status: 'notrun', detail: null, hint: null });
  for (const cat of ['responsive', 'visual', 'interaction']) if (!st.checks.some((c) => c.category === cat)) out.push({ id: null, category: cat, status: 'notrun', detail: null, hint: 'phase-v' });
  return out;
}

// ---- utilisation: design agents, MEASURED from the activity log (all projects, the chosen period); designStats counts per product
async function utilisation(ctx, d, productId) {
  const base = { days: d, quality: { runs: 'MEASURED', tokens: 'MEASURED', time: 'MEASURED' }, agents: DESIGN_AGENTS.map((a) => ({ agent: a, runs: null, done: null, tokens: null, avgMs: null, lastRun: null })), events: null };
  try {
    const A = await ctx.analytics(); if (!A) return base;
    const m = A.build({ days: d }); const { stats } = A.agentStats(m);
    for (const row of base.agents) { const s = stats[row.agent]; if (!s) continue; row.runs = s.runs; row.done = s.done; row.tokens = s.usage && Number.isFinite(s.usage.total) && s.runs ? s.usage.total : null; row.avgMs = Number.isFinite(s.avg_ms) ? s.avg_ms : null; row.lastRun = s.lastRun || null; }
    const ds = typeof A.designStats === 'function' ? A.designStats(m) : null;
    const mine = ds && ds.products.find((p) => p.product === productId);
    base.events = mine ? { counts: { designs: mine.designs, concepts: mine.concepts, systemUpdates: mine.systemUpdates, handoffs: mine.handoffs, reviews: mine.reviews, a11yRuns: mine.a11yRuns, findingsCreated: mine.findingsCreated, findingsResolved: mine.findingsResolved }, quality: ds.quality } : null;
  } catch { /* the log is optional: the view shows a dash */ }
  return base;
}

// ---- real data
function previewsOf(P, id, given) {
  let all = []; try { all = given || (P ? P.listPreviews(id) : []); } catch { all = []; }
  const heads = all.filter((p) => !p.supersededBy);
  const pick = (kind) => heads.filter((p) => p.artifact === kind).slice(-12).reverse().map((p) => ({ id: PREVIEW_RE.test(p.id) ? p.id : null, title: clip(p.title, 120), screen: clip(p.screen, 40), status: clip(p.status, 20), direction: clip(p.direction, 40), ts: p.ts || null, set: p.set ? clip(p.set, 40) : null, setLabel: p.set && p.setLabel ? clip(p.setLabel, 60) : null, session8: p.session ? String(p.session).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || null : null }));
  const kinds = {}; for (const p of heads) { const k = clip(p.artifact || (p.kind === 'screenshot' ? 'screenshot' : 'mockup'), 20); kinds[k] = (kinds[k] || 0) + 1; }
  return { total: all.length, kinds, concepts: pick('concept'), mockups: heads.filter((p) => !p.artifact || p.artifact === 'mockup').slice(-12).reverse().map((p) => ({ id: PREVIEW_RE.test(p.id) ? p.id : null, title: clip(p.title, 120), screen: clip(p.screen, 40), status: clip(p.status, 20), direction: null, ts: p.ts || null, set: p.set ? clip(p.set, 40) : null, setLabel: p.set && p.setLabel ? clip(p.setLabel, 60) : null, session8: p.session ? String(p.session).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || null : null })) };
}
const pendingOf = (approvals, id) => approvals.filter((a) => a && a.kind === 'design' && a.status === 'PENDING' && a.subject && a.subject.productId === id)
  .map((a) => ({ id: clip(a.id, 60), kind: 'design', stage: clip(a.subject.stage, 20) || 'preview', previewId: PREVIEW_RE.test(String(a.subject.previewId || '')) ? a.subject.previewId : null, title: clip(a.title, 160), created: a.created || null }));
function teamOf(product, st) {
  const planned = new Set((product.team || []).filter((a) => DESIGN_AGENTS.includes(a)));
  const att = new Set(st.assessments.filter((a) => a.attested && a.agent).map((a) => a.agent));
  return [...new Set([...planned, ...att])].slice(0, 10).map((a) => ({ agent: clip(a, 60), planned: planned.has(a), attested: att.has(a) }));
}
function summary(product, st, pending, previewCount, team) {
  return { id: product.id, name: clip(product.name, 80), targets: (product.targets || []).slice(0, 6).map((t) => clip(t, 30)), version: clip(product.version, 40), level: st.level || null, designPhase: st.phase,
    profile: st.profile, threshold: st.threshold, dqs: { measured: { value: st.dqs.measured.value, coverage: st.dqs.measured.coverage }, assessed: { value: st.dqs.assessed.value, coverage: st.dqs.assessed.coverage }, blended: { value: st.dqs.blended.value, complete: !!st.dqs.blended.complete, coverage: st.dqs.blended.coverage }, meetsThreshold: st.dqs.meetsThreshold, split: dqsSplit(st.dqs.categories) },
    gates: st.gates.map((g) => ({ gate: g.gate, state: g.state, status: g.status })), findings: findingsCount(st.findings), dodSummary: st.dodSummary, pending, previewCount, team, updatedAt: product.updatedAt || null };
}
async function realCtx(ctx) {
  const S = await ctx.lib('factory-store.mjs'), D = await ctx.lib('design.mjs'), DS = await ctx.lib('design-score.mjs');
  if (!S || !D || !DS) return null;
  return { S, D, DS, P: await ctx.lib('preview.mjs'), X: await ctx.mg() };
}
const hasDesign = (S, id) => { try { const p = S.requireProduct(id); return p && p.design ? p : null; } catch { return null; } };

export async function designList(ctx) {
  if (ctx.demo) return { available: true, demo: true, products: ctx.demo.products.map((p) => ({ ...p.card, dqs: p.card.dqs ? { ...p.card.dqs, split: dqsSplit(p.detail && p.detail.dqsFull && p.detail.dqsFull.categories) } : p.card.dqs })) };
  const R = await realCtx(ctx); if (!R) return { available: true, demo: false, products: [] };
  let list = []; try { list = R.S.listProducts().slice(0, 100); } catch { return { available: true, demo: false, products: [] }; }
  const approvals = R.X.manual().approvals; const products = [];
  for (const e of list) {
    const product = hasDesign(R.S, e.id); if (!product) continue;
    try {
      const g = R.D.gather(e.id, { withRev: false }); const st = R.D.status(e.id, { withRev: false, gathered: g }); const n = g.previews.length;
      const card = summary(product, st, pendingOf(approvals, e.id), n, teamOf(product, st)); products.push(card);
    } catch { products.push({ id: product.id, name: clip(product.name, 80), error: true, designPhase: 'not-started', gates: [], findings: { open: 0, openCritical: 0, openMajor: 0, openMinor: 0, openUnverified: 0, resolved: 0, total: 0 }, pending: [], team: [] }); } // one broken product must not hide the others
  }
  products.sort((a, b) => ((a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1));
  return { available: true, demo: false, products };
}

function findingsOf(R, id, gathered) {
  const g = gathered || R.D.gather(id, { withRev: false });
  const A = R.DS.analyzeDesign({ product: g.product, records: g.records, previews: g.previews, approvals: g.approvals, attest: g.attest, builders: g.builders });
  return A.findings.slice(-200).map((f) => {
    const ev = f.evidence || {}; const evidence = {};
    if (PREVIEW_RE.test(String(ev.previewId || ''))) evidence.previewId = ev.previewId; else if (ev.recId) evidence.recId = clip(ev.recId, 80); else if (ev.file) evidence.file = safeRel(ev.file) + (Number.isInteger(ev.line) ? ':' + ev.line : '');
    return { id: clip(f.findingId, 40), kind: clip(f.kind, 20), severity: SEV_ORDER[f.severity] != null ? f.severity : 'minor', category: clip(f.category, 20), screen: safeText(f.screen, 60), text: safeText(f.text, 300), evidence,
      status: !f.open ? 'resolved' : f.attested ? 'open' : 'unverified', by: clip(f.claimedBy, 40), at: f.ts || null, resolvedAt: f.resolution ? f.resolution.ts || null : null };
  }).sort((a, b) => (a.status === 'resolved') - (b.status === 'resolved') || SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || (a.at < b.at ? 1 : -1));
}

export async function designProduct(ctx, id, daysIn) {
  if (typeof id !== 'string' || !PID_RE.test(id)) throw Object.assign(new Error('invalid request'), { status: 400, code: 'INVALID_ID' });
  const d = days(daysIn);
  if (ctx.demo) { const p = ctx.demo.products.find((x) => x.card.id === id); if (!p) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' }); return { available: true, demo: true, ...p.card, ...p.detail, utilisation: await utilisation(ctx, d, id) }; }
  const R = await realCtx(ctx); if (!R) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' });
  const product = hasDesign(R.S, id); if (!product) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' });
  let g; let st; try { g = R.D.gather(id, { withRev: false }); st = R.D.status(id, { withRev: false, gathered: g }); } catch (e) { throw Object.assign(new Error('not found'), { status: e && e.code === 'NOT_FOUND' ? 404 : 400, code: e && e.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'INVALID' }); }
  const approvals = g.approvals; const pv = previewsOf(R.P, id, g.previews);
  let findings = []; try { findings = findingsOf(R, id, g); } catch { findings = []; }
  const card = summary(product, st, pendingOf(approvals, id), pv.total, teamOf(product, st));
  return { available: true, demo: false, ...card, platforms: (st.design.platforms || product.design.platforms || []).slice(0, 6).map((x) => clip(x, 20)),
    gates: st.gates.map((g) => gateRow(g, ctx.tt)), dqsFull: dqsOf(st.dqs), dod: dodOf(st.dod), checks: checksOf(st, R.DS.loadProfiles()), findingList: findings, previews: pv,
    notes: (st.notes || []).slice(0, 10).map((n) => clip(n, 40)), integrity: st.integrity ? { status: clip(st.integrity.status, 20) } : null, facts: st.facts ? { designMd: !!st.facts.designMd, knownLimits: !!st.facts.knownLimits, screens: st.facts.inventory ? st.facts.inventory.screens : null } : null,
    utilisation: await utilisation(ctx, d, id) };
}

// ---------------------------------------------------------------- Comparison workspace (Extension 5 / phase V): GET /api/agents/design-compare?id= and the PNG route /api/agents/preview-image
// Pure shaping (buildCompare) + two readers. Nothing here writes. Provenance is passed on exactly as recorded by the capture runner (a clipped copy, no url / path):
// a screenshot is a REAL capture (kind screenshot, manifest.capture), a mockup is a DESIGN; the two are never merged. A picture counts as an approved baseline only when
// approvedBaselines() of visual-capture.mjs says so (an APPROVED gui decision bound to the sha of the file); without that library the state is "unknown", never "approved".
const SHA_RE = /^[a-f0-9]{64}$/;
const MAX_IMG_BYTES = 5 * 1024 * 1024;
const numOrNull = (v) => (Number.isFinite(v) ? v : null);
const idNum = (id) => Number(String(id).slice(2)) || 0;
const provOf = (c) => ({ engine: clip(c.engine, 20), toolVersion: clip(c.toolVersion, 30), browser: clip(c.browser, 60), viewport: c.viewport ? { width: numOrNull(c.viewport.width), height: numOrNull(c.viewport.height) } : null, dpr: numOrNull(c.dpr),
  theme: clip(c.theme, 10), locale: clip(c.locale, 20), state: clip(c.state, 30), fixture: clip(c.fixture, 80), capturedAt: clip(c.capturedAt, 40), os: clip(c.env && c.env.os, 20), browserMajor: numOrNull(c.env && c.env.browserMajor), mode: clip(c.mode, 20) });
export function buildCompare({ productId, previews, approvals, approvedIds, findings }) {
  const aps = (approvals || []).filter((a) => a && a.kind === 'design' && a.subject && a.subject.stage === 'baseline' && a.subject.productId === productId);
  const baselineState = (m) => {
    if (approvedIds && approvedIds.has(m.id)) return { state: 'approved', approvalId: null };
    const mine = aps.filter((a) => a.subject.previewId === m.id && a.subject.rev === m.sha256);
    const pend = mine.find((a) => a.status === 'PENDING'); if (pend) return { state: 'pending', approvalId: clip(pend.id, 60) };
    const done = mine.find((a) => a.status === 'APPROVED'); if (done) return { state: approvedIds ? 'none' : 'unknown', approvalId: clip(done.id, 60) };
    return mine.some((a) => a.status === 'REJECTED') ? { state: 'rejected', approvalId: null } : { state: 'none', approvalId: null };
  };
  const by = new Map(); const slot = (name) => { const k = String(name || '').toLowerCase(); if (!by.has(k)) by.set(k, { screen: clip(name, 40), mockups: [], captures: [], diffs: [] }); return by.get(k); };
  for (const m of previews || []) {
    if (!m || !PREVIEW_RE.test(String(m.id))) continue;
    if (m.artifact === 'screenshot' && m.capture && m.kind === 'screenshot') {
      const c = m.capture; if (!c.viewport || !Number.isInteger(c.viewport.width) || !SHA_RE.test(String(m.sha256))) continue;
      const b = baselineState(m);
      slot(m.screen).captures.push({ id: m.id, ts: clip(m.ts, 40), iteration: numOrNull(m.iteration) || 1, supersedes: PREVIEW_RE.test(String(m.supersedes)) ? m.supersedes : null, supersededBy: PREVIEW_RE.test(String(m.supersededBy)) ? m.supersededBy : null,
        theme: c.theme === 'dark' ? 'dark' : 'light', width: c.viewport.width, height: numOrNull(c.viewport.height), state: clip(c.state, 30) || 'default', locale: clip(c.locale, 20) || '', sha256: m.sha256, bytes: numOrNull(m.bytes), baseline: b.state, baselineApprovalId: b.approvalId, provenance: provOf(c) });
    } else if (m.artifact === 'diff' && m.diffOf && PREVIEW_RE.test(String(m.diffOf.baseline)) && PREVIEW_RE.test(String(m.diffOf.candidate))) {
      const d = m.diffOf; const ratio = numOrNull(d.ratioPct); const thr = numOrNull(d.thresholdPct);
      slot(m.screen).diffs.push({ id: m.id, ts: clip(m.ts, 40), baseline: d.baseline, candidate: d.candidate, mismatched: numOrNull(d.mismatched), ratioPct: ratio, thresholdPct: thr, tolerance: numOrNull(d.tolerance), verdict: ratio != null && thr != null ? (ratio <= thr ? 'pass' : 'fail') : null,
        regions: Array.isArray(d.regions) ? d.regions.slice(0, 8).map((r) => ({ x: numOrNull(r.x), y: numOrNull(r.y), w: numOrNull(r.w), h: numOrNull(r.h), count: numOrNull(r.count) })) : [] });
    } else if (!m.artifact || m.artifact === 'mockup') {
      slot(m.screen).mockups.push({ id: m.id, title: clip(m.title, 120), ts: clip(m.ts, 40), status: clip(m.status, 20), themes: (m.themes || []).filter((t) => t === 'light' || t === 'dark'), frames: (m.frames || []).filter((f) => ['phone', 'tablet', 'desktop'].includes(f)), png: m.kind === 'mockup-image' && m.file === 'preview.png' && SHA_RE.test(String(m.sha256)), sha256: SHA_RE.test(String(m.sha256)) ? m.sha256 : null });
    }
  }
  const screens = [...by.values()].filter((s) => s.screen).sort((a, b) => a.screen.localeCompare(b.screen)).slice(0, 40).map((s) => ({ ...s,
    mockups: s.mockups.sort((a, b) => idNum(b.id) - idNum(a.id)).slice(0, 12), captures: s.captures.sort((a, b) => idNum(b.id) - idNum(a.id)).slice(0, 60), diffs: s.diffs.sort((a, b) => idNum(b.id) - idNum(a.id)).slice(0, 60) }));
  const fl = (findings || []).slice(0, 100).map((f) => ({ id: f.id, severity: f.severity, status: f.status, category: f.category, screen: f.screen, text: f.text, previewId: f.evidence && PREVIEW_RE.test(String(f.evidence.previewId || '')) ? f.evidence.previewId : null, region: f.region || null }));
  return { productId, screens, findings: fl, baselineKnown: !!approvedIds };
}
export async function designCompare(ctx, id) {
  if (typeof id !== 'string' || !PID_RE.test(id)) throw Object.assign(new Error('invalid request'), { status: 400, code: 'INVALID_ID' });
  if (ctx.demo) { const c = ctx.demo.compare && ctx.demo.compare.byProduct[id]; if (!c) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' });
    return { available: true, demo: true, ...buildCompare({ productId: id, previews: c.previews, approvals: c.approvals, approvedIds: new Set(c.approvedIds), findings: c.findings }) }; }
  const R = await realCtx(ctx); if (!R || !hasDesign(R.S, id)) throw Object.assign(new Error('not found'), { status: 404, code: 'NOT_FOUND' });
  // ONE gather per request (previews, records, approvals): passed to the findings and to the baseline lookup
  let g = null; try { g = R.D.gather(id, { withRev: false }); } catch { g = null; }
  const previews = g ? g.previews : []; const approvals = g ? g.approvals : R.X.manual().approvals;
  let findings = []; try { findings = g ? findingsOf(R, id, g) : []; } catch { findings = []; }
  let approvedIds = null; const VC = await ctx.lib('visual-capture.mjs');
  if (VC && typeof VC.approvedBaselines === 'function') { try { approvedIds = new Set([...VC.approvedBaselines(id, undefined, { previews }).values()].map((b) => b.manifest.id)); } catch { approvedIds = null; } }
  return { available: true, demo: false, ...buildCompare({ productId: id, previews, approvals, approvedIds, findings }) };
}
// -> { status: 200, buf, sha256 } | throws { status, code } ; PNG only (magic), the sha of the bytes must equal the manifest sha, <= 5 MB, no path in any error
const imgErr = (status, code, message) => Object.assign(new Error(message), { status, code });
export async function compareImage(ctx, productId, previewId) {
  if (typeof productId !== 'string' || !PID_RE.test(productId) || typeof previewId !== 'string' || !PREVIEW_RE.test(previewId)) throw imgErr(400, 'INVALID_ID', 'invalid request');
  let buf; let want;
  if (ctx.demo) {
    const hit = ctx.demo.compare && ctx.demo.compare.image(productId, previewId); if (!hit) throw imgErr(404, 'NOT_FOUND', 'not found');
    buf = hit.buf; want = hit.sha256;
  } else {
    const R = await realCtx(ctx); if (!R || !R.P || !hasDesign(R.S, productId)) throw imgErr(404, 'NOT_FOUND', 'not found');
    let got; try { got = R.P.getPreview(productId, previewId); } catch { throw imgErr(404, 'NOT_FOUND', 'not found'); }
    const m = got.manifest;
    if (!['screenshot', 'mockup-image'].includes(m.kind) || m.file !== 'preview.png' || !SHA_RE.test(String(m.sha256))) throw imgErr(415, 'IMG_NOT_PNG', 'unsupported image');
    // the preview folder (and the file) must resolve INSIDE this product's preview store: a symlinked folder or file never leaves it
    let realDir; let root; try { realDir = realpathSync(got.dir); root = realpathSync(join(R.S.productDir(productId), 'previews')); } catch { throw imgErr(404, 'NOT_FOUND', 'not found'); }
    if (!(realDir === root || realDir.startsWith(root + sep)) || realDir === root) throw imgErr(404, 'NOT_FOUND', 'not found');
    const file = join(realDir, 'preview.png'); let st; try { st = lstatSync(file); } catch { throw imgErr(404, 'NOT_FOUND', 'not found'); }
    if (st.isSymbolicLink() || !st.isFile()) throw imgErr(404, 'NOT_FOUND', 'not found');
    if (st.size > MAX_IMG_BYTES) throw imgErr(413, 'IMG_TOO_LARGE', 'too large');
    try { buf = readFileSync(file); } catch { throw imgErr(404, 'NOT_FOUND', 'not found'); }
    want = m.sha256;
  }
  if (buf.length > MAX_IMG_BYTES) throw imgErr(413, 'IMG_TOO_LARGE', 'too large');
  if (buf.length < 33 || !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw imgErr(415, 'IMG_NOT_PNG', 'unsupported image');
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== want) throw imgErr(409, 'IMG_SHA_MISMATCH', 'conflict');
  return { status: 200, buf, sha256: sha };
}
export { PID_RE, DESIGN_AGENTS };
