// AI Software House - design core (Extension 5, slice E1-1; plan 3.1-3.9). Deterministic: no model, no network. Used by design-cli.mjs.
// Records (same lock + hash chain as every factory record): design.init, design.finding, design.finding.resolved, design.assessment (attested assessors only),
// a11y.run and design.check (written only by `design check ...`), design.handoff (written only by the validator `design handoff`).
// WRITER MATRIX (plan 3.2) - enforced here, every other combination is refused with a DESIGN_* StoreError:
//   finding / resolve / assess : --claimed-by must be one of ASSESSOR_AGENTS; direction + gate statements only design-director; the author (ui-designer) and
//                                 any developer are refused (independence). readiness additionally requires the hook's attestation of that agent type.
//   a11y.run / design.check / design.handoff : only the CLI checkers below. screenshot / diff / baseline: not writable here at all (phase V).
import { readFileSync, existsSync, lstatSync, mkdirSync, writeFileSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as S from './factory-store.mjs';
import * as P from './preview.mjs';
import * as M from './manage.mjs';
import * as F from './factory.mjs';
import * as D from './design-score.mjs';
import * as T from './design-tokens.mjs';
import * as I from './design-inventory.mjs';
import { computeRev } from './rev.mjs';
import { redactNote, redactLog } from './redact.mjs';
import { isInside } from './platform.mjs';
import { isModelId, effectiveCapabilities } from './models.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const err = (code, message, vars) => new S.StoreError(code, message, vars);
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
export const PROFILE_NAMES = () => Object.keys(D.loadProfiles().profiles);
export const MODES = ['assessment', 'direction', 'gate'];
const PLATFORM_RE = /^[a-z][a-z0-9-]{0,20}$/;
const SCREEN_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const FINDING_RE = /^F-[a-f0-9]{8}$/;
export const ARTIFACTS = P.ARTIFACTS;
const MAX_TEXT = 500;
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024; // SEC-L6: evidence is hashed, so it is bounded
export const FIXED_PAIRS = 'design/tokens/contrast-pairs.json'; export const FIXED_INVENTORY = 'design/SCREENS.md';

// ---------------------------------------------------------------- product-relative files (read-only, symlinks refused, never outside the product folder)
export const baseOf = (product) => (product.productPath === '.' ? product.root : join(product.root, ...product.productPath.split('/')));
function insideBase(product, full) {
  try { const rb = realpathSync.native(baseOf(product)); const rf = realpathSync.native(full); return rf === rb || isInside(rb, rf); } catch { return false; }
}
// -> { rel, full } or throws DESIGN_BAD_PATH
export function resolveRel(product, relIn) {
  let rel; try { rel = S.normalizeProductPath(relIn); } catch { throw err('DESIGN_BAD_PATH', 'the path must be relative and stay inside the product folder', { path: String(relIn).slice(0, 80) }); }
  if (rel === '.') throw err('DESIGN_BAD_PATH', 'a file path is required', { path: '.' });
  return { rel, full: join(baseOf(product), ...rel.split('/')) };
}
export function readText(product, relIn, max = 1024 * 1024) {
  const { rel, full } = resolveRel(product, relIn);
  let st; try { st = lstatSync(full); } catch { return null; }
  if (st.isSymbolicLink() || !st.isFile()) throw err('DESIGN_BAD_PATH', 'the file must be a regular file (no symlink)', { path: rel.slice(0, 80) });
  if (st.size > max) throw err('DESIGN_BAD_PATH', 'the file is too large', { path: rel.slice(0, 80) });
  if (!insideBase(product, full)) throw err('DESIGN_BAD_PATH', 'the file leaves the product folder (a symlinked folder?)', { path: rel.slice(0, 80) });
  return readFileSync(full, 'utf8');
}
const listDir = (product, relDir) => { try { const { full } = resolveRel(product, relDir); const st = lstatSync(full); if (st.isSymbolicLink() || !st.isDirectory() || !insideBase(product, full)) return []; return readdirSync(full).sort().map((n) => relDir + '/' + n); } catch { return []; } };
const isFile = (product, rel) => { try { const { full } = resolveRel(product, rel); const st = lstatSync(full); return st.isFile() && !st.isSymbolicLink(); } catch { return false; } };
const isDir = (product, rel) => { try { const { full } = resolveRel(product, rel); const st = lstatSync(full); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };

export function tokenFilesOf(product, explicit) {
  if (explicit) { const rel = resolveRel(product, explicit).rel; return isDir(product, rel) ? listDir(product, rel).filter((f) => /\.(css|json)$/i.test(f) && !/contrast-pairs/i.test(f)).slice(0, 20) : isFile(product, rel) ? [rel] : []; }
  const sp = product.design && product.design.systemPath; if (sp) return tokenFilesOf(product, sp);
  const ok = (f) => /\.(css|json)$/i.test(f) && !/contrast-pairs/i.test(f) && isFile(product, f);
  const c = [...listDir(product, 'design/tokens').filter(ok), ...listDir(product, 'design/design-system').filter((f) => ok(f) && /token/i.test(f)), ...['design/tokens.css', 'design/tokens.json'].filter(ok)];
  return [...new Set(c)].slice(0, 20);
}
export const pairsFileOf = (product, explicit) => (explicit ? resolveRel(product, explicit).rel : ['design/tokens/contrast-pairs.json', 'design/design-system/contrast-pairs.json'].find((f) => isFile(product, f)) || null);

// ---------------------------------------------------------------- gathering for the pure functions
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
export const configOf = () => readJson(join(S.aihRoot(), 'config.json'), {});
export function gather(productId, { withRev = true } = {}) {
  const product = S.requireProduct(productId);
  const { records, integrity } = S.readRecords(productId);
  const attestations = F.readAttestations({ recIds: F.attestationIdsOf(records) }); // the same ids readiness loads (CR-1): design records + the chosen build record + the chosen gate records
  const attestFn = (rec) => F.attestationFor(rec, attestations);
  let previews = []; try { previews = P.listPreviews(productId); } catch { previews = []; }
  let rev = null; if (withRev) { try { rev = computeRev({ root: product.root, productPath: product.productPath, revExclude: S.revExcludeOf(product) }).rev; } catch { rev = null; } }
  const pc = S.planContext(product);
  return { product, records, integrity, previews, approvals: M.manual().approvals, attestations, attest: attestFn, builders: F.designBuilders(records, attestFn), rev, level: pc.level, ui: pc.ui, authDataPii: pc.authDataPii };
}
export function factsOf(product) {
  const f = { designMd: isFile(product, 'design/DESIGN.md'), knownLimits: false, inventory: null, screenNames: [], tokensFiles: tokenFilesOf(product), assetsDir: isDir(product, 'design/assets') || isDir(product, 'design/branding') };
  try {
    const md = readText(product, 'design/DESIGN.md');
    if (md != null) { const m = /^#{1,3}\s*(?:\d+\.\s*)?Known limits\s*$/im.exec(md); if (m) { const body = md.slice(m.index + m[0].length).split(/^#{1,3}\s/m)[0]; f.knownLimits = !I.isStubText(body); } }
  } catch { /* unreadable: not documented */ }
  try {
    const sc = readText(product, 'design/SCREENS.md');
    if (sc != null) { const inv = I.parseInventory(sc); const chk = I.checkInventory(inv); f.inventory = chk; f.screenNames = inv.screens.filter((s) => !/^example\b/i.test(s.name)).map((s) => ({ id: s.id, name: s.name, status: s.status })); }
  } catch { /* unreadable */ }
  return f;
}
export function status(productId, o = {}) {
  const g = o.gathered || gather(productId, o); const facts = factsOf(g.product); // o.gathered: a caller (the Control Center API) that already gathered passes it down: one read per request
  // SEC-L7: a handoff counts only while the file still has the hash the validator recorded (the LATEST record per screen is re-hashed)
  const latestHandoff = new Map(); for (const r of g.records) if (r.valid && r.type === 'design.handoff' && typeof r.screen === 'string') latestHandoff.set(r.screen, r);
  const handoffs = []; const staleHandoffs = [];
  for (const [screen, r] of latestHandoff) { let now = null; try { const md = readText(g.product, r.file || `design/handoff/${screen}.md`); now = md == null ? null : sha256(md); } catch { now = null; } (now && now === r.sha256 ? handoffs : staleHandoffs).push(screen); }
  const applic = {};
  for (const gate of D.DESIGN_GATES) {
    try { applic[gate] = g.level ? S.gateApplicability(gate, g.level, { ui: g.ui, authDataPii: g.authDataPii }) : { state: 'mandatory' }; } catch { applic[gate] = { state: 'mandatory' }; }
    // CR-11: an owner's N/A decision (Control Center) is honoured exactly like readiness does
    if (applic[gate].state !== 'na') { const na = g.records.filter((r) => r.valid && r.type === 'gate' && r.gate === gate && r.evidenceType === 'manual-owner' && r.writer === 'dashboard-post' && r.verdict === 'NA' && r.reason).pop(); if (na) applic[gate] = { state: 'na', reason: na.reason, via: 'owner', recId: na.recId }; }
  }
  const st = D.designStatus({ product: g.product, records: g.records, previews: g.previews, approvals: g.approvals, attest: g.attest, builders: g.builders, rev: g.rev, level: g.level, ui: g.ui, facts, handoffs, staleHandoffs, applic });
  if (!g.level) st.notes.push('no-level');
  return { ...st, integrity: { status: g.integrity.status }, facts: { designMd: facts.designMd, knownLimits: facts.knownLimits, tokensFiles: facts.tokensFiles, inventory: facts.inventory ? { screens: facts.inventory.screens, ok: facts.inventory.ok, summary: facts.inventory.summary } : null } };
}

// ---------------------------------------------------------------- telemetry (best effort, llm:false)
const emit = (type, meta) => S.emitEvent(type, meta);

// ---------------------------------------------------------------- design init
// product.design is the first init; later changes count only from an attested design-director (SEC-M2). -> { platforms, dqsProfile, threshold, systemPath? }
export function effectiveDesign(productId) {
  const product = S.requireProduct(productId); if (!product.design) return null;
  const { records } = S.readRecords(productId);
  const inits = records.filter((r) => r.valid && r.type === 'design.init' && r.change === true);
  if (!inits.length) return { ...product.design };
  const atts = F.readAttestations({ recIds: inits.map((r) => r.recId) });
  return D.analyzeDesign({ product, records: inits, attest: (rec) => F.attestationFor(rec, atts) }).design;
}
const TEMPLATES = join(here, '..', 'templates', 'design');
const fill = (text, vars) => text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
// SEC-L5: a markdown file only, an absolute path without dot segments, never inside a credential folder, no symlink, secrets redacted from its text
const SECRET_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.npm', '.netrc', '.config', '.password-store', 'Library/Keychains'];
export function ownerTemplate() {
  const f = configOf().designTemplate; if (typeof f !== 'string' || !f) return null;
  if (!isAbsolute(f) || !/\.md$/i.test(f) || f.split(/[\\/]/).some((x) => x === '..' || x === '.')) return null;
  try {
    const st = lstatSync(f); if (!st.isFile() || st.isSymbolicLink() || st.size >= 200 * 1024) return null;
    const real = realpathSync.native(f); const home = (() => { try { return realpathSync.native(process.env.HOME || process.env.USERPROFILE || homedir()); } catch { return process.env.HOME || homedir(); } })();
    for (const d of SECRET_DIRS) { const dir = join(home, ...d.split('/')); if (real === dir || real.startsWith(dir + sep)) return null; }
    return redactLog(readFileSync(real, 'utf8'));
  } catch { /* generic template */ }
  return null;
}
const list = (v, re, label, max = 8) => {
  const a = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  if (a.length > max || a.some((x) => !re.test(x))) throw err('DESIGN_INVALID', 'invalid ' + label, { field: label }); return a;
};
export function designInit(productId, { platforms, profile, threshold, systemPath, screens, claimedBy } = {}) {
  const product = S.requireProduct(productId); if (product.status === 'archived') throw err('ARCHIVED', 'the product is archived', { id: productId });
  const prev = effectiveDesign(productId) || {};
  const pl = platforms != null && platforms !== '' ? list(platforms, PLATFORM_RE, 'platforms') : prev.platforms || (product.targets && product.targets.length ? list(product.targets, PLATFORM_RE, 'platforms') : ['web']);
  const prof = profile ?? prev.dqsProfile ?? 'default'; if (!PROFILE_NAMES().includes(prof)) throw err('DESIGN_INVALID', 'unknown DQS profile', { field: 'profile', allowed: PROFILE_NAMES().join(', ') });
  let thr = threshold != null && threshold !== '' ? Number(threshold) : prev.threshold ?? D.loadProfiles().defaultThreshold;
  if (!Number.isInteger(thr) || thr < 1 || thr > 100) throw err('DESIGN_INVALID', 'the threshold must be a whole number from 1 to 100', { field: 'threshold' });
  let sp = prev.systemPath;
  if (systemPath) { sp = resolveRel(product, systemPath).rel; }
  const first = !product.design;
  // SEC-M2: once the design is set up, a different platform / profile / threshold / system path is a CHANGE: only a design-director may request it (attested record), the CLI never lowers the bar by itself
  const changed = !first && (JSON.stringify(pl) !== JSON.stringify(prev.platforms) || prof !== prev.dqsProfile || thr !== prev.threshold || (sp || null) !== (prev.systemPath || null));
  if (changed) requireAssessor(claimedBy, { director: true });
  const level = product.level || null;
  const want = [['design/DESIGN.md', 'DESIGN.md'], ['design/DESIGN-DECISIONS.md', 'DESIGN-DECISIONS.md'], ...((screens || ['L2', 'L3', 'L4'].includes(level)) ? [['design/SCREENS.md', 'SCREENS.md']] : [])];
  const vars = { PRODUCT_NAME: product.name, PRODUCT_ID: product.id, LEVEL: level || '-', PLATFORMS: pl.join(', '), OWNER_ROLE: 'owner', TOKENS_PATH: sp || 'not yet written' };
  const created = [];
  const dir = join(baseOf(product), 'design');
  try { const st = lstatSync(dir); if (st.isSymbolicLink() || !st.isDirectory()) throw err('DESIGN_BAD_PATH', 'design must be a plain folder', { path: 'design' }); } catch (e) { if (e instanceof S.StoreError) throw e; if (e.code !== 'ENOENT') throw e; }
  for (const [rel, tpl] of want) {
    if (isFile(product, rel)) continue;
    let text = tpl === 'DESIGN.md' ? ownerTemplate() : null; if (text == null) text = readFileSync(join(TEMPLATES, tpl), 'utf8');
    mkdirSync(dir, { recursive: true });
    if (!insideBase(product, dir)) throw err('DESIGN_BAD_PATH', 'design leaves the product folder', { path: 'design' });
    try { writeFileSync(join(baseOf(product), ...rel.split('/')), fill(text, vars), { flag: 'wx', mode: 0o644 }); created.push(rel); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  if (first) S.withProductLock(productId, () => {
    const p = S.requireProduct(productId); p.design = { platforms: pl, dqsProfile: prof, threshold: thr, ...(sp ? { systemPath: sp } : {}) }; p.updatedAt = new Date().toISOString();
    S.writeAtomic(join(S.productDir(productId), 'product.json'), p);
  });
  const rec = S.appendRecord(productId, { type: 'design.init', writer: 'cli', platforms: pl, dqsProfile: prof, threshold: thr, ...(sp ? { systemPath: sp } : {}), ...(changed ? { change: true, claimedBy: String(claimedBy).trim() } : {}), files: created });
  if (first) emit('design.started', { product: productId, platforms: pl.length });
  return { design: changed ? prev : { platforms: pl, dqsProfile: prof, threshold: thr, ...(sp ? { systemPath: sp } : {}) }, requested: { platforms: pl, dqsProfile: prof, threshold: thr, ...(sp ? { systemPath: sp } : {}) }, changed, created, first, ui: !!product.ui, ...rec };
}

// ---------------------------------------------------------------- writer matrix
export function requireAssessor(claimedBy, { director = false } = {}) {
  const who = String(claimedBy ?? '').trim();
  if (!who) throw err('DESIGN_WRITER_REQUIRED', '--claimed-by <agent> is required', { allowed: D.ASSESSOR_AGENTS.join(', ') });
  if (who === 'ui-designer' || who === 'dizajn') throw err('DESIGN_AUTHOR_CANNOT_JUDGE', 'the author of the design cannot judge it (independence)', { agent: who });
  if (!D.ASSESSOR_AGENTS.includes(who)) throw err('DESIGN_WRITER_REFUSED', 'only an attested design-director, qa-tester or pristupnost may write findings and assessments', { agent: who.slice(0, 40), allowed: D.ASSESSOR_AGENTS.join(', ') });
  if (director && !D.DIRECTOR_AGENTS.includes(who)) throw err('DESIGN_DIRECTOR_ONLY', 'direction notes and gate statements come only from the design-director', { agent: who });
  return who;
}
export const REF_PREVIEW = /^p-\d{3,5}$/;
// a ref is a preview id, a chain record id or product-relative path[:line]. -> { ref, kind: 'png' | 'text' | 'record', ... } or throws DESIGN_BAD_EVIDENCE
export function resolveRef(productId, product, refIn, { chain } = {}) {
  const ref = String(refIn ?? '').trim();
  if (REF_PREVIEW.test(ref)) {
    let m; try { m = P.getPreview(productId, ref).manifest; } catch { throw err('DESIGN_BAD_EVIDENCE', 'the evidence preview does not exist', { ref }); }
    return { ref, kind: m.kind === 'mockup-image' || m.kind === 'screenshot' ? 'png' : 'text', ts: m.ts, sha256: m.sha256 };
  }
  if (S.REC_ID_RE.test(ref) && !/[\\/]/.test(ref) && !/\.[a-z0-9]{1,5}(:\d+)?$/i.test(ref)) {
    const rec = (chain || S.readRecords(productId).records).find((r) => r.recId === ref && r.valid);
    if (!rec) throw err('DESIGN_BAD_EVIDENCE', 'the evidence record does not exist in the chain', { ref: ref.slice(0, 40) });
    return { ref, kind: 'record', seq: rec.seq, ts: rec.ts };
  }
  const m = /^(.+?)(?::(\d{1,6}))?$/.exec(ref); const rel = m && m[1];
  if (!rel) throw err('DESIGN_BAD_EVIDENCE', 'the evidence must be a preview id, a record id or file:line', { ref: ref.slice(0, 40) });
  let full; try { ({ full } = resolveRel(product, rel)); } catch { throw err('DESIGN_BAD_EVIDENCE', 'the evidence file must be inside the product folder', { ref: ref.slice(0, 60) }); }
  let st; try { st = lstatSync(full); } catch { throw err('DESIGN_BAD_EVIDENCE', 'the evidence file does not exist', { ref: ref.slice(0, 60) }); }
  if (!st.isFile() || st.isSymbolicLink() || !insideBase(product, full)) throw err('DESIGN_BAD_EVIDENCE', 'the evidence must be a regular file inside the product folder', { ref: ref.slice(0, 60) });
  if (st.size > MAX_EVIDENCE_BYTES) throw err('DESIGN_BAD_EVIDENCE', 'the evidence file is larger than 5 MB', { ref: ref.slice(0, 60) });
  return { ref, kind: /\.(png|jpe?g|webp|gif)$/i.test(rel) ? 'png' : 'text', file: S.normalizeProductPath(rel), ...(m[2] ? { line: Number(m[2]) } : {}), sha256: sha256(readFileSync(full)), mtime: st.mtimeMs };
}
const evidenceField = (e) => (e.kind === 'record' ? { recId: e.ref } : REF_PREVIEW.test(e.ref) ? { previewId: e.ref, sha256: e.sha256 } : { file: e.file, ...(e.line ? { line: e.line } : {}), sha256: e.sha256 });

// ---------------------------------------------------------------- findings
export function findingAdd(productId, { kind, severity, category, screen, evidence, text, claimedBy } = {}) {
  const product = S.requireProduct(productId); const who = requireAssessor(claimedBy);
  if (!D.FINDING_KINDS.includes(kind)) throw err('DESIGN_INVALID', 'kind must be visual, a11y, ux, consistency or platform', { field: 'kind' });
  if (!D.SEVERITIES.includes(severity)) throw err('DESIGN_INVALID', 'severity must be critical, major or minor', { field: 'severity' });
  if (!D.CATEGORIES().includes(category)) throw err('DESIGN_INVALID', 'category must be one of ' + D.CATEGORIES().join(', '), { field: 'category' });
  if (!SCREEN_RE.test(String(screen ?? ''))) throw err('DESIGN_INVALID', 'a screen name is required', { field: 'screen' });
  const body = redactNote(text, MAX_TEXT); if (body.length < 5) throw err('DESIGN_INVALID', 'the finding needs a short text', { field: 'text' });
  if (!evidence) throw err('DESIGN_EVIDENCE_REQUIRED', 'a finding needs evidence (--preview, --rec or --file path:line)', {});
  const ev = resolveRef(productId, product, evidence);
  const recId = S.newRecId(); const findingId = 'F-' + recId.split('-').pop();
  const rec = S.appendRecord(productId, { type: 'design.finding', writer: 'cli', findingId, kind, severity, category, screen: String(screen), evidence: evidenceField(ev), text: body, claimedBy: who }, { recId });
  if (kind === 'visual') emit('visual.finding.created', { product: productId, severity, category });
  return { findingId, ...rec };
}
export function findingResolve(productId, findingId, { evidence, note, claimedBy } = {}) {
  const product = S.requireProduct(productId); const who = requireAssessor(claimedBy);
  if (!FINDING_RE.test(String(findingId))) throw err('DESIGN_INVALID', 'invalid finding id', { field: 'finding' });
  const { records } = S.readRecords(productId);
  const f = records.find((r) => r.valid && r.type === 'design.finding' && r.findingId === findingId);
  if (!f) throw err('DESIGN_FINDING_NOT_FOUND', 'finding does not exist', { id: findingId });
  // CR-3: a second resolve is refused only when an EARLIER one was attested (it counts); an unattested resolve must not lock the finding open forever
  // NEW-2: the lock is the ANALYSIS result (builder, attestation and related-evidence rules included): refuse only when the finding is really closed
  if (records.some((r) => r.valid && r.type === 'design.finding.resolved' && r.findingId === findingId)) { const row = findingList(productId, {}).find((x) => x.findingId === findingId); if (row && !row.open) throw err('DESIGN_ALREADY_RESOLVED', 'the finding is already resolved', { id: findingId }); }
  if (!evidence) throw err('DESIGN_EVIDENCE_REQUIRED', 'resolving needs NEWER evidence (a re-capture, a re-check record or a changed file) via --preview, --rec or --file', {});
  const ev = resolveRef(productId, product, evidence, { chain: records });
  let newer = false;
  if (ev.kind === 'record') newer = ev.seq > f.seq;
  else if (REF_PREVIEW.test(ev.ref)) newer = Date.parse(ev.ts) > Date.parse(f.ts) && ev.sha256 !== f.evidence?.sha256;
  else newer = ev.mtime > Date.parse(f.ts) && !(f.evidence?.file === ev.file && f.evidence?.sha256 === ev.sha256);
  if (!newer) throw err('DESIGN_EVIDENCE_NOT_NEWER', 'the evidence must be newer than the finding (a status flip is not a resolution)', { id: findingId });
  let previews = []; try { previews = P.listPreviews(productId); } catch { previews = []; }
  if (!D.relatedEvidence(f, evidenceField(ev), { records, previews })) throw err('DESIGN_EVIDENCE_NOT_RELATED', 'the evidence must be about this finding: a preview of the same screen, the same file, or a newer check record', { id: findingId });
  const rec = S.appendRecord(productId, { type: 'design.finding.resolved', writer: 'cli', findingId, evidence: evidenceField(ev), note: redactNote(note || '', 300), claimedBy: who });
  if (f.kind === 'visual') emit('visual.finding.resolved', { product: productId, severity: f.severity, category: f.category });
  return { findingId, kind: f.kind, ...rec };
}
export function findingList(productId, { open } = {}) {
  const g = gather(productId, { withRev: false });
  const A = D.analyzeDesign({ product: g.product, records: g.records, previews: g.previews, approvals: g.approvals, attest: g.attest, builders: g.builders });
  const rows = A.findings.map(({ findingId, severity, category, kind, screen, open: o, attested, evidence, text, resolution }) => ({ findingId, severity, category, kind, screen, open: o, attested, evidence, text, ...(resolution ? { resolution } : {}) }));
  return open ? rows.filter((r) => r.open) : rows;
}

// ---------------------------------------------------------------- assessment
// ratingsText: "usability=4@p-003|src/app.css:10;visual=3@p-003"  (category=rating@evidence|evidence)
export function parseRatings(text) {
  const out = {};
  for (const part of String(text ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z0-9]+)=([1-5])(?:@(.+))?$/.exec(part); if (!m) throw err('DESIGN_INVALID', 'a rating looks like category=1-5@evidence|evidence', { field: 'ratings' });
    if (!D.CATEGORIES().includes(m[1])) throw err('DESIGN_INVALID', 'category must be one of ' + D.CATEGORIES().join(', '), { field: 'ratings' });
    out[m[1]] = { rating: Number(m[2]), refs: (m[3] || '').split('|').map((x) => x.trim()).filter(Boolean) };
  }
  return out;
}
export function visionOf({ model, vision } = {}) {
  // SEC-M1: nobody can RAISE the vision of an assessment by declaring it. Without a known model the answer is `false` (declared false) or 'unknown'; with a model the registry capability decides,
  // and a declaration can only lower it.
  const declaredFalse = vision === false || vision === 'false';
  if (model == null || model === '') return declaredFalse ? false : 'unknown';
  if (!isModelId(model)) throw err('DESIGN_INVALID', 'invalid model id', { field: 'model' });
  const cap = effectiveCapabilities(configOf(), model).vision;
  return cap === false ? false : declaredFalse ? false : cap === true ? true : 'unknown';
}
export function assess(productId, { mode = 'assessment', ratings, note, claimedBy, model, vision, verdict, direction } = {}) {
  const product = S.requireProduct(productId);
  if (!MODES.includes(mode)) throw err('DESIGN_INVALID', 'mode must be assessment, direction or gate', { field: 'mode' });
  const who = requireAssessor(claimedBy, { director: mode !== 'assessment' });
  const v = visionOf({ model, vision }); const body = redactNote(note || '', MAX_TEXT);
  const fields = { type: 'design.assessment', writer: 'cli', mode, claimedBy: who, vision: v, ...(model ? { model: String(model) } : {}), note: body };
  if (mode === 'assessment') {
    const parsed = parseRatings(ratings); if (!Object.keys(parsed).length) throw err('DESIGN_INVALID', 'an assessment needs --ratings', { field: 'ratings' });
    const chain = S.readRecords(productId).records; fields.ratings = {};
    for (const [c, r] of Object.entries(parsed)) {
      if (!r.refs.length) throw err('DESIGN_EVIDENCE_REQUIRED', 'every rating needs at least one evidence reference (category ' + c + ')', { category: c });
      fields.ratings[c] = { rating: r.rating, evidence: r.refs.map((x) => { const e = resolveRef(productId, product, x, { chain }); return { ref: e.ref, kind: e.kind }; }) };
    }
  } else if (mode === 'direction') {
    if (body.length < 10) throw err('DESIGN_INVALID', 'a direction note needs the decision and its reason (--note)', { field: 'note' });
    if (direction) { if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(String(direction))) throw err('DESIGN_INVALID', 'invalid direction slug', { field: 'direction' }); fields.direction = String(direction); }
  } else {
    if (!['pass', 'fail'].includes(verdict)) throw err('DESIGN_INVALID', 'a gate statement needs --verdict pass|fail', { field: 'verdict' });
    if (body.length < 10) throw err('DESIGN_INVALID', 'a gate statement needs a short summary (--note)', { field: 'note' });
    fields.verdict = verdict;
  }
  const rec = S.appendRecord(productId, fields);
  emit('design.review.completed', { product: productId, mode, categories: Object.keys(fields.ratings || {}).length, vision: v === true });
  return { mode, vision: v, categories: Object.keys(fields.ratings || {}), ...rec };
}

// ---------------------------------------------------------------- checks (deterministic, no browser)
const checkRow = (id, category, status, detail) => ({ id, category, status, ...(detail ? { detail: String(detail).slice(0, 200) } : {}) });
const summary = (checks) => ({ passed: checks.filter((c) => c.status === 'pass').length, failed: checks.filter((c) => c.status === 'fail').length, notRun: checks.filter((c) => c.status === 'notrun').length, na: checks.filter((c) => c.status === 'na').length });
// SEC-M3: the inputs of a check are FIXED by the product (design.systemPath / tokens folder, design/tokens/contrast-pairs.json, design/SCREENS.md). A run with a caller-chosen --file / --pairs that differs is ad hoc:
// it is recorded `adhoc: true` and never counts in the score or the gates, so it can neither clear a FAIL nor invent a PASS.
const fixedProduct = (productId, product) => ({ ...product, design: effectiveDesign(productId) || product.design });
function adhocOf(product, { file, pairs } = {}) {
  if (file && JSON.stringify(tokenFilesOf(product, file)) !== JSON.stringify(tokenFilesOf(product))) return true;
  if (pairs && resolveRel(product, pairs).rel !== pairsFileOf(product)) return true;
  return false;
}
function contrastOf(product, { file, pairs }) {
  const tf = tokenFilesOf(product, file); const pf = pairsFileOf(product, pairs);
  if (!tf.length) return { check: checkRow('contrast-pairs', 'a11y', 'notrun', 'no tokens file found (design/tokens/*.css|json or design.systemPath)'), rows: [], tokenFiles: [] };
  if (!pf) return { check: checkRow('contrast-pairs', 'a11y', 'notrun', 'no contrast pairs declared (design/tokens/contrast-pairs.json)'), rows: [], tokenFiles: tf };
  const text = readText(product, pf); let list; try { list = JSON.parse(text); } catch { throw err('DESIGN_INVALID', 'the pairs file is not valid JSON', { field: 'pairs' }); }
  const v = T.validatePairs(Array.isArray(list) ? list : list && list.pairs); if (!v.ok) throw err('DESIGN_INVALID', v.error, { field: 'pairs' });
  const tokens = T.mergeTokens(tf.map((f) => T.extractTokens(readText(product, f) || '', f)));
  const rows = T.checkPairs(tokens, v.pairs); const bad = rows.filter((r) => !r.ok);
  return { check: checkRow('contrast-pairs', 'a11y', rows.length === 0 ? 'notrun' : bad.length ? 'fail' : 'pass', rows.length === 0 ? 'the pairs file is empty' : bad.length ? `${bad.length} of ${rows.length} pairs fail: ` + bad.slice(0, 3).map((r) => `${r.theme} ${r.fg}/${r.bg} ${r.ratio ?? '?'}<${r.min}`).join('; ') : `${rows.length} pairs pass`), rows, tokenFiles: tf };
}
export function checkTokens(productId, { file, pairs } = {}) {
  const product = fixedProduct(productId, S.requireProduct(productId)); const adhoc = adhocOf(product, { file, pairs });
  const tf = tokenFilesOf(product, file); const checks = []; let analysis = null; let contrast = null;
  if (!tf.length) {
    checks.push(checkRow('hardcoded-literals', 'consistency', 'notrun', 'no tokens file found'), checkRow('unknown-tokens', 'consistency', 'notrun', 'no tokens file found'));
  } else {
    const tokenFiles = tf.map((f) => ({ rel: f, text: readText(product, f) || '' }));
    const walk = T.walkSources(baseOf(product), { skip: new Set(tf) });
    analysis = T.analyseSources(tokenFiles, walk.files);
    const nTok = analysis.names.length;
    if (!nTok) checks.push(checkRow('hardcoded-literals', 'consistency', 'notrun', 'the tokens file declares no tokens'), checkRow('unknown-tokens', 'consistency', 'notrun', 'the tokens file declares no tokens'));
    else {
      checks.push(checkRow('hardcoded-literals', 'consistency', analysis.literals.length ? 'fail' : 'pass', analysis.literals.length ? `${analysis.literals.length} literals, first ${analysis.literals[0].file}:${analysis.literals[0].line}` : `${walk.files.length} files scanned${walk.truncated ? ' (truncated)' : ''}`));
      checks.push(checkRow('unknown-tokens', 'consistency', analysis.unknown.length ? 'fail' : 'pass', analysis.unknown.length ? `${analysis.unknown.length} unknown, first --${analysis.unknown[0].name} (${analysis.unknown[0].file}:${analysis.unknown[0].line})` : null));
    }
    analysis.truncated = walk.truncated;
  }
  contrast = contrastOf(product, { file, pairs }); checks.push(contrast.check);
  const rec = S.appendRecord(productId, { type: 'design.check', writer: 'cli', check: 'tokens', checks, tokenFiles: tf, summary: summary(checks), ...(adhoc ? { adhoc: true } : {}) });
  return { checks, analysis, contrast, adhoc, ...rec };
}
export function checkInventory(productId, { file } = {}) {
  const product = S.requireProduct(productId); const rel = file || FIXED_INVENTORY; const adhoc = S.normalizeProductPath(rel) !== FIXED_INVENTORY;
  const md = readText(product, rel); if (md == null) throw err('DESIGN_NO_FILE', 'the screen inventory does not exist', { path: rel });
  const inv = I.parseInventory(md); const res = I.checkInventory(inv);
  const checks = [checkRow('inventory-complete', 'usability', res.ok ? 'pass' : 'fail', res.ok ? `${res.screens} screens` : `${res.summary.scenarioGaps} without scenario, ${res.summary.stateGaps} with missing states${res.problems.length ? ', ' + res.problems[0].code : ''}`)];
  const rec = S.appendRecord(productId, { type: 'design.check', writer: 'cli', check: 'inventory', checks, file: S.normalizeProductPath(rel), summary: summary(checks), ...(adhoc ? { adhoc: true } : {}) });
  return { res, inv, checks, adhoc, ...rec };
}
export function checkA11yStatic(productId, { file, pairs } = {}) {
  const product = fixedProduct(productId, S.requireProduct(productId)); const checks = []; const adhoc = adhocOf(product, { file, pairs });
  const contrast = contrastOf(product, { file, pairs }); checks.push(contrast.check);
  const heads = P.listPreviews(productId).filter((p) => !p.supersededBy && p.file && /\.(html|svg)$/.test(p.file) && p.artifact !== 'tokens');
  const agg = { 'img-alt': { applicable: 0, failed: 0 }, 'input-labels': { applicable: 0, failed: 0 } }; const bad = [];
  for (const m of heads) {
    let buf; try { const { dir } = P.getPreview(productId, m.id); buf = readFileSync(join(dir, m.file)); } catch { continue; }
    if (sha256(buf) !== m.sha256) continue; // a preview whose file changed on disk is not judged
    const r = I.a11yStatic(P.scan(buf.toString('utf8')).tags);
    for (const k of I.MEASURED_STATIC) { agg[k].applicable += r[k].applicable; agg[k].failed += r[k].failed; if (r[k].failed) bad.push(`${k}:${m.id}`); }
  }
  for (const k of I.MEASURED_STATIC) checks.push(!heads.length ? checkRow(k, 'a11y', 'notrun', 'no HTML or SVG preview registered') : !agg[k].applicable ? checkRow(k, 'a11y', 'na', 'nothing to check in the previews') : checkRow(k, 'a11y', agg[k].failed ? 'fail' : 'pass', agg[k].failed ? `${agg[k].failed} of ${agg[k].applicable} (${bad.filter((b) => b.startsWith(k)).slice(0, 3).join(', ')})` : `${agg[k].applicable} checked`));
  const s = summary(checks);
  const rec = S.appendRecord(productId, { type: 'a11y.run', writer: 'cli', tool: 'house.mjs design check a11y-static', scope: 'static', checks, summary: s, ...(adhoc ? { adhoc: true } : {}), ...(contrast.tokenFiles.length ? { tokenFiles: contrast.tokenFiles } : {}) });
  emit('accessibility.test.completed', { product: productId, passed: s.passed, failed: s.failed, notRun: s.notRun, scope: 'static' });
  return { checks, contrast, adhoc, summary: s, notRunBrowser: D.loadProfiles().a11yBrowserChecks, ...rec };
}

// ---------------------------------------------------------------- handoff validator (plan 3.6)
// SEC-L7: "n/a" is accepted only PER ITEM and with a reason ("n/a: <why>"); a bare n/a (or one buried in a long section) no longer waives anything
const naReason = (text) => /(?:^|\n)\s*[-*]?\s*n\/a\s*[:\u2013\u2014-]\s*\S[^\n]{4,}/i.test(String(text ?? ''));
export function handoffCheck(productId, screen) {
  const product = S.requireProduct(productId);
  if (!SCREEN_RE.test(String(screen ?? '')) || /\.\./.test(screen)) throw err('DESIGN_INVALID', 'a screen id is required', { field: 'screen' });
  const rel = `design/handoff/${screen}.md`; const md = readText(product, rel);
  if (md == null) throw err('DESIGN_NO_FILE', 'the handoff file does not exist', { path: rel });
  const { sections } = I.handoffSections(md); const problems = []; const warnings = [];
  for (const s of I.HANDOFF_SECTIONS) { if (!Object.hasOwn(sections, s)) problems.push({ code: 'section-missing', detail: s }); else if (I.isStubText(sections[s])) problems.push({ code: 'section-empty', detail: s }); }
  if (/\{\{[A-Z_]+\}\}/.test(md)) problems.push({ code: 'placeholder-left', detail: '{{...}}' });
  const body = (k) => sections[k] || '';
  // previews: every p-NNN in the approved table must exist, be approved, and its sha256 must match the manifest
  const tableRows = body('Approved previews').split('\n').filter((l) => /\bp-\d{3,5}\b/.test(l) && l.trim().startsWith('|'));
  if (!tableRows.length && Object.hasOwn(sections, 'Approved previews') && !naReason(body('Approved previews'))) problems.push({ code: 'no-approved-preview', detail: 'Approved previews' });
  const previewRefs = [];
  for (const row of tableRows) {
    const id = /\bp-\d{3,5}\b/.exec(row)[0]; const sha = (/\b[a-f0-9]{64}\b/i.exec(row) || [])[0]; let m = null;
    try { m = P.getPreview(productId, id).manifest; } catch { problems.push({ code: 'preview-missing', detail: id }); continue; }
    if (m.status !== 'approved') problems.push({ code: 'preview-not-approved', detail: id });
    if (!sha) problems.push({ code: 'preview-sha-missing', detail: id }); else if (sha.toLowerCase() !== m.sha256) problems.push({ code: 'preview-sha-mismatch', detail: id });
    previewRefs.push({ id, sha256: m.sha256 });
  }
  for (const id of new Set((md.match(/\bp-\d{3,5}\b/g) || []))) { if (previewRefs.some((p) => p.id === id)) continue; try { P.getPreview(productId, id); } catch { problems.push({ code: 'preview-missing', detail: id }); } }
  // tokens: every --name or `name` listed in the Tokens section must exist in the tokens file(s)
  const tf = tokenFilesOf(product); const names = new Set(); let tokenCount = 0;
  const listed = [...new Set([...body('Tokens').matchAll(/--([A-Za-z0-9_-]+)/g)].map((m) => m[1]))];
  if (listed.length) {
    if (!tf.length) problems.push({ code: 'tokens-file-missing', detail: 'design/tokens' });
    else { for (const f of tf) for (const n of T.tokenNames(T.extractTokens(readText(product, f) || '', f))) names.add(n); for (const n of listed) if (!names.has(n)) problems.push({ code: 'token-unknown', detail: '--' + n }); tokenCount = listed.length; }
  } else if (Object.hasOwn(sections, 'Tokens') && !naReason(body('Tokens'))) warnings.push({ code: 'no-token-names', detail: 'list token names as --name' });
  if (/#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(body('Tokens') + '\n' + body('Layout and components'))) warnings.push({ code: 'raw-colour-in-spec', detail: 'use token names' });
  const itemNa = (text, item) => String(text).split('\n').some((l) => new RegExp(item, 'i').test(l) && /n\/a\s*[:\u2013\u2014-]\s*\S.{4,}/i.test(l));
  for (const w of ['390', '820', '1280']) if (Object.hasOwn(sections, 'Responsive') && !body('Responsive').includes(w) && !naReason(body('Responsive'))) problems.push({ code: 'responsive-missing', detail: w + ' px' });
  else if (Object.hasOwn(sections, 'Responsive') && body('Responsive').includes(w) && !body('Responsive').split('\n').some((l) => l.includes(w) && !/n\/a/i.test(l)) && !itemNa(body('Responsive'), w)) problems.push({ code: 'responsive-missing', detail: w + ' px (n/a needs a reason)' });
  if (Object.hasOwn(sections, 'States')) for (const s of ['loading', 'empty', 'error']) { const mentioned = new RegExp('\\b' + s + '\\b', 'i').test(body('States')); if ((!mentioned && !naReason(body('States'))) || (mentioned && body('States').split('\n').some((l) => new RegExp('\\b' + s + '\\b', 'i').test(l) && /n\/a/i.test(l)) && !itemNa(body('States'), s) && !body('States').split('\n').some((l) => new RegExp('\\b' + s + '\\b', 'i').test(l) && !/n\/a/i.test(l)))) problems.push({ code: 'state-missing', detail: s }); }
  const deviations = (md.match(/^\s*[-*]?\s*Deviation:/gim) || []).length;
  const out = { screen: String(screen), file: rel, ok: problems.length === 0, problems, warnings, deviations, previews: previewRefs, tokens: tokenCount };
  if (!out.ok) return out;
  const rec = S.appendRecord(productId, { type: 'design.handoff', writer: 'cli', screen: String(screen), file: rel, sha256: sha256(md), previews: previewRefs, tokens: tokenCount, deviations, verdict: 'PASS' });
  emit('design.handoff.completed', { product: productId, previews: previewRefs.length, deviations });
  return { ...out, ...rec };
}
