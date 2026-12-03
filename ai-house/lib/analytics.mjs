// AI Software House - analytics over the normalized activity log (~/.claude/ai-house/events/*.jsonl).
// Used by the CLI (bin/house.mjs) and the standalone Control Center dashboard. No network, no LLM.
// Every metric carries a quality label: MEASURED | DERIVED | ESTIMATED | MANUAL | UNAVAILABLE.
import { readFileSync, readdirSync, statSync, existsSync, unlinkSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { normalizeConfig, DEFAULT_CONFIG, expandRoots } from './config-core.mjs';
import { t } from './i18n.mjs';
import { classifyAgent, leadOf, isBuiltinType, isInternalType, AGENT_ID_RE } from './classify.mjs';

const HOME = homedir();
export const ROOT = process.env.AI_HOUSE_ROOT || join(HOME, '.claude', 'ai-house');
const EVENTS = join(ROOT, 'events');
const AGENTS_DIR = process.env.AI_HOUSE_AGENTS || join(HOME, '.claude', 'agents');

const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
export const config = () => normalizeConfig(readJson(join(ROOT, 'config.json'), {}));
export const manual = () => ({ baselines: {}, outcomes: {}, ratings: {}, approvals: [], items: [], tasks: [], benchmarks: [], acks: {}, ...readJson(join(ROOT, 'manual.json'), {}) });
let pricingMemo = { mtime: -1, data: null };
const pricing = () => { const f = join(ROOT, 'pricing.json'); let mt = 0; try { mt = statSync(f).mtimeMs; } catch { /* */ } if (pricingMemo.mtime !== mt) pricingMemo = { mtime: mt, data: readJson(f, { models: {} }) }; return pricingMemo.data; };

const RUN_STALE_MS = 60 * 60e3;      // agent without session activity > 60 min -> STALE
const SESSION_ACTIVE_MS = 15 * 60e3; // session active < 15 min -> RUNNING/WAITING
const TELEMETRY_STALE_MS = 24 * 3600e3;
// Live patch 007: per-agent liveness. A run without ANY event of its own (tool use, progress, usage, approval ...) for staleAgentMinutes
// (config.json, default 30) is STALE ("lost / no response") instead of RUNNING; its duration stops at its last event.
export const staleAgentMs = (cfg) => { const n = Number(cfg && cfg.staleAgentMinutes); return (n > 0 && Number.isFinite(n) ? n : 30) * 60e3; };

export const family = (model = '') => /fable/i.test(model) ? 'Fable' : /opus/i.test(model) ? 'Opus' : /sonnet/i.test(model) ? 'Sonnet' : /haiku/i.test(model) ? 'Haiku' : model ? 'Other' : 'N/A';
export const localDay = (d = new Date()) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const day = (ts) => localDay(ts);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const zeroU = () => ({ input: 0, output: 0, cache_read: 0, cache_creation: 0, thinking: 0, requests: 0, total: 0 });
const addU = (a, u) => { for (const k of Object.keys(zeroU())) a[k] += u[k] || 0; return a; };

export function apiEquivalentUsd(model, u) {
  const P = pricing(); const p = P.models?.[model];
  if (!p) return null;
  const cr = p.cache_read ?? p.input * (P.cache_read_default_multiplier ?? 0.1);
  const cw = p.input * (P.cache_write_multiplier ?? 1.25);
  return (u.input * p.input + u.output * p.output + u.cache_read * cr + u.cache_creation * cw) / 1e6;
}

// ---- load events (deduplicated by id) ----
export function loadEvents({ days = 30, since } = {}) {
  const from = since ? new Date(since) : new Date(Date.now() - days * 864e5);
  const fromMonth = from.toISOString().slice(0, 7);
  const seen = new Set(); const out = [];
  let files = [];
  try { files = readdirSync(EVENTS).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f) && f.slice(0, 7) >= fromMonth).sort(); } catch { return out; }
  const fromIso = from.toISOString();
  for (const f of files) {
    let text = ''; try { text = readFileSync(join(EVENTS, f), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (!e.ts || e.ts < fromIso) continue;
      if (e.id) { if (seen.has(e.id)) continue; seen.add(e.id); }
      out.push(e);
    }
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : 1));
}

// ---- agent configuration (frontmatter) + organization (org.json merged with org.custom.json) ----
// Sources: ~/.claude/agents (user), <project>/.claude/agents (project; projects known from the activity log), enabled plugins (plugin, id "<plugin>:<agent>"),
// agent types seen only in the activity log (telemetry) and Claude Code built-ins while they run (builtin).
// Placement: org.json / org.custom.json > org.local.json override > automatic guess (classify.mjs).
const MAX_AGENT_FILES = 200, MAX_AGENT_BYTES = 200 * 1024;
const fileMemo = new Map(); // path -> { mtime, size, parsed }: a file is re-read only when it changed
const NAME_PART = /^[\w .-]{1,80}$/;
const TIER_IDS = ['top', 'senior', 'standard', 'light'];

export function localOverrides() {
  const j = readJson(join(ROOT, 'org.local.json'), {}); const o = j && typeof j === 'object' && j.overrides && typeof j.overrides === 'object' && !Array.isArray(j.overrides) ? j.overrides : {};
  const out = {};
  for (const [id, v] of Object.entries(o)) if (AGENT_ID_RE.test(id) && v && typeof v === 'object' && typeof v.department === 'string') out[id] = { department: v.department, reportsTo: typeof v.reportsTo === 'string' ? v.reportsTo : null };
  return out;
}

// one agent .md file (LF or CRLF, optional BOM) -> fields; null when unreadable, oversized or without frontmatter
function parseAgentFile(p) {
  let st; try { st = statSync(p); } catch { return null; }
  if (!st.isFile() || st.size > MAX_AGENT_BYTES) return null;
  const memo = fileMemo.get(p); if (memo && memo.mtime === st.mtimeMs && memo.size === st.size) return memo.parsed;
  let s; try { s = readFileSync(p, 'utf8'); } catch { return null; }
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(s);
  let parsed = null;
  if (m) {
    const fm = m[1]; const body = m[2] || '';
    const get = (k) => (new RegExp(`^${k}:[ \\t]*(.+)$`, 'm').exec(fm) || [])[1]?.trim();
    let description = get('description');
    if (description && /^[|>][+-]?$/.test(description)) { // block scalar: the indented lines that follow
      const after = fm.slice(fm.search(/^description:/m)).split(/\r?\n/).slice(1); const lines = [];
      for (const l of after) { if (/^\s+\S/.test(l)) lines.push(l.trim()); else break; }
      description = lines.join(' ').trim();
    } else if (description) description = description.replace(/^(["'])(.*)\1$/, '$2');
    parsed = { name: get('name'), description: description ? description.slice(0, 600) : description, model: get('model'), effort: get('effort'), tools: get('tools'), disallowedTools: get('disallowedTools'),
      docsOnly: /docs-only/.test(fm), graphify: /Graphify-first/.test(body), protocol: /ai-house:protocol/.test(body), promptChars: body.length, modified: st.mtime.toISOString() };
  }
  fileMemo.set(p, { mtime: st.mtimeMs, size: st.size, parsed });
  return parsed;
}

// project key ("group/name", same rule as hooks projectOf) -> folder that has .claude/agents; unresolvable keys are skipped silently
function projectDirs(keys, cfg) {
  const roots = expandRoots(cfg.projectRoots); const out = new Map();
  for (const key of keys) {
    if (typeof key !== 'string') continue;
    const parts = key.split('/'); if (!parts.length || parts.length > 2 || parts.some((x) => x === '..' || x === '.' || !NAME_PART.test(x))) continue;
    const name = parts[parts.length - 1]; const cands = [];
    if (parts.length === 2) { const r = roots.find((x) => x.group === parts[0]); if (r) cands.push(join(r.abs, name)); }
    if (parts.length === 1 || parts[0] === 'other') { for (const r of roots) cands.push(join(r.abs, name)); cands.push(join(HOME, name)); }
    for (const c of cands) { try { if (statSync(join(c, '.claude', 'agents')).isDirectory()) { out.set(key, c); break; } } catch { /* missing */ } }
  }
  return out;
}

// agent folders of installed plugins that are enabled (enabledPlugins in settings.json; a missing entry counts as enabled)
function pluginAgentDirs() {
  const inst = readJson(join(HOME, '.claude', 'plugins', 'installed_plugins.json'), null); const out = [];
  if (!inst || !inst.plugins || typeof inst.plugins !== 'object') return out;
  const enabled = readJson(join(HOME, '.claude', 'settings.json'), {}).enabledPlugins;
  for (const [key, list] of Object.entries(inst.plugins)) {
    if (enabled && typeof enabled === 'object' && enabled[key] === false) continue;
    const plugin = key.split('@')[0]; if (!NAME_PART.test(plugin)) continue;
    const e = Array.isArray(list) ? list[list.length - 1] : null; if (!e || typeof e.installPath !== 'string') continue;
    out.push({ plugin, dir: join(resolve(e.installPath), 'agents') });
  }
  return out;
}

const listMd = (dir) => { try { return readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return []; } };

export function agentConfigs({ runs = [], projects = [] } = {}) {
  const org = readJson(join(ROOT, 'org.json'), { nodes: [], departments: [] });
  const custom = readJson(join(ROOT, 'org.custom.json'), { nodes: [], departments: [] });
  const orgNodes = [...(Array.isArray(org.nodes) ? org.nodes : []), ...(Array.isArray(custom.nodes) ? custom.nodes : [])];
  const deptList = [...(org.departments || []), ...(custom.departments || []).filter((d) => !(org.departments || []).some((x) => x.id === d.id))];
  const byId = Object.fromEntries(orgNodes.map((n) => [n.id, n]));
  const overrides = localOverrides();
  const orgAgents = orgNodes.filter((n) => n.kind === 'agent');
  const shippedTiers = readJson(join(ROOT, 'agent-tiers.json'), {}); // role tier of the shipped agents (org.custom.json can override / add)
  const list = []; const idx = new Map(); let scanned = 0;
  // placement of one agent: org.json node > org.local.json override > automatic guess
  const place = (id, description, model, tools) => {
    const o = byId[id];
    if (o) return { department: o.department || 'unassigned', level: o.level ?? 3, reportsTo: o.reportsTo || 'ceo', roles: o.roles || [], how: 'org' };
    const c = classifyAgent({ id, description, tools, model }, deptList, orgAgents); const ov = overrides[id];
    if (ov && deptList.some((d) => d.id === ov.department)) {
      const lead = leadOf(ov.department, orgAgents); const reportsTo = ov.reportsTo || (lead ? lead.id : 'ceo'); const sup = byId[reportsTo];
      return { department: ov.department, level: sup && sup.level != null ? sup.level + 1 : 3, reportsTo, roles: c.roles, how: 'override' };
    }
    return { department: c.department, level: c.level, reportsTo: c.reportsTo, roles: c.roles, how: 'auto', reason: c.reason, confidence: c.confidence };
  };
  const mark = (pl) => (pl.how === 'auto' ? { autoAssigned: true, assignReason: pl.reason, assignConfidence: pl.confidence } : pl.how === 'override' ? { manualOverride: true } : {});
  const addFile = (fm, p, info) => {
    const id = info.id; if (!AGENT_ID_RE.test(id)) return;
    const loc = info.source === 'project' ? 'project:' + info.project : info.source === 'plugin' ? 'plugin:' + info.plugin : info.source;
    if (idx.has(id)) { const prev = list[idx.get(id)]; prev.alsoIn ||= []; if (!prev.alsoIn.includes(loc)) prev.alsoIn.push(loc); return; }
    const o = byId[id] || {}; const pl = place(id, fm.description, fm.model, fm.tools); idx.set(id, list.length);
    list.push({
      id, name: o.name || id, file: p, description: fm.description, model: fm.model || 'inherit',
      tier: TIER_IDS.includes(o.tier) ? o.tier : (TIER_IDS.includes(shippedTiers[id]) ? shippedTiers[id] : null), effort: fm.effort, tools: fm.tools || 'all (inherited)', disallowedTools: fm.disallowedTools,
      docsOnly: fm.docsOnly, department: pl.department, level: pl.level, reportsTo: pl.reportsTo, roles: pl.roles, approval: !!o.approval, graphify: fm.graphify, protocol: fm.protocol,
      promptChars: fm.promptChars, modified: fm.modified, source: info.source, ...(info.project ? { project: info.project } : {}), ...(info.plugin ? { plugin: info.plugin } : {}), ...mark(pl),
    });
  };
  const scan = (dir, mk) => {
    for (const f of listMd(dir)) {
      if (scanned >= MAX_AGENT_FILES) return; scanned++;
      const p = join(dir, f); const fm = parseAgentFile(p); if (!fm) continue;
      addFile(fm, p, mk(fm.name || basename(f, '.md')));
    }
  };
  scan(AGENTS_DIR, (id) => ({ id, source: 'user' }));
  for (const [key, abs] of projectDirs(new Set(projects), config())) scan(join(abs, '.claude', 'agents'), (id) => ({ id, source: 'project', project: key }));
  for (const { plugin, dir } of pluginAgentDirs()) scan(dir, (id) => ({ id: `${plugin}:${id}`, source: 'plugin', plugin }));
  // agent types seen only in the activity log (telemetry), and Claude Code built-ins - those only while they are running
  const seen = new Map();
  for (const r of runs) { const id = r.agent_type; if (typeof id !== 'string') continue; const x = seen.get(id) || { running: false, model: null }; if (r.status === 'RUNNING') x.running = true; if (r.model) x.model = r.model; seen.set(id, x); }
  for (const [id, x] of seen) {
    if (idx.has(id) || isInternalType(id) || !AGENT_ID_RE.test(id)) continue;
    const builtin = isBuiltinType(id); if (builtin && !x.running) continue;
    if (byId[id] && byId[id].kind === 'agent') continue; // listed in org.json without a file: unchanged behaviour
    const pl = place(id, '', x.model, null); idx.set(id, list.length);
    list.push({ id, name: id, file: null, description: null, model: x.model || 'inherit', tier: null, effort: null, tools: 'all (inherited)', disallowedTools: null, docsOnly: false, department: pl.department, level: pl.level, reportsTo: pl.reportsTo, roles: pl.roles,
      approval: false, graphify: false, protocol: false, promptChars: 0, modified: null, source: builtin ? 'builtin' : 'telemetry', ...mark(pl) });
  }
  // one source of truth for the Teams view and the CLI: a guessed / manual superior that is not an agent of this list (e.g. its lead has no file
  // installed) cannot be drawn as a parent, so it is resolved to the CEO here instead of being shown differently in each place
  for (const a of list) if ((a.autoAssigned || a.manualOverride) && a.reportsTo !== 'ceo' && !idx.has(a.reportsTo)) { a.reportsTo = 'ceo'; a.level = 3; }
  const nodes = orgNodes.filter((n) => n.kind !== 'agent');
  return { departments: deptList, people: nodes, agents: list.sort((a, b) => a.level - b.level || a.id.localeCompare(b.id)) };
}

// ---- Graphify: graphs in projects (one level below each configured project root) ----
const graphMemo = new Map();
export function graphs() {
  const out = [];
  for (const root of expandRoots(config().projectRoots)) {
    const g = root.group;
    let dirs = []; try { dirs = readdirSync(root.abs).slice(0, 200); } catch { continue; }
    for (const d of dirs) {
      const gj = join(root.abs, d, 'graphify-out', 'graph.json');
      if (!existsSync(gj)) continue;
      const st = statSync(gj); const memo = graphMemo.get(gj);
      if (memo && memo.mtime === st.mtimeMs) { out.push({ ...memo.data, ageHours: Math.round((Date.now() - st.mtimeMs) / 36e5) }); continue; }
      let nodes = null, edges = null, files = null;
      try { const j = JSON.parse(readFileSync(gj, 'utf8')); nodes = (j.nodes || []).length; edges = (j.links || j.edges || []).length; files = new Set((j.nodes || []).map((n) => n.source_file).filter(Boolean)).size || null; } catch { /* */ }
      const data = { project: `${g}/${d}`, nodes, edges, files, updated: st.mtime.toISOString(), ageHours: Math.round((Date.now() - st.mtimeMs) / 36e5), quality: 'MEASURED' };
      graphMemo.set(gj, { mtime: st.mtimeMs, data }); out.push(data);
    }
  }
  return out.sort((a, b) => a.project.localeCompare(b.project));
}

// ---- main model ----
export function build({ days = 30, now = Date.now() } = {}) {
  const ev = loadEvents({ days });
  const cfg = config(); const man = manual();
  const sessions = new Map(); const runs = new Map(); const tasks = new Map();
  const usage = []; const graphEv = []; const tests = []; const approvals = []; const escalations = []; const skills = {}; const snaps = []; const designEv = [];
  const sess = (id, e) => { if (!id) return null; let s = sessions.get(id); if (!s) { s = { session_id: id, project: e.project, started: e.ts, lastActivity: e.ts, model: null, mode: null, prompts: 0, turns: 0, agents: 0, compactions: 0, status: 'UNKNOWN', usage: zeroU(), usd: 0, usdKnown: true }; sessions.set(id, s); } if (e.ts > s.lastActivity) s.lastActivity = e.ts; if (e.project && !s.project) s.project = e.project; return s; };

  for (const e of ev) {
    const s = sess(e.session_id, e);
    switch (e.type) {
      case 'session.started': if (s) { s.started = s.started < e.ts ? s.started : e.ts; s.model = e.model || s.model; s.mode = e.meta?.mode; s.status = 'RUNNING'; s.ended = null; } break;
      case 'session.completed': if (s) { s.status = 'COMPLETED'; s.ended = e.ts; s.endReason = e.meta?.reason; s.reads = e.meta?.reads; } break;
      case 'session.error': if (s) s.lastError = e.meta?.error; break;
      case 'prompt.submitted': if (s) s.prompts++; break;
      case 'turn.completed': if (s) { s.turns++; s.lastTurnEnd = e.ts; } break;
      case 'context.compacted': if (s) s.compactions++; break;
      case 'task.assigned': {
        tasks.set(e.task_id, { task_id: e.task_id, session_id: e.session_id, project: e.project, parent_agent: e.agent_type || 'ceo', agent: e.meta?.subagent, description: e.meta?.description, model_requested: e.meta?.model_requested, background: e.meta?.background, created: e.ts, started: e.ts, status: 'IN_PROGRESS', attempts: 1, usage: zeroU(), usd: 0, usdKnown: true });
        break;
      }
      case 'task.completed': case 'task.failed': {
        const t = tasks.get(e.task_id); if (!t) break;
        // PostToolUse for a background agent arrives right after launch - the task ends with agent.completed (SubagentStop)
        if (e.type === 'task.failed') { t.status = 'FAILED'; t.finished = e.ts; }
        else { t.toolCompleted = e.ts; t.toolDuration = e.duration_ms; }
        if (e.model) t.model = e.model;
        break;
      }
      case 'agent.started': {
        // the current task of a running agent: SubagentStart carries no description, so link the latest not yet linked delegation (task.assigned)
        // of the same subagent type in the same session, from 5 s before to 120 s after the start (DERIVED). The text is the short label of the CEO's brief.
        const startMs = Date.parse(e.ts);
        const cand = [...tasks.values()].filter((t) => !t.agent_id && !t.linked && t.session_id === e.session_id && (t.agent || 'general-purpose') === e.agent_type && startMs - Date.parse(t.created) >= -5000 && startMs - Date.parse(t.created) <= 120000).pop();
        if (cand) cand.linked = true;
        runs.set(e.agent_id, { agent_id: e.agent_id, agent_type: e.agent_type, session_id: e.session_id, project: e.project, started: e.ts, status: 'RUNNING', usage: zeroU(), usd: 0, usdKnown: true,
          task_id: cand?.task_id, description: cand?.description, descriptionQ: cand ? 'DERIVED' : 'UNAVAILABLE', background: cand?.background });
        if (s) s.agents++;
        break;
      }
      case 'agent.completed': {
        if (e.status === 'interrupted') { // reconcile record (house.mjs agents --prune-stale): only closes a run that is still open
          const ir = runs.get(e.agent_id);
          if (!ir || ir.status !== 'RUNNING') break;
          Object.assign(ir, { status: 'INTERRUPTED', interrupted: true, finished: e.last_activity || e.ts, duration_ms: e.duration_ms });
          const it = e.task_id && tasks.get(e.task_id); if (it && it.status === 'IN_PROGRESS') { it.status = 'UNKNOWN'; it.agent_id = e.agent_id; }
          break;
        }
        const r = runs.get(e.agent_id) || { agent_id: e.agent_id, agent_type: e.agent_type, session_id: e.session_id, project: e.project, started: null, usage: zeroU(), usd: 0, usdKnown: true };
        if (!r.started && !r.agent_type) r.agent_type = 'internal (Claude Code)';
        Object.assign(r, { status: 'COMPLETED', finished: e.ts, duration_ms: e.duration_ms, model: e.model, task_id: e.task_id || r.task_id, description: e.meta?.description || r.description, descriptionQ: e.meta?.description ? 'MEASURED' : r.descriptionQ, background: e.meta?.background ?? r.background, reads: e.meta?.reads });
        runs.set(e.agent_id, r);
        const t = e.task_id && tasks.get(e.task_id);
        if (t) { t.agent_id = e.agent_id; t.model = e.model || t.model; if (r.background != null) t.background = r.background; if (t.status === 'IN_PROGRESS') { t.status = 'DONE'; t.finished = e.ts; t.duration_ms = e.duration_ms ?? (Date.parse(e.ts) - Date.parse(t.started)); } }
        break;
      }
      case 'model.usage': {
        const u = e.usage || {}; const usd = apiEquivalentUsd(e.model, u);
        const rec = { ts: e.ts, day: day(e.ts), session_id: e.session_id, project: e.project, scope: e.scope, agent: e.scope === 'agent' ? (e.agent_type || 'unknown') : 'ceo (main session)', agent_id: e.agent_id, task_id: e.task_id, model: e.model, family: family(e.model), usage: u, usd, mode: s?.mode || 'N/A' };
        usage.push(rec);
        const acc = (o) => { addU(o.usage, u); if (usd == null) o.usdKnown = false; else o.usd += usd; };
        if (s) { acc(s); if (e.scope === 'main' && e.model) s.model = e.model; }
        const r = e.agent_id && runs.get(e.agent_id); if (r) { acc(r); r.model = r.model || e.model; }
        const t = e.task_id && tasks.get(e.task_id); if (t) acc(t);
        break;
      }
      case 'graph.query': case 'graph.updated': graphEv.push(e); break;
      case 'design.started': case 'design.handoff.completed': case 'design.review.completed': case 'accessibility.test.completed': case 'visual.finding.created': case 'visual.finding.resolved': designEv.push(e); break;
      case 'preview.added': if (e.meta?.artifact) designEv.push(e); break;
      case 'test.completed': tests.push(e); break;
      case 'approval.requested': case 'approval.denied': approvals.push(e); break;
      case 'escalation.requested': escalations.push(e); break;
      case 'skill.invoked': { const k = e.meta?.skill || '?'; skills[k] = (skills[k] || 0) + 1; break; }
      case 'subscription.snapshot': snaps.push(e); break;
      case 'agent.progress': {
        // self-report of an agent -> the latest running run of the same type (same session first)
        // Self-reported and unauthenticated (any local process can write an event): text is stripped of control/format characters
        // and capped on read as well. With a session id the report attaches only to a run of the SAME session, otherwise it is dropped.
        const cand = [...runs.values()].filter((r) => r.agent_type === e.agent_type && r.status === 'RUNNING');
        const r = e.session_id ? cand.filter((x) => x.session_id === e.session_id).pop() : cand.sort((a, b) => (a.started < b.started ? -1 : 1)).pop();
        const text = String(e.meta?.text || '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
        // 007: a self-report has no agent_id, so it is a sign of life of EVERY running run of that type (same session; all sessions when none is given) - conservative
        if (r) { for (const x of (e.session_id ? cand.filter((y) => y.session_id === e.session_id) : cand)) x.lastEvent = e.ts; r.progress = { done: e.meta?.done ?? null, total: e.meta?.total ?? null, text, at: e.ts, quality: 'ESTIMATED', source: 'agent self-report' }; (r.reports ||= []).push({ at: e.ts, done: e.meta?.done ?? null, total: e.meta?.total ?? null, text }); if (r.reports.length > 20) r.reports.shift(); }
        break;
      }
    }
    // 007: any event that carries the agent's own id is a sign of life of that run
    if (e.agent_id && e.type !== 'agent.completed') { const rr = runs.get(e.agent_id); if (rr && rr.status === 'RUNNING' && (!rr.lastEvent || e.ts > rr.lastEvent)) rr.lastEvent = e.ts; }
  }

  // ---- states (no fictitious progress) ----
  for (const s of sessions.values()) {
    if (s.status === 'COMPLETED') continue;
    const idle = now - Date.parse(s.lastActivity);
    if (idle > RUN_STALE_MS) s.status = 'STALE';
    else if (idle > SESSION_ACTIVE_MS) s.status = 'IDLE';
    else s.status = s.lastTurnEnd && s.lastTurnEnd >= s.lastActivity ? 'WAITING' : 'RUNNING';
  }
  for (const r of runs.values()) {
    if (r.status !== 'RUNNING') continue;
    const s = sessions.get(r.session_id);
    if (s?.status === 'COMPLETED') { r.status = 'UNKNOWN'; r.duration_ms = null; }  // session ended without SubagentStop - duration unknown
    else {
      const last = Date.parse(r.lastEvent || r.started); r.lastEventAt = r.lastEvent || r.started;
      const ownIdle = now - last > staleAgentMs(cfg);
      const sessIdle = now - Date.parse(s?.lastActivity || r.started) > RUN_STALE_MS;
      if (ownIdle || sessIdle) {
        r.status = 'STALE'; r.stale = true; r.staleReason = ownIdle ? 'no-agent-activity' : 'session-idle';
        const idleMin = Math.round((now - last) / 6e4); const lost = now - last >= 2 * staleAgentMs(cfg);
        r.staleLevel = lost ? 'lost' : 'quiet'; r.staleIdleMin = idleMin; // 'lost' (idle >= 2x staleAgentMinutes) is the only level `agents --prune-stale` acts on
        r.staleLabel = cfg.language === 'sk' ? (lost ? 'Stratený / bez odozvy' : `Bez signálu ${idleMin} min`) : (lost ? 'Lost / no response' : `No signal ${idleMin} min`);
        r.lastActivity = r.lastEvent || r.started; const d = last - Date.parse(r.started); r.duration_ms = d >= 0 ? d : null; // stops at the last sign of life
      } else r.duration_ms = null; // running: the client computes duration from `started` (stable data for change comparison)
    }
  }
  for (const t of tasks.values()) {
    if (t.status === 'IN_PROGRESS') {
      const s = sessions.get(t.session_id);
      const linkedRun = [...runs.values()].some((r) => r.task_id === t.task_id);
      // Agent without SubagentStop (older versions / built-in) - if the tool finished and no separate agent ever ran, use the tool result
      if (t.toolCompleted && !linkedRun && !t.background && now - Date.parse(t.toolCompleted) > 120e3) { t.status = 'DONE'; t.finished = t.toolCompleted; t.duration_ms = t.toolDuration; }
      else if (s?.status === 'COMPLETED' || s?.status === 'STALE') t.status = 'UNKNOWN';
    }
    t.level = man.tasks.find((m) => m.task_id === t.task_id)?.level;
    const b = man.baselines[t.task_id]; if (b) t.baseline = b;
    const o = man.outcomes[t.task_id]; if (o) t.outcome = o;
  }

  return { generated: new Date(now).toISOString(), days, config: cfg, sessions: [...sessions.values()], runs: [...runs.values()], tasks: [...tasks.values()], usage, graphEv, designEv, tests, approvals, escalations, skills, snaps, eventCount: ev.length, lastEvent: ev[ev.length - 1]?.ts || null, manual: man };
}

// ---- views for GUI / CLI ----
export function telemetryStatus(m) {
  const hb = (() => { try { return statSync(join(ROOT, 'state', 'telemetry.heartbeat')).mtime.toISOString(); } catch { return null; } })();
  const last = m.lastEvent || hb;
  let status = 'OK', reason = '';
  if (!m.config.telemetry) { status = 'OFF'; reason = t('tel.off'); }
  else if (!last) { status = 'NO_DATA'; reason = t('tel.nodata'); }
  else if (Date.now() - Date.parse(last) > TELEMETRY_STALE_MS) { status = 'STALE'; reason = t('tel.stale'); }
  return { status, reason, lastEvent: last, heartbeat: hb, events: m.eventCount };
}

export function usageBy(m, key, filter = () => true) {
  const out = {};
  for (const r of m.usage) { if (!filter(r)) continue; const k = typeof key === 'function' ? key(r) : r[key]; const o = (out[k] ||= { key: k, usage: zeroU(), usd: 0, usdKnown: true }); addU(o.usage, r.usage); if (r.usd == null) o.usdKnown = false; else o.usd += r.usd; }
  return Object.values(out).sort((a, b) => b.usage.total - a.usage.total);
}

export function agentStats(m) {
  const cfgs = agentConfigs({ runs: m.runs, projects: [...new Set([...m.runs, ...m.sessions].map((x) => x.project).filter(Boolean))] });
  const by = {};
  for (const a of cfgs.agents) if (a.source !== 'builtin') by[a.id] = { id: a.id, usdKnown: true, runs: 0, done: 0, failed: 0, unknown: 0, running: 0, durations: [], usage: zeroU(), usd: 0, projects: {}, escalations: 0, lastRun: null, lastResult: null };
  const get = (id) => (by[id] ||= { id, builtIn: !/^internal/.test(id), internal: /^internal/.test(id), usdKnown: true, runs: 0, done: 0, failed: 0, unknown: 0, running: 0, durations: [], usage: zeroU(), usd: 0, projects: {}, escalations: 0, lastRun: null, lastResult: null });
  for (const r of m.runs) {
    const a = get(r.agent_type || 'unknown'); a.runs++;
    if (r.status === 'COMPLETED') a.done++; else if (r.status === 'FAILED') a.failed++; else if (r.status === 'RUNNING') a.running++; else a.unknown++;
    if (r.status === 'COMPLETED' && r.duration_ms) a.durations.push(r.duration_ms);
    addU(a.usage, r.usage); a.usd += r.usd || 0; if (r.usdKnown === false) a.usdKnown = false; a.projects[r.project] = (a.projects[r.project] || 0) + 1;
    if (!a.lastRun || r.started > a.lastRun) { a.lastRun = r.started || r.finished; a.lastResult = r.status; }
  }
  for (const e of m.escalations) get('cto-advisor').escalations++;
  for (const a of Object.values(by)) {
    a.avg_ms = a.durations.length ? Math.round(a.durations.reduce((x, y) => x + y, 0) / a.durations.length) : null;
    a.median_ms = median(a.durations); delete a.durations;
    a.tokensPerDone = a.done ? Math.round(a.usage.total / a.done) : null;
    a.firstPassRate = null; // UNAVAILABLE until the CEO records repeated attempts (manual.outcomes)
  }
  return { configs: cfgs, stats: by };
}

export function subscription(m) {
  const s = [...m.snaps].reverse().find((x) => x.meta?.five_hour_pct != null);
  return s ? { quality: 'MEASURED', at: s.ts, five_hour_pct: s.meta.five_hour_pct, five_hour_resets: s.meta.five_hour_resets, seven_day_pct: s.meta.seven_day_pct, seven_day_resets: s.meta.seven_day_resets, source: 'statusline rate_limits' }
    : { quality: 'UNAVAILABLE', reason: t('sub.nodata') };
}

export function graphStats(m) {
  const q = m.graphEv.filter((e) => e.type === 'graph.query'); const u = m.graphEv.filter((e) => e.type === 'graph.updated');
  const byAgent = {}, byProject = {}, byCmd = {};
  for (const e of q) { byAgent[e.agent_type || 'ceo'] = (byAgent[e.agent_type || 'ceo'] || 0) + 1; byProject[e.project] = (byProject[e.project] || 0) + 1; byCmd[e.meta?.command] = (byCmd[e.meta?.command] || 0) + 1; }
  const durs = q.map((e) => e.duration_ms).filter(Boolean);
  return { queries: q.length, failed: q.filter((e) => e.status === 'failed').length, updates: u.length, median_ms: median(durs), byAgent, byProject, byCmd, graphs: graphs(), benchmarks: m.manual.benchmarks };
}

// Design Studio counts (Extension 5, plan 3.9). Per product: counts of recorded design events (MEASURED: emitted by the deterministic CLI, llm:false) and the
// concept / system-update counts (DERIVED from preview.added with artifact concept | tokens | brand - never a second event, so nothing is counted twice).
// designs = design.started (the first design artifact of a product). No DQS here: it is derived from records elsewhere (lib/design-score.mjs).
const DESIGN_SYSTEM_ARTIFACTS = new Set(['tokens', 'brand']);
export function designStats(m) {
  const by = new Map(); const seen = new Set();
  const row = (p) => { let r = by.get(p); if (!r) { r = { product: p, designs: 0, concepts: 0, systemUpdates: 0, handoffs: 0, reviews: 0, a11yRuns: 0, findingsCreated: 0, findingsResolved: 0 }; by.set(p, r); } return r; };
  for (const e of m.designEv || []) {
    const p = e.meta?.product; if (typeof p !== 'string' || !p) continue;
    if (e.id) { if (seen.has(e.id)) continue; seen.add(e.id); }
    const r = row(p);
    switch (e.type) {
      case 'design.started': r.designs++; break;
      case 'design.handoff.completed': r.handoffs++; break;
      case 'design.review.completed': r.reviews++; break;
      case 'accessibility.test.completed': r.a11yRuns++; break;
      case 'visual.finding.created': r.findingsCreated++; break;
      case 'visual.finding.resolved': r.findingsResolved++; break;
      case 'preview.added': if (e.meta.artifact === 'concept') r.concepts++; else if (DESIGN_SYSTEM_ARTIFACTS.has(e.meta.artifact)) r.systemUpdates++; break;
    }
  }
  const products = [...by.values()].sort((a, b) => a.product.localeCompare(b.product));
  const sum = (k) => products.reduce((a, r) => a + r[k], 0);
  return {
    products,
    totals: { designs: sum('designs'), concepts: sum('concepts'), systemUpdates: sum('systemUpdates'), handoffs: sum('handoffs'), reviews: sum('reviews'), a11yRuns: sum('a11yRuns'), findingsCreated: sum('findingsCreated'), findingsResolved: sum('findingsResolved') },
    quality: { designs: 'MEASURED', handoffs: 'MEASURED', reviews: 'MEASURED', a11yRuns: 'MEASURED', findingsCreated: 'MEASURED', findingsResolved: 'MEASURED', concepts: 'DERIVED', systemUpdates: 'DERIVED' },
  };
}

export function fableStats(m) {
  // usd null = model not in the price table -> N/A
  const fableUsage = m.usage.filter((r) => r.family === 'Fable');
  const total = m.usage.reduce((a, r) => a + (r.usage.total || 0), 0);
  const fTotal = fableUsage.reduce((a, r) => a + (r.usage.total || 0), 0);
  const acts = m.runs.filter((r) => family(r.model) === 'Fable' || r.agent_type === 'cto-advisor').map((r) => ({
    agent_id: r.agent_id, task_id: r.task_id, agent: r.agent_type, project: r.project, started: r.started, duration_ms: r.duration_ms, model: r.model, tokens: r.usage.total, usd: r.usd,
    usdKnown: r.usdKnown, description: r.description, requestedBy: 'ceo', outcome: m.manual.outcomes[r.task_id] || null, viaEscalation: r.agent_type === 'cto-advisor',
  }));
  return { activations: acts.length, viaEscalation: acts.filter((a) => a.viaEscalation).length, unplanned: acts.filter((a) => !a.viaEscalation).length, share: total ? fTotal / total : null, tokens: fTotal, list: acts.reverse() };
}

// Recommendations (continuous improvement) - suggestions only, nothing is changed
export function improvements(m, pre) {
  const { stats } = pre || agentStats(m); const recs = [];
  for (const a of Object.values(stats)) {
    if (!a.builtIn && a.runs === 0) recs.push({ kind: 'unused', agent: a.id, text: t('rec.unused', { id: a.id, days: m.days }) });
    if (a.builtIn && a.runs > 0 && a.usage.total > 0) recs.push({ kind: 'builtin', agent: a.id, text: t('rec.builtin', { id: a.id, runs: a.runs, k: Math.round(a.usage.total / 1e3) }) });
  }
  const fs = fableStats(m); if (fs.unplanned) recs.push({ kind: 'fable', text: t('rec.fable', { n: fs.unplanned }) });
  const heavy = m.runs.filter((r) => (r.reads || 0) > 60); if (heavy.length) recs.push({ kind: 'reads', text: t('rec.reads', { n: heavy.length }) });
  return recs;
}

// ---- Time savings ----
// Work item (manual.items) = an owner task that the CEO opens for L2+ work (house.mjs item start/done).
// Baseline: MANUAL (owner) > ESTIMATED (AI estimate). Human time: MANUAL, otherwise DERIVED from the gaps between the end
// of a response and the next prompt in the same session (max 10 min per interaction). Agent time is NOT added to delivery time.
const HUMAN_GAP_CAP = 10 * 60e3;
function unionMs(intervals) {
  const s = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]); let tot = 0, cs = null, ce = null;
  for (const [a, b] of s) { if (cs == null || a > ce) { if (cs != null) tot += ce - cs; cs = a; ce = b; } else ce = Math.max(ce, b); }
  return cs == null ? 0 : tot + (ce - cs);
}
export function timeSavings(m, rawEvents) {
  const ev = rawEvents || loadEvents({ days: m.days });
  const items = (m.manual.items || []).map((it) => {
    const t0 = Date.parse(it.started), t1 = it.finished ? Date.parse(it.finished) : null;
    const inWin = (ts) => { const t = Date.parse(ts); return t >= t0 && (t1 == null || t <= t1); };
    const sid = it.session_id;
    const sev = ev.filter((e) => (!sid || e.session_id === sid) && (sid || e.project === it.project) && inWin(e.ts));
    // human time from interactions
    let human = 0, lastTurn = null, prompts = 0;
    for (const e of sev) { if (e.type === 'turn.completed') lastTurn = Date.parse(e.ts); if (e.type === 'prompt.submitted') { prompts++; if (lastTurn != null) human += Math.min(Date.parse(e.ts) - lastTurn, HUMAN_GAP_CAP); lastTurn = null; } }
    const runs = m.runs.filter((r) => (!sid || r.session_id === sid) && r.started && inWin(r.started) && r.finished);
    const iv = runs.map((r) => [Date.parse(r.started), Date.parse(r.finished)]);
    const agentSum = iv.reduce((a, [x, y]) => a + (y - x), 0), agentWall = unionMs(iv);
    const elapsed = t1 ? t1 - t0 : null;
    const humanMs = it.humanMin ? it.humanMin.minutes * 60e3 : prompts ? human : null;
    const humanQ = it.humanMin ? 'MANUAL' : prompts ? 'DERIVED' : 'UNAVAILABLE';
    const base = it.baseline ? it.baseline.minutes * 60e3 : null;
    const saved = base != null && humanMs != null ? base - humanMs : null;
    return { ...it, elapsed_ms: elapsed, elapsedQ: elapsed != null ? 'MEASURED' : 'UNAVAILABLE', human_ms: humanMs, humanQ, prompts,
      agent_sum_ms: agentSum, agent_wall_ms: agentWall, parallel_saved_ms: agentSum - agentWall, agents: runs.length,
      baseline_ms: base, baselineQ: it.baseline ? it.baseline.source : 'UNAVAILABLE',
      saved_ms: saved, savedQ: saved == null ? 'UNAVAILABLE' : 'ESTIMATED', speedup: base != null && elapsed ? base / elapsed : null };
  });
  const done = items.filter((x) => x.finished && x.saved_ms != null);
  const auto = autoTasks(m, ev);
  const autoDone = auto.filter((t) => t.saved_ms != null);
  return { auto: auto.slice(0, 300), autoTotals: { tasks: auto.length, withBaseline: auto.filter((t) => t.baseline_ms != null).length, elapsed_ms: auto.reduce((a, t) => a + (t.elapsed_ms || 0), 0), elapsedQ: 'MEASURED' }, items: items.reverse(), totals: { items: items.length + autoDone.length, withData: done.length + autoDone.length, saved_ms: done.reduce((a, x) => a + x.saved_ms, 0) + autoDone.reduce((a, t) => a + t.saved_ms, 0), quality: done.length + autoDone.length ? 'ESTIMATED' : 'UNAVAILABLE',
      manualBaselines: [...done, ...autoDone].filter((x) => x.baselineQ === 'MANUAL').length, estimatedBaselines: [...done, ...autoDone].filter((x) => x.baselineQ === 'ESTIMATED').length, // how many saved-time numbers rest on an owner baseline vs the CEO's own estimate
    note: t('ts.note') } };
}

// ---- Agent Effectiveness Score ----
// Transparent, configurable weights (config.scoreWeights). Components 0-1; missing ones are left out.
// Success and quality deliberately weigh more than speed and tokens - the score must not reward skipping tests.
// The score is informational: routing does not use it. Compare only within the same model class.
export const DEFAULT_WEIGHTS = { success: 3, quality: 3, efficiency: 2, speed: 1, escalation: 1 };
export function effectiveness(m, pre) {
  const { stats, configs } = pre || agentStats(m);
  const W = { ...DEFAULT_WEIGHTS, ...(m.config.scoreWeights || {}) }; const minRuns = m.config.minRunsForScore || 5;
  const famOf = {}; for (const a of configs.agents) famOf[a.id] = family(a.model === 'inherit' ? 'opus' : a.model);
  const perRun = {}; for (const r of m.runs) { if (r.status !== 'COMPLETED') continue; const k = r.agent_type; (perRun[k] ||= []).push(r); }
  const famMed = (fam, f) => median(Object.entries(perRun).filter(([k]) => (famOf[k] || family(perRun[k][0]?.model)) === fam).flatMap(([, rs]) => rs.map(f)).filter((x) => x > 0));
  const ratingsBy = {}; for (const [runId, r] of Object.entries(m.manual.ratings || {})) { const run = m.runs.find((x) => x.agent_id === runId); if (run) (ratingsBy[run.agent_type] ||= []).push(r.score); }
  const out = [];
  for (const a of Object.values(stats)) {
    if (a.internal) continue;
    const fam = famOf[a.id] || family(perRun[a.id]?.[0]?.model); const rs = perRun[a.id] || [];
    const finished = a.done + a.failed + a.unknown;
    const c = {
      success: finished ? a.done / finished : null,
      quality: ratingsBy[a.id]?.length ? ratingsBy[a.id].reduce((x, y) => x + y, 0) / ratingsBy[a.id].length / 5 : null,
      efficiency: (() => { const med = famMed(fam, (r) => r.usage.total); const mine = median(rs.map((r) => r.usage.total).filter((x) => x > 0)); return med && mine ? Math.min(1, med / mine) : null; })(),
      speed: (() => { const med = famMed(fam, (r) => r.duration_ms || 0); const mine = median(rs.map((r) => r.duration_ms || 0).filter((x) => x > 0)); return med && mine ? Math.min(1, med / mine) : null; })(),
      escalation: a.id === 'cto-advisor' ? (() => { const o = Object.values(m.manual.outcomes || {}); return o.length ? o.filter((x) => x.result === 'success').length / o.length : null; })() : null,
    };
    let num = 0, den = 0; const totalW = Object.entries(W).filter(([k]) => k !== 'escalation' || a.id === 'cto-advisor').reduce((x, [, w]) => x + w, 0);
    for (const [k, v] of Object.entries(c)) if (v != null && W[k]) { num += v * W[k]; den += W[k]; }
    const sufficient = a.runs >= minRuns && den >= totalW / 2;
    out.push({ agent: a.id, family: fam, builtIn: !!a.builtIn, runs: a.runs, components: c, weights: W, coverage: totalW ? den / totalW : 0,
      score: sufficient ? Math.round((num / den) * 100) : null, status: sufficient ? 'DERIVED' : 'INSUFFICIENT_DATA',
      why: sufficient ? null : a.runs < minRuns ? t('eff.fewer', { min: minRuns, runs: a.runs }) : t('eff.missing') });
  }
  return { weights: W, minRuns, list: out.sort((x, y) => (y.score ?? -1) - (x.score ?? -1) || y.runs - x.runs),
    formula: t('eff.formula') };
}

// "Waiting for you": failed delegated tasks that still need a look. A failed task is NOT listed when
//  - the owner acknowledged it (manual.acks[task_id], action `ack`),
//  - it is older than 7 days (auto-hidden), or
//  - a LATER task of the SAME agent type finished successfully with the same description, or in the same session within 30 minutes after it.
export const FAILED_MAX_AGE_MS = 7 * 864e5, RETRY_WINDOW_MS = 30 * 60e3;
export function attention(m, now = Date.now()) {
  const acks = (m.manual && m.manual.acks) || {}; const tasks = m.tasks || [];
  const at = (t) => Date.parse(t.finished || t.created) || 0, created = (t) => Date.parse(t.created) || 0;
  const done = tasks.filter((t) => t.status === 'DONE');
  const failed = []; let hidden = 0;
  for (const t of tasks.filter((x) => x.status === 'FAILED')) {
    const superseded = done.some((u) => created(u) > created(t) && u.agent && u.agent === t.agent && ((u.description && u.description === t.description) || (u.session_id && u.session_id === t.session_id && created(u) - created(t) <= RETRY_WINDOW_MS)));
    if ((t.task_id && Object.hasOwn(acks, t.task_id)) || now - at(t) > FAILED_MAX_AGE_MS || superseded) { hidden++; continue; }
    failed.push({ task_id: t.task_id, description: t.description, agent: t.agent, project: t.project, created: t.created, finished: t.finished || null });
  }
  failed.sort((a, b) => (a.created < b.created ? 1 : -1));
  return { failed, hiddenFailed: hidden };
}

export function approvalsView(m) {
  const reqs = (m.manual.approvals || []).slice().reverse();
  const guard = m.approvals.map((e) => ({ ts: e.ts, kind: e.type === 'approval.denied' ? 'deny' : 'ask', tool: e.meta?.tool, reason: e.meta?.reason, agent: e.agent_type || 'ceo', project: e.project, session_id: e.session_id })).reverse();
  return { pending: reqs.filter((a) => a.status === 'PENDING').length, requests: reqs, guard,
    note: t('appr.note') };
}

// ---- Automatic tasks from the activity log (independent of whether the CEO recorded an item) ----
// Task = your prompt in a session -> end of the response (turn.completed), or the next prompt / end of session.
// Delivery time, agents and tokens are MEASURED/DERIVED from events; the level is only a DERIVED estimate from the agent count.
// The baseline (effort without AI) is entered by the owner (MANUAL) in the GUI or via house.mjs baseline <auto-id> <min>.
export function autoTasks(m, rawEvents) {
  const ev = rawEvents || loadEvents({ days: m.days });
  const bySess = new Map();
  for (const e of ev) { if (!e.session_id) continue; (bySess.get(e.session_id) || bySess.set(e.session_id, []).get(e.session_id)).push(e); }
  const out = [];
  for (const [sid, list] of bySess) {
    let cur = null, lastTurn = null;
    const close = (endTs, reason) => { if (!cur) return; cur.finished = endTs; cur.end = reason; out.push(cur); cur = null; };
    for (const e of list) {
      if (e.type === 'prompt.submitted') {
        if (cur) close(e.ts, 'next-prompt');
        cur = { id: `auto:${sid.slice(0, 8)}:${e.ts}`, session_id: sid, project: e.project, started: e.ts, finished: null, end: null,
          think_ms: lastTurn ? Math.min(Date.parse(e.ts) - lastTurn, 10 * 60e3) : null, chars: e.meta?.chars ?? null,
          agents: [], usage: zeroU(), usd: 0, usdKnown: true, tests: { passed: 0, failed: 0 }, graph: 0, approvals: 0 };
      } else if (cur) {
        if (e.type === 'agent.started') cur.agents.push(e.agent_type || 'unknown');
        else if (e.type === 'model.usage') { addU(cur.usage, e.usage || {}); const usd = apiEquivalentUsd(e.model, e.usage || {}); if (usd == null) cur.usdKnown = false; else cur.usd += usd; }
        else if (e.type === 'test.completed') cur.tests[e.status === 'passed' ? 'passed' : 'failed']++;
        else if (e.type === 'graph.query') cur.graph++;
        else if (e.type === 'approval.requested') cur.approvals++;
        else if (e.type === 'turn.completed') { lastTurn = Date.parse(e.ts); close(e.ts, 'turn'); }
        else if (e.type === 'session.completed') close(e.ts, 'session-end');
      }
      if (e.type === 'turn.completed') lastTurn = Date.parse(e.ts);
    }
    if (cur) out.push(cur); // still running
  }
  const base = m.manual.baselines || {};
  for (const t of out) {
    t.elapsed_ms = t.finished ? Date.parse(t.finished) - Date.parse(t.started) : null;
    t.level = t.agents.length >= 3 ? 'L3' : t.agents.length >= 1 ? 'L2' : 'L0/L1'; t.levelQ = 'DERIVED';
    const b = base[t.id]; t.baseline_ms = b ? b.minutes * 60e3 : null; t.baselineQ = b ? 'MANUAL' : 'UNAVAILABLE';
    const review = (m.manual.baselines[t.id] && m.manual.baselines[t.id].reviewMin) ? m.manual.baselines[t.id].reviewMin * 60e3 : 0;
    t.human_ms = (t.think_ms || 0) + review; t.humanQ = review ? 'MANUAL+DERIVED' : 'DERIVED';
    t.saved_ms = t.baseline_ms != null && t.elapsed_ms != null ? t.baseline_ms - t.human_ms : null; // human time = prompt preparation (DERIVED) + result review (MANUAL, if entered)
    t.savedQ = t.saved_ms == null ? 'UNAVAILABLE' : 'ESTIMATED';
    t.status = t.finished ? 'DONE' : 'RUNNING';
  }
  return out.sort((a, b) => (a.started < b.started ? 1 : -1));
}

// Parallel instances (owner backlog): RUNNING runs grouped per agent type (across sessions / chats and parallel subagents).
// Oldest run first (stable: then agent_id); at most `cap` ids per type are listed, the rest is counted in `more` (the UI shows "+N more").
export const MAX_INSTANCES = 12;
export function groupRunning(runs, cap = MAX_INSTANCES) {
  const by = new Map();
  for (const r of runs || []) { if (!r || r.status !== 'RUNNING' || typeof r.agent_type !== 'string' || !r.agent_type) continue; if (!by.has(r.agent_type)) by.set(r.agent_type, []); by.get(r.agent_type).push(r); }
  const key = (r) => (Date.parse(r.started) || 0);
  return [...by].map(([agent_type, l]) => {
    l.sort((a, b) => key(a) - key(b) || String(a.agent_id).localeCompare(String(b.agent_id)));
    return { agent_type, total: l.length, ids: l.slice(0, cap).map((r) => r.agent_id), more: Math.max(0, l.length - cap), sessions: new Set(l.map((r) => r.session_id)).size, projects: new Set(l.map((r) => r.project).filter(Boolean)).size };
  }).sort((a, b) => b.total - a.total || a.agent_type.localeCompare(b.agent_type));
}

// Live patch 007: `house.mjs agents --prune-stale`. For every STALE run with staleLevel 'lost' (idle >= 2 x staleAgentMinutes, 60 min by default) appends ONE agent.completed (status 'interrupted', source 'reconcile', DERIVED) and
// removes that run's state/agent-<id>.json (also leftovers of runs that are already INTERRUPTED). Events are never deleted or rewritten. Idempotent:
// an interrupted run is no longer STALE, and the event id is deterministic (a concurrent second run is deduplicated on read).
export function pruneStaleAgents({ now = Date.now(), days = 30, emit, m } = {}) {
  const model = m || build({ days, now });
  const stDir = join(ROOT, 'state'); const marked = []; let stateRemoved = 0;
  const rmState = (id) => { if (!/^[A-Za-z0-9_.-]{1,80}$/.test(String(id || ''))) return; try { unlinkSync(join(stDir, 'agent-' + id + '.json')); stateRemoved++; } catch { /* none */ } };
  for (const r of model.runs) {
    if (!r.agent_id) continue;
    if (r.status === 'INTERRUPTED') { rmState(r.agent_id); continue; }
    if (r.status !== 'STALE' || r.staleLevel !== 'lost') continue; // quiet (< 2x staleAgentMinutes) runs are only displayed, never interrupted
    if (typeof emit === 'function') {
      emit({ type: 'agent.completed', status: 'interrupted', source: 'reconcile', quality: 'DERIVED', session_id: r.session_id, project: r.project, agent_id: r.agent_id, agent_type: r.agent_type,
        task_id: r.task_id, duration_ms: r.duration_ms ?? undefined, last_activity: r.lastActivity, meta: { reason: r.staleReason },
        id: createHash('sha1').update(['reconcile', r.agent_id, r.started].join('|')).digest('hex').slice(0, 16) });
    }
    rmState(r.agent_id); marked.push({ agent_id: r.agent_id, agent_type: r.agent_type, project: r.project, started: r.started, lastActivity: r.lastActivity });
  }
  return { marked: marked.length, stateRemoved, runs: marked };
}
