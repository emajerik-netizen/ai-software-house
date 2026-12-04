// AI Software House - writes (manual data, approvals, mode, agent management). Every change is validated,
// backed up before the file is modified and recorded in the audit log ~/.claude/ai-house/audit.jsonl.
// Called by the CLI (bin/house.mjs) and the dashboard (POST /api/agents/*). No network, no shell.
import { readFileSync, writeFileSync, renameSync, mkdirSync, appendFileSync, existsSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { t } from './i18n.mjs';
import { TIERS, cleanTierModels, effectiveTierModels, isLegacyConfig, isModelId, isFableFamily, frontmatterModel } from './models.mjs';
import { PRODUCT_ID_RE, GATE_ID_RE, newRecId, newNonce, nonceHash } from './factory-store.mjs';

const HOME = homedir();
export const ROOT = process.env.AI_HOUSE_ROOT || join(HOME, '.claude', 'ai-house');
const AGENTS_DIR = process.env.AI_HOUSE_AGENTS || join(HOME, '.claude', 'agents');
const DISABLED_DIR = process.env.AI_HOUSE_AGENTS ? process.env.AI_HOUSE_AGENTS.replace(/\/+$/, '') + '-disabled' : join(HOME, '.claude', 'agents-disabled');
const MANUAL = join(ROOT, 'manual.json');
const CONFIG = join(ROOT, 'config.json');
const AUDIT = join(ROOT, 'audit.jsonl');
const BACKUPS = join(ROOT, 'backups');

export const MODES = ['ECO', 'BALANCED', 'MAX'];
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable', 'inherit'];
const isAgentModel = (m) => MODELS.includes(m) || isModelId(m); // a full model id (e.g. a gateway model) is allowed in the frontmatter
export const LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4'];
// v3 (Extension 4): plan, design, acceptance, signing, release, advisor. `fable` stays as a back-compat alias of `advisor`: old records keep
// kind "fable" and new requests may still use it; canonicalApprovalKind() maps both to "advisor" for logic.
export const APPROVAL_KINDS = ['advisor', 'fable', 'max-mode', 'permissions', 'mcp', 'architecture', 'destructive', 'migration', 'production', 'extra-usage', 'plan', 'design', 'acceptance', 'signing', 'release', 'install', 'other'];
export const canonicalApprovalKind = (k) => (k === 'fable' ? 'advisor' : k);
// Kinds that are bound to a product (subject.productId required).
export const PRODUCT_APPROVAL_KINDS = ['plan', 'design', 'acceptance', 'signing', 'release'];
// Which channel may record a decision: gui = Control Center (POST /api/agents/approval/decide), chat = `house.mjs approval record --via chat`
// (the main session writes down what the owner said; MANUAL-UNVERIFIED). Owner decision 2026-12-02: EVERY kind accepts both (the Control Center stays preferred; a chat decision needs the owner's literal words). One table, one place to tighten.
export const APPROVAL_CHANNELS = { plan: ['gui', 'chat'], design: ['gui', 'chat'], acceptance: ['gui', 'chat'], release: ['gui', 'chat'], signing: ['gui', 'chat'], production: ['gui', 'chat'], permissions: ['gui', 'chat'], install: ['gui', 'chat'] };
export const OTHER_FORBIDDEN_KINDS = [...PRODUCT_APPROVAL_KINDS, 'production', 'permissions', 'install'];
export const approvalChannels = (kind) => APPROVAL_CHANNELS[canonicalApprovalKind(kind)] || ['gui', 'chat'];
export const DECISION_CHANNELS = ['gui', 'chat'];
const NAME_RE = /^(?!.*-config$)[a-z0-9][a-z0-9-]{1,60}$/; // "-config" is reserved
const sha = (t) => createHash('sha256').update(t).digest('hex').slice(0, 16);
const WEIGHT_KEYS = ['success', 'quality', 'efficiency', 'speed', 'escalation'];

const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const writeAtomic = (f, data) => { mkdirSync(join(f, '..'), { recursive: true }); const t = f + '.' + process.pid + '.tmp'; writeFileSync(t, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'); renameSync(t, f); };
const id = (p) => p + '-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + randomBytes(3).toString('hex');
const str = (v, max = 200) => { if (v == null) return undefined; const s = String(v).replace(/[\u0000-\u001f]/g, ' ').trim(); if (!s) return undefined; return s.slice(0, max); };
// validation messages are shown to the owner (GUI toasts, CLI): translated through messages/sk.json ("fail:<English text>") when language = sk
const tr = (m) => { const k = 'fail:' + m; const s = t(k); return s === k ? m : s; };
const fail = (m) => { const e = new Error(tr(m)); e.code = 'INVALID'; throw e; };

// Audit is mandatory: it is called before the change is written; if it cannot be written, the change is not made.
export function audit(action, detail, by = 'owner') {
  mkdirSync(ROOT, { recursive: true });
  appendFileSync(AUDIT, JSON.stringify({ ts: new Date().toISOString(), by, via: process.env.AI_HOUSE_VIA || 'cli', action, ...detail }) + '\n');
}
// Backup = a folder with the file + manifest.json { type, name, file, sha256 }; the restore target is taken only from the manifest.
function backup(file, type, name) {
  if (!existsSync(file)) return null;
  const dir = join(BACKUPS, new Date().toISOString().replace(/[:.]/g, '-') + '-' + type + (name ? '-' + name : '') + '-' + randomBytes(2).toString('hex'));
  mkdirSync(dir, { recursive: true }); const dst = join(dir, basename(file)); copyFileSync(file, dst);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ type, name: name || null, file: basename(file), sha256: sha(readFileSync(dst)) }));
  return dst;
}

export const manual = () => ({ baselines: {}, outcomes: {}, ratings: {}, approvals: [], items: [], benchmarks: [], acks: {}, ...readJson(MANUAL, {}) });
const saveManual = (m) => writeAtomic(MANUAL, m);

// ---- Work items (a task from the owner's point of view; the CEO opens them for L2+) ----
export function itemStart({ title, level, project, session_id, estimateMin, estimateSource = 'ai', by = 'ceo' }) {
  title = str(title, 160) || fail('task title is missing');
  if (level && !LEVELS.includes(level)) fail('level must be L0-L4');
  const est = estimateMin == null || estimateMin === '' ? null : Number(estimateMin);
  if (est != null && !(est > 0 && est < 100000)) fail('the estimate must be a positive number of minutes');
  const m = manual();
  const it = { id: id('W'), title, level: level || null, project: str(project, 120) || null, session_id: str(session_id, 80) || null, started: new Date().toISOString(), finished: null, result: null, attempts: 1, escalation: null,
    baseline: est == null ? null : { minutes: est, source: estimateSource === 'owner' ? 'MANUAL' : 'ESTIMATED', note: estimateSource === 'owner' ? 'owner estimate' : 'AI estimate of the effort without AI' } };
  audit('item.start', { item: it.id, level: it.level }, by); m.items.push(it); saveManual(m); return it;
}
export function itemUpdate(itemId, patch, by = 'owner') {
  const m = manual(); const it = m.items.find((x) => x.id === itemId) || fail('item does not exist');
  if (patch.result != null) { if (!['success', 'partial', 'fail', 'cancelled'].includes(patch.result)) fail('result: success|partial|fail|cancelled'); it.result = patch.result; it.finished = it.finished || new Date().toISOString(); }
  if (patch.attempts != null) { const a = Number(patch.attempts); if (!(a >= 1 && a <= 50)) fail('attempts 1-50'); it.attempts = a; }
  if (patch.level != null) { if (!LEVELS.includes(patch.level)) fail('level L0-L4'); it.level = patch.level; }
  if (patch.escalation != null) it.escalation = str(patch.escalation, 200);
  if (patch.baselineMin != null) { const b = Number(patch.baselineMin); if (!(b > 0 && b < 100000)) fail('the baseline must be a positive number of minutes'); it.baseline = { minutes: b, source: 'MANUAL', note: str(patch.baselineNote, 200) || 'edited by the owner' }; }
  if (patch.humanMin != null) { const h = Number(patch.humanMin); if (!(h >= 0 && h < 100000)) fail('human time must be >= 0'); it.humanMin = { minutes: h, source: 'MANUAL' }; }
  if (patch.quality != null) { const q = Number(patch.quality); if (!(q >= 1 && q <= 5)) fail('quality 1-5'); it.quality = { score: q, source: 'MANUAL' }; }
  if (patch.uat != null) it.uat = { passed: !!patch.uat, source: 'MANUAL', at: new Date().toISOString() };
  audit('item.update', { item: itemId, patch }, by); saveManual(m); return it;
}

// ---- Advisor outcomes / agent ratings ----
export function setOutcome(taskId, result, note, by = 'owner') {
  if (!['success', 'partial', 'fail'].includes(result)) fail('result: success|partial|fail');
  const m = manual(); m.outcomes[str(taskId, 80) || fail('task is missing')] = { result, note: str(note, 300), at: new Date().toISOString(), quality: 'MANUAL' };
  saveManual(m); audit('outcome.set', { task: taskId, result }, by);
}
export function setRating(agentRunId, score, note, by = 'owner') {
  const s = Number(score); if (!(s >= 1 && s <= 5)) fail('rating 1-5');
  const m = manual(); m.ratings[str(agentRunId, 80) || fail('run is missing')] = { score: s, note: str(note, 300), at: new Date().toISOString(), quality: 'MANUAL' };
  saveManual(m); audit('rating.set', { run: agentRunId, score: s }, by);
}

// ---- Acknowledge failed tasks ("Waiting for you" no longer lists them) ----
export function ackTasks(ids, by = 'owner') {
  const raw = (Array.isArray(ids) ? ids : [ids]).slice(0, 50); // limit first, then validate
  if (raw.some((x) => typeof x !== 'string' || !/^[\w:-]{1,120}$/.test(x) || x === '__proto__')) fail('invalid task id');
  const list = [...new Set(raw)];
  if (!list.length) fail('no task selected');
  const m = manual(); m.acks = m.acks && typeof m.acks === 'object' && !Array.isArray(m.acks) ? m.acks : {};
  const at = new Date().toISOString();
  for (const t of list) m.acks[t] = { at, by: str(by, 20) };
  const keys = Object.keys(m.acks); if (keys.length > 1000) for (const k of keys.sort((a, b) => (m.acks[a].at < m.acks[b].at ? -1 : 1)).slice(0, keys.length - 1000)) delete m.acks[k];
  audit('task.ack', { tasks: list }, by); saveManual(m);
  return { acknowledged: list.length };
}

// ---- Approval Center (record of consent; native Claude Code confirmations still apply) ----
const SUBJECT_RE = { productId: PRODUCT_ID_RE, rev: /^[a-f0-9]{16,64}$/, previewId: /^[A-Za-z0-9][\w.-]{0,59}$/, gate: GATE_ID_RE, commandsHash: /^[a-f0-9]{64}$/, planHash: /^[a-f0-9]{64}$/, stage: /^(?:direction|final|baseline)$/, package: /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/ };
// Extension 5: a design approval may carry stage direction|final|baseline; final and baseline bind rev and are decided in the Control Center only.
export const DESIGN_GUI_STAGES = ['final', 'baseline'];
// subject = what an approval is bound to: { productId, rev?, previewId?, gate?, commandsHash?, planHash?, stage? }; unknown keys are refused.
export function normalizeSubject(s) {
  if (s == null) return undefined;
  if (typeof s !== 'object' || Array.isArray(s)) fail('invalid approval subject');
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (v == null || v === '') continue;
    if (!Object.hasOwn(SUBJECT_RE, k) || typeof v !== 'string' || !SUBJECT_RE[k].test(v)) fail('invalid approval subject');
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
export function approvalRequest({ kind, title, reason, benefit, risks, scope, alternatives, requestedBy = 'ceo', project, session_id, subject }) {
  if (!APPROVAL_KINDS.includes(kind)) fail('unknown approval kind');
  const subj = normalizeSubject(subject);
  if (PRODUCT_APPROVAL_KINDS.includes(kind) && !subj?.productId) fail('this kind of approval needs a product (subject.productId)');
  if (kind === 'install' && !subj?.package) fail('an install approval needs the package name (subject.package)');
  if (subj?.package && kind !== 'install') fail('a package belongs to an install approval only');
  if (subj?.stage && kind !== 'design') fail('a stage belongs to a design approval only');
  if (kind === 'design' && DESIGN_GUI_STAGES.includes(subj?.stage) && !subj.rev) fail('a ' + subj.stage + ' design approval must be bound to a version (subject.rev)');
  const a = { id: id('A'), kind, title: str(title, 160) || fail('title is missing'), reason: str(reason, 600) || fail('reason is missing'), benefit: str(benefit, 400), risks: str(risks, 400), scope: str(scope, 300), alternatives: str(alternatives, 400),
    requestedBy: str(requestedBy, 60), project: str(project, 120), session_id: str(session_id, 80), created: new Date().toISOString(), status: 'PENDING', decidedAt: null, decisionNote: null, ...(subj ? { subject: subj } : {}) };
  const m = manual(); m.approvals.push(a); saveManual(m); audit('approval.request', { approval: a.id, kind }, requestedBy); return a;
}
// opts.via is MANDATORY: 'gui' (the Control Center) | 'chat' (needs opts.quote = the owner's words).
// opts.recId / opts.nonceHash (from the CLI's RECORD line) are stored so a later attestation can match them.
export function approvalDecide(approvalId, decision, note, by = 'owner', opts = {}) {
  if (!['APPROVED', 'REJECTED', 'OTHER'].includes(decision)) fail('decision APPROVED|REJECTED|OTHER');
  const via = opts.via; if (via == null) fail('the decision channel (opts.via: gui or chat) is required'); if (!DECISION_CHANNELS.includes(via)) fail('decision channel must be gui or chat');
  const quote = via === 'chat' ? (str(opts.quote, 300) || fail("a decision from the chat needs the owner's words (--quote)")) : undefined;
  const m = manual(); const a = m.approvals.find((x) => x.id === approvalId) || fail('request does not exist');
  if (a.status !== 'PENDING') fail('request was already decided');
  // "Other" = the owner answers with his own words (neither yes nor no): only for kinds that grant nothing, and the words are mandatory
  if (decision === 'OTHER') { if (OTHER_FORBIDDEN_KINDS.includes(canonicalApprovalKind(a.kind))) fail('the decision OTHER is not allowed for this kind of approval'); if (!str(note, 300)) fail('the decision OTHER needs a note'); }
  if (!approvalChannels(a.kind).includes(via)) fail('this kind of approval cannot be decided through this channel');
  Object.assign(a, { status: decision, decidedAt: new Date().toISOString(), decisionNote: str(note, 300), decidedBy: by, decidedVia: via, ...(quote ? { decisionQuote: quote } : {}), ...(opts.recId ? { recId: str(opts.recId, 80), nonceHash: str(opts.nonceHash, 64) } : {}) });
  audit('approval.decide', { approval: approvalId, decision, kind: a.kind, channel: via }, by); saveManual(m); return a;
}
// Decide several DESIGN approvals at once (the "approve the whole design set" button). All-or-nothing: every item is validated BEFORE anything changes,
// then ONE manual.json write (atomic rename) and one audit line per approval, all sharing opts.batchId. Baseline/staged approvals are refused here (they keep their one-by-one sha check).
export function approvalDecideMany(items, by = 'owner', opts = {}) {
  const via = opts.via; if (via == null) fail('the decision channel (opts.via: gui or chat) is required'); if (!DECISION_CHANNELS.includes(via)) fail('decision channel must be gui or chat');
  if (!Array.isArray(items) || !items.length || items.length > 200) fail('invalid approval batch');
  const m = manual(); const seen = new Set(); const plan = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') fail('invalid approval batch');
    if (!['APPROVED', 'REJECTED'].includes(it.decision)) fail('decision APPROVED|REJECTED');
    const a = m.approvals.find((x) => x.id === it.id) || fail('request does not exist');
    if (seen.has(a.id)) fail('invalid approval batch'); seen.add(a.id);
    if (a.status !== 'PENDING') fail('request was already decided');
    if (canonicalApprovalKind(a.kind) !== 'design') fail('a batch decision is only for design approvals');
    if (a.subject && a.subject.stage) fail('a batch decision cannot decide a staged design approval');
    if (!approvalChannels(a.kind).includes(via)) fail('this kind of approval cannot be decided through this channel');
    const quote = via === 'chat' ? (str(it.quote != null ? it.quote : it.note, 300) || fail("a decision from the chat needs the owner's words (--quote)")) : undefined;
    plan.push({ a, decision: it.decision, note: str(it.note, 300), quote });
  }
  const batchId = str(opts.batchId, 60) || id('B'); const at = new Date().toISOString();
  for (const p of plan) audit('approval.decide', { approval: p.a.id, decision: p.decision, kind: p.a.kind, channel: via, batchId }, by); // audit first: if it cannot be written nothing is changed
  for (const p of plan) Object.assign(p.a, { status: p.decision, decidedAt: at, decisionNote: p.note, decidedBy: by, decidedVia: via, ...(p.quote ? { decisionQuote: p.quote } : {}) });
  saveManual(m);
  return plan.map((p) => p.a);
}
// single-use marker: a plan approval that already locked commands cannot lock again (store.lockCommands also refuses it)
export function approvalMarkConsumed(approvalId, productId) {
  const m = manual(); const a = m.approvals.find((x) => x.id === approvalId) || fail('request does not exist');
  if (a.consumedBy) { if (a.consumedBy.productId === productId) return a; fail('this approval was already used'); }
  a.consumedBy = { productId: String(productId), at: new Date().toISOString() };
  audit('approval.consume', { approval: approvalId, kind: a.kind }, 'cli'); saveManual(m); return a;
}
export const getApproval = (approvalId) => manual().approvals.find((x) => x.id === approvalId) || null;
// the chat entry point (`house.mjs approval record <id> APPROVED|REJECTED --via chat --quote "..."`): returns { approval, recId, nonce }
export function approvalRecordChat(approvalId, decision, quote, by = 'main-session') {
  const recId = newRecId(), nonce = newNonce();
  const approval = approvalDecide(approvalId, decision, quote, by, { via: 'chat', quote, recId, nonceHash: nonceHash(nonce) });
  return { approval, recId, nonce };
}

// ---- Configuration ----
export function setConfig(patch, by = 'owner') {
  const c = readJson(CONFIG, {}); const before = { ...c };
  if (patch.mode != null) { const v = String(patch.mode).toUpperCase(); if (!MODES.includes(v)) fail('mode ECO|BALANCED|MAX'); c.mode = v; }
  for (const k of ['orchestration', 'graphify']) if (patch[k] != null) c[k] = !!patch[k];
  if (patch.activityLog != null || patch.telemetry != null) { c.activityLog = !!(patch.activityLog ?? patch.telemetry); delete c.telemetry; }
  if (patch.language != null) { if (!['en', 'sk'].includes(patch.language)) fail('language en|sk'); c.language = patch.language; }
  if (patch.advisorModel != null) { if (!isAgentModel(patch.advisorModel)) fail('advisor model: a tier name, inherit or a model id (letters, digits, . _ : / @ -)'); if (isFableFamily(patch.advisorModel) && patch.advisorModel !== c.advisorModel) fail('switching the advisor to Fable is an opt-in: edit config.json by hand after an approval'); c.advisorModel = patch.advisorModel; }
  if (patch.maxParallelAgents != null) { const n = Number(patch.maxParallelAgents); if (!(n >= 1 && n <= 6)) fail('parallel agents 1-6'); c.maxParallelAgents = n; }
  if (patch.retentionDays != null) { const n = Number(patch.retentionDays); if (!(n >= 7 && n <= 730)) fail('retention 7-730 days'); c.retentionDays = n; }
  if (patch.scoreWeights != null) { const w = patch.scoreWeights; if (!w || typeof w !== 'object' || Array.isArray(w)) fail('weights must be an object'); const clean = {}; for (const k of Object.keys(w)) { if (!WEIGHT_KEYS.includes(k)) fail('unknown component ' + k); const n = Number(w[k]); if (!(n >= 0 && n <= 10)) fail('weight 0-10'); clean[k] = n; } c.scoreWeights = { ...(c.scoreWeights || {}), ...clean }; }
  if (patch.fableAutoApprove != null || patch.advisorAutoApprove != null) fail('automatic advisor approval cannot be enabled from the GUI - only by hand in config.json');
  audit('config.set', { before, after: c }, by); backup(CONFIG, 'config'); writeAtomic(CONFIG, c); return c;
}

// ---- Agent management ----
const agentFile = (name, dir = AGENTS_DIR) => join(dir, name + '.md');
export function agentPrompt(name) {
  if (!NAME_RE.test(name)) fail('invalid agent name');
  for (const [dir, active] of [[AGENTS_DIR, true], [DISABLED_DIR, false]]) { const f = agentFile(name, dir); if (existsSync(f)) return { name, active, file: f, text: readFileSync(f, 'utf8') }; }
  fail('agent does not exist');
}
export function setAgentModel(name, model, by = 'owner') {
  if (!NAME_RE.test(name)) fail('invalid agent name'); if (!isAgentModel(model)) fail('model haiku|sonnet|opus|fable|inherit or a model id (letters, digits, . _ : / @ -)');
  const f = agentFile(name); if (!existsSync(f)) fail('agent does not exist or is disabled');
  const s = readFileSync(f, 'utf8'); const m = /^---\n([\s\S]*?)\n---\n/.exec(s) || fail('the agent file has no frontmatter');
  let fm = m[1]; const prev = (/^model:\s*(.+)$/m.exec(fm) || [])[1]?.trim() || 'inherit';
  fm = /^model:/m.test(fm) ? (model === 'inherit' ? fm.replace(/^model:.*\n?/m, '') : fm.replace(/^model:.*$/m, 'model: ' + model)) : (model === 'inherit' ? fm : fm + '\nmodel: ' + model);
  const next = s.slice(0, m.index) + '---\n' + fm.replace(/\n+$/, '') + '\n---\n' + s.slice(m.index + m[0].length); // without String.replace ($ patterns)
  const keys = (t) => (/^---\n([\s\S]*?)\n---\n/.exec(t)[1].match(/^[A-Za-z][\w-]*:/gm) || []).filter((k) => k !== 'model:').sort().join(',');
  const body = (t) => t.slice(/^---\n[\s\S]*?\n---\n/.exec(t)[0].length);
  if (keys(next) !== keys(s) || (next.match(/^model:/gm) || []).length > 1 || body(next) !== body(s)) fail('change check failed - the agent file was not changed');
  audit('agent.model', { agent: name, from: prev, to: model, sha_before: sha(s), sha_after: sha(next) }, by);
  const bk = backup(f, 'agent', name); writeAtomic(f, next);
  return { name, from: prev, to: model, backup: bk, restartNeeded: 'a new Claude Code session' };
}
// v0.4: tiers. Re-renders the installed agents' `model:` from config.tierModels[tier] (falling back to the shipped model recorded in
// models-base.json). Agents the owner changed by hand are left alone. Backup + audit per agent. A legacy modelMap is migrated (and removed) on the first write.
const orgTier = (name) => { const n = (readJson(join(ROOT, 'org.custom.json'), {}).nodes || []).find((x) => x.id === name); return TIERS.includes(n?.tier) ? n.tier : null; };
// [{ base, name, tier, baseModel }] for the agents the installer shipped (installed name = prefixed name for prefixed installs)
function shippedAgents() {
  const base = readJson(join(ROOT, 'models-base.json'), {}); const tiers = readJson(join(ROOT, 'agent-tiers.json'), {}); const man = readJson(join(ROOT, 'install-manifest.json'), null);
  return Object.entries(base).map(([b, baseModel]) => {
    const name = man?.renamed && Object.hasOwn(man.renamed, b) ? man.renamed[b] : b;
    // installs from before v0.4 have no agent-tiers.json: derive the tier from the shipped model
    const legacy = b === 'cto-advisor' ? 'top' : ({ opus: 'senior', sonnet: 'standard', haiku: 'light' })[baseModel] || null;
    return { base: b, name, baseModel, tier: orgTier(name) || (TIERS.includes(tiers[b]) ? tiers[b] : legacy) };
  }).filter((x) => NAME_RE.test(x.name));
}
export const readConfigAdvisor = () => { const a = readJson(CONFIG, {}).advisorModel; return typeof a === 'string' ? a : 'opus'; };
export function tierOverview() {
  const cfg = readJson(CONFIG, {}); const tm = effectiveTierModels(cfg); const av = cfg.availableModels || {};
  const agents = Object.fromEntries(TIERS.map((t) => [t, []]));
  for (const a of shippedAgents()) if (a.tier) agents[a.tier].push(a.name);
  const custom = (readJson(join(ROOT, 'org.custom.json'), {}).nodes || []).filter((n) => n.kind === 'agent' && TIERS.includes(n.tier) && !Object.values(agents).some((l) => l.includes(n.id))).map((n) => ({ name: n.id, tier: n.tier }));
  return { alternatives: cfg.tierAlternatives || {}, source: cfg.modelSource || 'anthropic', gateway: cfg.gateway || null, tierModels: tm, availability: av, agents, custom, legacy: isLegacyConfig(cfg), checked: !!cfg.availableModels, discovered: Array.isArray(cfg.discoveredModels) ? cfg.discoveredModels : [] };
}
export function setTierModels(mapIn, by = 'owner', { availability, modelSource, gateway, discovered, alternatives } = {}) {
  let tm; try { tm = cleanTierModels(mapIn); } catch (e) { fail(e.message); }
  const cfg = readJson(CONFIG, {}); const prev = effectiveTierModels(cfg); const migrated = isLegacyConfig(cfg);
  const manifestFile = join(ROOT, 'install-manifest.json'); const man = readJson(manifestFile, null);
  const full = (t) => createHash('sha256').update(t).digest('hex');
  const changed = [], skipped = [];
  // Only files the install manifest lists as ours are touched. The installed file name comes from manifest.renamed (a prefixed
  // install, e.g. code-reviewer -> aih-code-reviewer); a user's own same-name agent is never in the manifest and is never changed.
  for (const { name, baseModel, tier } of shippedAgents()) {
    if (!man?.files?.some((x) => x.path === 'agents/' + name + '.md')) { if (existsSync(agentFile(name))) skipped.push({ name, model: frontmatterModel(readFileSync(agentFile(name), 'utf8')) || 'inherit', reason: 'not installed by AI House' }); continue; }
    const f = agentFile(name); if (!existsSync(f)) continue;
    const before = readFileSync(f, 'utf8'); const cur = frontmatterModel(before) || 'inherit';
    const want = (tier && tm[tier]) || baseModel, wasWant = (tier && prev[tier]) || baseModel;
    if (cur === want) continue;
    if (cur !== wasWant) { skipped.push({ name, model: cur, reason: 'changed by hand' }); continue; }
    if (!isAgentModel(want)) continue;
    setAgentModel(name, want, by);
    const after = readFileSync(f, 'utf8'); changed.push({ name, from: cur, to: want });
    const entry = man?.files?.find((x) => x.path === 'agents/' + name + '.md'); if (entry && entry.sha256 === full(before)) entry.sha256 = full(after);
  }
  if (man && changed.length) writeAtomic(manifestFile, man);
  const next = { ...cfg }; delete next.modelMap; // a legacy modelMap is migrated into tierModels
  if (Object.keys(tm).length) { next.tierModels = tm; if (modelSource) next.modelSource = modelSource; } else { delete next.tierModels; delete next.modelSource; delete next.gateway; delete next.discoveredModels; delete next.tierAlternatives; }
  if (alternatives && typeof alternatives === 'object') next.tierAlternatives = Object.fromEntries(TIERS.map((t) => [t, (Array.isArray(alternatives[t]) ? alternatives[t] : []).filter(isModelId).slice(0, 3)]).filter(([, l]) => l.length));
  if (Object.keys(tm).length && modelSource === 'anthropic') { delete next.gateway; delete next.discoveredModels; }
  if (availability) next.availableModels = availability;
  if (gateway && typeof gateway === 'string' && !/[@?#]/.test(gateway)) next.gateway = gateway; // origin only, never credentials
  if (Array.isArray(discovered) && discovered.length) next.discoveredModels = discovered.filter(isModelId).slice(0, 200);
  audit('config.tierModels', { before: prev, after: tm, source: next.modelSource || null, migratedFromModelMap: migrated || undefined }, by);
  const cfgBefore = existsSync(CONFIG) ? readFileSync(CONFIG, 'utf8') : null;
  backup(CONFIG, 'config'); writeAtomic(CONFIG, next);
  // the tool's own write is not a "user modification": keep the manifest hash in step (only if the file was untouched before), so uninstall stays clean
  if (man && cfgBefore !== null) { const e = man.files?.find((x) => x.path === 'ai-house/config.json'); if (e && e.sha256 === full(cfgBefore)) { e.sha256 = full(readFileSync(CONFIG, 'utf8')); writeAtomic(manifestFile, man); } }
  return { tierModels: tm, changed, skipped, availability: next.availableModels, restartNeeded: 'a new Claude Code session' };
}
export function setAgentActive(name, active, by = 'owner') {
  if (!NAME_RE.test(name)) fail('invalid agent name');
    const from = active ? agentFile(name, DISABLED_DIR) : agentFile(name); const to = active ? agentFile(name) : agentFile(name, DISABLED_DIR);
  if (!existsSync(from)) fail(active ? 'agent is not disabled' : 'agent is not active');
  if (existsSync(to)) fail('the target file already exists');
  audit(active ? 'agent.enable' : 'agent.disable', { agent: name }, by);
  mkdirSync(join(to, '..'), { recursive: true }); backup(from, 'agent', name); renameSync(from, to);
  return { name, active, restartNeeded: 'a new Claude Code session' };
}
export function listBackups() {
  try { return readdirSync(BACKUPS).sort().reverse().slice(0, 100).map((d) => ({ id: d, files: readdirSync(join(BACKUPS, d)) })); } catch { return []; }
}
export function restoreBackup(backupId, by = 'owner') {
  if (!/^[\w.-]+$/.test(backupId)) fail('invalid backup');
  const dir = join(BACKUPS, backupId); if (!existsSync(dir)) fail('backup does not exist');
  const man = readJson(join(dir, 'manifest.json'), null) || fail('the backup has no manifest (older backup) - restore it by hand');
  let target;
  if (man.type === 'config' && man.file === 'config.json') target = CONFIG;
  else if (man.type === 'agent' && NAME_RE.test(man.name || '') && man.file === man.name + '.md') {
    if (existsSync(agentFile(man.name, DISABLED_DIR))) fail('agent is disabled - enable it first, then restore');
    target = agentFile(man.name);
  } else fail('unknown backup type');
  const content = readFileSync(join(dir, man.file), 'utf8');
  if (sha(content) !== man.sha256) fail('the backup was modified (checksum mismatch)');
  if (target === CONFIG) { let j; try { j = JSON.parse(content); } catch { fail('the config backup is not valid JSON'); } if (!j || typeof j !== 'object' || Array.isArray(j)) fail('the config backup is not an object'); }
  else if (!/^---\n(?:[\s\S]*?\n)?name:\s*\S/.test(content)) fail('the agent backup has no frontmatter');
  audit('backup.restore', { backup: backupId, target: basename(target), sha_restored: man.sha256 }, by);
  backup(target, man.type, man.name || undefined); writeAtomic(target, content);
  return { restored: basename(target), restartNeeded: target === CONFIG ? 'a new session (mode)' : 'a new Claude Code session' };
}
export function auditLog(limit = 200) {
  // `label` = readable action name in the current language; `action` stays the machine code
  const label = (a) => { const k = 'audit.' + a; const s = t(k); return s === k ? a : s; };
  try { return readFileSync(AUDIT, 'utf8').trim().split('\n').slice(-limit).reverse().map((l) => { const e = JSON.parse(l); return { ...e, label: label(e.action) }; }); } catch { return []; }
}
export function exportConfig() {
  const agents = {}; let files = []; try { files = readdirSync(AGENTS_DIR).filter((x) => x.endsWith('.md')); } catch { /* no agents folder */ } for (const f of files) agents[f] = readFileSync(join(AGENTS_DIR, f), 'utf8');
  return { exported: new Date().toISOString(), config: readJson(CONFIG, {}), org: readJson(join(ROOT, 'org.json'), {}), pricing: readJson(join(ROOT, 'pricing.json'), {}), agents };
}
// Register a user agent in the org chart: writes org.custom.json (never org.json, which upgrades may replace).
export function registerAgent(name, { dept, level = 3, reportsTo = 'solution-architect', roles = [], tier } = {}, by = 'owner') {
  if (!NAME_RE.test(name)) fail('invalid agent name');
  if (tier != null && !TIERS.includes(tier)) fail('--tier ' + TIERS.join('|'));
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(dept || '')) fail('--dept must be a department id such as engineering');
  const lv = Number(level); if (!(lv >= 1 && lv <= 5)) fail('--level 1-5');
  if (!existsSync(agentFile(name)) && !existsSync(agentFile(name, DISABLED_DIR))) fail('agent file ~/.claude/agents/' + name + '.md does not exist');
  const f = join(ROOT, 'org.custom.json'); const c = readJson(f, { version: 1, departments: [], nodes: [] });
  if (!Array.isArray(c.nodes)) c.nodes = [];
  c.nodes = c.nodes.filter((n) => n.id !== name);
  c.nodes.push({ id: name, name, kind: 'agent', department: dept, level: lv, ...(tier ? { tier } : {}), reportsTo: str(reportsTo, 60) || 'solution-architect', roles: (Array.isArray(roles) ? roles : []).map((r) => str(r, 60)).filter(Boolean) });
  audit('agent.register', { agent: name, dept, level: lv, tier: tier || undefined }, by); writeAtomic(f, c);
  return { name, dept, level: lv, file: f };
}
export const disabledAgents = () => { try { return readdirSync(DISABLED_DIR).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)); } catch { return []; } };

// Baseline for an automatic task (auto:...) or an Agent task (tool_use_id)
export function setBaseline(taskId, minutes, note, by = 'owner', reviewMin) {
  const id = str(taskId, 120) || fail('task is missing'); const n = Number(minutes); if (!(n > 0 && n < 100000)) fail('the baseline must be a positive number of minutes');
  audit('baseline.set', { task: id, minutes: n }, by);
  const m = manual(); const r = reviewMin == null || reviewMin === '' ? null : Number(reviewMin); if (r != null && !(r >= 0 && r < 100000)) fail('review time must be >= 0');
  m.baselines[id] = { minutes: n, reviewMin: r, source: 'MANUAL', note: str(note, 200), at: new Date().toISOString(), quality: 'MANUAL' }; saveManual(m);
  return m.baselines[id];
}
