#!/usr/bin/env node
// AI Software House - local activity log collector (async command hook). Writes normalized events to
// ~/.claude/ai-house/events/YYYY-MM.jsonl. Stores metadata only: never prompt text, file contents or tool outputs.
// Nothing leaves the machine.
import { readFileSync, writeFileSync, mkdirSync, openSync, readSync, closeSync, statSync, unlinkSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, basename, resolve } from 'node:path';
import { readStdin, emit, heartbeat, loadConfig, projectOf, projectSettings, sanitize, readJson, STATE_DIR, eventId } from './lib.mjs';

const GRAPHIFY_RE = /(?:^|[\s;&|(])(?:\S*[\\/])?graphify(?:\.exe|\.cmd)?\s+(query|path|explain|affected|update|god-nodes|cycles|check-update|section|cluster-only)\b/;
// test runners (Extension 4 adds the platform ones: Gradle, .NET, Xcode, SwiftPM, Cargo). `(?:\b|^)` lets a path-led runner such as ./gradlew match at index 0.
const TEST_RE = /(?:\b|^)(npm (?:run )?test|node --test|npx (?:playwright|vitest|jest)|pytest|gulp test|npx tsc --noEmit|npm run (?:typecheck|lint|test:\S+)|(?:\.?[\\/])?gradlew(?:\.bat)? (?:[\w:.-]+ )*?(?:[\w.-]*:)*(?:test|testDebugUnitTest)\b|gradle (?:[\w:.-]+ )*?(?:[\w.-]*:)*(?:test|testDebugUnitTest)\b|dotnet test\b|xcodebuild (?:\S+ )*?test\b|swift test\b|cargo test\b)/;
// attestation (plan 2.3): only these mutating house.mjs subcommands are attested; reading commands never are
const ATTEST_SUB = /^(?:gate set|exec (?:start|run)|preview add|product lock|design (?:assess|handoff|finding (?:add|resolve)))$/; // Extension 5: design assess|handoff and design finding add|resolve (three words)
const RECORD_RE = /^RECORD (\S{1,80}) ([0-9a-f]{32,64})\s*$/gm;
const AGENT_TOOLS = new Set(['Agent', 'Task']);

const p = await readStdin();
const cfg = loadConfig();
const proj = projectOf(p.cwd || process.cwd(), cfg);
if (!cfg.activityLog || process.env.AI_HOUSE_TELEMETRY === '0' || projectSettings(proj.root).activityLog === false) process.exit(0);

const base = {
  session_id: p.session_id, project: proj.key, agent_id: p.agent_id, agent_type: p.agent_type,
  source: 'hook:' + p.hook_event_name, quality: 'MEASURED',
};

// ---- helpers: state on disk (small files keyed by ID, safe for parallel hooks) ----
const stFile = (k) => join(STATE_DIR, k.replace(/[^A-Za-z0-9_.-]/g, '_') + '.json');
const stGet = (k) => readJson(stFile(k), null);
const stSet = (k, v) => { try { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(stFile(k), JSON.stringify(v)); } catch { /* silent */ } };
const stDel = (k) => { try { unlinkSync(stFile(k)); } catch { /* silent */ } };

// Sum usage from the JSONL transcript starting at an offset; deduplicated by message.id (one response = several lines).
function usageFrom(file, offset = 0, seen = [], main = false) {
  const out = {}; const ids = new Set(seen);
  let size = 0;
  try { size = statSync(file).size; } catch { return { byModel: out, offset, seen }; }
  if (size <= offset) return { byModel: out, offset: size < offset ? 0 : offset, seen };
  const fd = openSync(file, 'r');
  const buf = Buffer.alloc(size - offset);
  readSync(fd, buf, 0, buf.length, offset); closeSync(fd);
  const text = buf.toString('utf8');
  const lastNl = text.lastIndexOf('\n');
  const usable = lastNl >= 0 ? text.slice(0, lastNl) : '';
  for (const line of usable.split('\n')) {
    if (!line.includes('"usage"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const m = o.message; if (!m?.usage || (main && o.isSidechain)) continue;
    const id = m.id || o.requestId || o.uuid;
    if (id && ids.has(id)) continue; if (id) ids.add(id);
    const model = m.model || 'unknown'; if (model === '<synthetic>') continue;
    const t = (out[model] ||= { input: 0, output: 0, cache_read: 0, cache_creation: 0, thinking: 0, requests: 0 });
    t.input += m.usage.input_tokens || 0; t.output += m.usage.output_tokens || 0;
    t.cache_read += m.usage.cache_read_input_tokens || 0; t.cache_creation += m.usage.cache_creation_input_tokens || 0;
    t.thinking += m.usage.output_tokens_details?.thinking_tokens || 0;
    t.requests += 1;
  }
  return { byModel: out, offset: offset + Buffer.byteLength(usable) + (lastNl >= 0 ? 1 : 0), seen: [...ids].slice(-200) };
}

function emitUsage(byModel, extra) {
  for (const [model, u] of Object.entries(byModel)) {
    if (!u.requests) continue;
    emit({ ...base, ...extra, type: 'model.usage', model, usage: { ...u, total: u.input + u.output + u.cache_read + u.cache_creation } /* thinking is part of output */,
      source: 'transcript', quality: 'MEASURED', id: eventId(['usage', extra.scope, p.session_id, extra.agent_id, model, extra.offset_to]) });
  }
}

// ---- attestation (Extension 4, plan 2.3) ----
// Accident / casual-tamper friction, NOT proof: a program written to forge events can still do it (see the threat model in the plan, section 0).
// Who really ran a mutating house.mjs command: the CLI prints "RECORD <recId> <nonce>" and stores sha256(nonce); this hook (PostToolUse, Bash) sees the
// real tool output and emits factory.attested {recId, nonceHash, agent_type, agent_id, session_id, tool_use_id, shadowed}. The nonce itself is never logged.
// Only ONE simple command counts (no ; & | < > backtick $( ( ) newline outside single quotes, so a house.mjs call cannot be wrapped in a script that prints a
// fake RECORD line); a trailing "2>&1" is allowed. The program must be house.mjs / aih (optionally run as "node <path>/house.mjs").
function simpleTokens(command) {
  const c = String(command || '').trim().replace(/\s+2>&1$/, '');
  if (!c || c.length > 4000) return null;
  const toks = []; let cur = null; let q = null;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (q === "'") { if (ch === "'") q = null; else cur += ch; continue; }
    if (q === '"') { if (ch === '"') q = null; else if (ch === '`' || (ch === '$' && c[i + 1] === '(')) return null; else cur += ch; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur = cur ?? ''; continue; }
    if (/[\n\r;&|`<>(){}]/.test(ch) || (ch === '$' && c[i + 1] === '(')) return null;
    if (/\s/.test(ch)) { if (cur !== null) { toks.push(cur); cur = null; } continue; }
    cur = (cur ?? '') + ch;
  }
  if (q) return null;
  if (cur !== null) toks.push(cur);
  return toks;
}
function attestedSubcommand(command) {
  const toks = simpleTokens(command); if (!toks) return null;
  const bn = (x) => String(x).replace(/^.*[\\/]/, '').toLowerCase();
  let i = 0; while (i < toks.length && /^[A-Za-z_]\w*=/.test(toks[i])) i++;
  if (/^(node|nodejs)(\.exe)?$/.test(bn(toks[i] || ''))) i++;
  const prog = bn(toks[i] || '');
  if (!(prog === 'house.mjs' || /^aih(\.cmd|\.ps1|\.mjs)?$/.test(prog))) return null;
  let sub = (toks[i + 1] || '') + ' ' + (toks[i + 2] || '');
  if (toks[i + 1] === 'design' && toks[i + 2] === 'finding') sub += ' ' + (toks[i + 3] || '');
  return ATTEST_SUB.test(sub.trim()) ? sub.trim() : null;
}
const outText = (r) => (typeof r === 'string' ? r : [r?.stdout, r?.output].filter((x) => typeof x === 'string').join('\n'));
const gitRoot = (dir) => { let d = resolve(dir); for (let i = 0; i < 40; i++) { if (existsSync(join(d, '.git'))) return d; const par = dirname(d); if (par === d) return null; d = par; } return null; };
// a project-level agent file with the same name as the running agent type may have replaced the shipped one: the attestation is then marked shadowed
function isShadowed(agentType, cwd) {
  if (!agentType) return false;
  if (!/^[A-Za-z0-9][\w.-]{0,80}$/.test(agentType)) return true; // odd names are treated as shadowed
  // Claude Code identifies a subagent by its frontmatter `name:`, not by the file name: scan every *.md (recursive, capped) in <cwd> and <gitRoot> .claude/agents
  try {
    const roots = new Set([resolve(cwd)]); const g = gitRoot(cwd); if (g) roots.add(g);
    let files = 0;
    const walk = (dir, depth) => {
      if (depth > 4) return true;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (++files > 300) return true; // cap reached: unknown -> treated as shadowed
        const f = join(dir, e.name);
        if (e.isDirectory()) { if (walk(f, depth + 1)) return true; continue; }
        if (!/\.md$/i.test(e.name)) continue;
        if (statSync(f).size > 65536) return true;
        const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(f, 'utf8'));
        const nm = fm && /^name:\s*["']?([^"'\r\n#]+?)["']?\s*$/m.exec(fm[1]);
        if (!nm) { if (e.name.replace(/\.md$/i, '') === agentType) return true; continue; }
        if (nm[1].trim() === agentType) return true;
      }
      return false;
    };
    for (const r of roots) { const d = join(r, '.claude', 'agents'); if (existsSync(d) && walk(d, 0)) return true; }
    return false;
  } catch { return true; } // parse / read error: shadowed
}
function attest(command) {
  const sub = attestedSubcommand(command); if (!sub) return;
  const text = outText(p.tool_response); let m = null; let last = null;
  RECORD_RE.lastIndex = 0; while ((m = RECORD_RE.exec(text))) last = m;
  if (!last) return;
  emit({ ...base, type: 'factory.attested', tool_use_id: p.tool_use_id, recId: last[1], nonceHash: createHash('sha256').update(last[2]).digest('hex'),
    shadowed: isShadowed(p.agent_type, p.cwd || process.cwd()), meta: { command: sub }, quality: 'MEASURED' });
}

const ev = p.hook_event_name;
const ti = p.tool_input || {};
const now = Date.now();

try {
  switch (ev) {
    case 'UserPromptSubmit':
      emit({ ...base, type: 'prompt.submitted', meta: { chars: (p.prompt || '').length } });
      break;

    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const pre = ev === 'PreToolUse', ok = ev === 'PostToolUse';
      const tid = p.tool_use_id;
      if (AGENT_TOOLS.has(p.tool_name)) {
        const subagent = ti.subagent_type || 'general-purpose';
        if (pre) {
          stSet('tool-' + tid, { t: now });
          emit({ ...base, type: 'task.assigned', tool_use_id: tid, task_id: tid,
            meta: { subagent, description: sanitize(ti.description, 80), model_requested: ti.model, background: !!ti.run_in_background, isolation: ti.isolation } });
          if (subagent === 'cto-advisor') emit({ ...base, type: 'escalation.requested', tool_use_id: tid, task_id: tid, model: ti.model || cfg.advisorModel || cfg.tierModels?.top || undefined /* the real model is on task.completed (resolvedModel) */, meta: { description: sanitize(ti.description, 80) } });
        } else {
          const r = p.tool_response || {};
          const st = stGet('tool-' + tid); stDel('tool-' + tid);
          emit({ ...base, type: ok ? 'task.completed' : 'task.failed', tool_use_id: tid, task_id: tid,
            duration_ms: st ? now - st.t : undefined, model: r.resolvedModel,
            meta: { subagent, background: !!ti.run_in_background, last_request_total_tokens: r.totalTokens } });
        }
      } else if (p.tool_name === 'Skill') {
        if (pre) emit({ ...base, type: 'skill.invoked', tool_use_id: tid, meta: { skill: sanitize(ti.skill || ti.command, 60) } });
      } else if (p.tool_name === 'Bash') {
        const cmd = String(ti.command || '');
        if (ok) attest(cmd);
        // only really executed commands: no heredocs, the segment must start with a graphify / test command
        const segs = cmd.includes('<<') ? [] : cmd.split(/\n|&&|\|\||;|\|/).map((x) => x.trim().replace(/^(\w+=\S+\s+)+/, ''));
        const g = segs.map((x) => /^(?:\S*[\\/])?graphify(?:\.exe|\.cmd)?\s+/.test(x) && GRAPHIFY_RE.exec(' ' + x)).find(Boolean);
        const t = !g && segs.map((x) => { const r = TEST_RE.exec(x); return r && r.index === 0 ? r : null; }).find(Boolean);
        if (!g && !t) break;
        if (pre) { stSet('tool-' + tid, { t: now }); break; }
        const st = stGet('tool-' + tid); stDel('tool-' + tid);
        const dur = st ? now - st.t : undefined;
        if (g) emit({ ...base, type: g[1] === 'update' || g[1] === 'cluster-only' ? 'graph.updated' : 'graph.query', tool_use_id: tid, status: ok ? 'ok' : 'failed', duration_ms: dur, meta: { command: g[1] } });
        else emit({ ...base, type: 'test.completed', tool_use_id: tid, status: ok ? 'passed' : 'failed', duration_ms: dur, meta: { runner: t[1].slice(0, 40), executed: true } });
      } else if (pre && /^(Read|Grep|Glob)$/.test(p.tool_name)) {
        // context read counter (no paths) - to detect excessive reading
        const k = 'reads-' + p.session_id + (p.agent_id ? '-' + p.agent_id : '');
        const s = stGet(k) || { n: 0 }; s.n++; stSet(k, s);
      }
      break;
    }

    case 'SubagentStart':
      stSet('agent-' + p.agent_id, { t: now, type: p.agent_type });
      emit({ ...base, type: 'agent.started', status: 'RUNNING' });
      break;

    case 'SubagentStop': {
      const st = stGet('agent-' + p.agent_id); stDel('agent-' + p.agent_id);
      const tp = p.agent_transcript_path;
      const meta = tp ? readJson(tp.replace(/\.jsonl$/, '.meta.json'), {}) : {};
      const reads = stGet('reads-' + p.session_id + '-' + p.agent_id); stDel('reads-' + p.session_id + '-' + p.agent_id);
      emit({ ...base, type: 'agent.completed', status: 'COMPLETED', duration_ms: st ? now - st.t : undefined,
        tool_use_id: meta.toolUseId, task_id: meta.toolUseId, model: meta.pickedEffortModel || meta.model,
        meta: { description: sanitize(meta.description, 80), background: meta.requestShape === 'background', spawn_depth: meta.spawnDepth, reads: reads?.n } });
      if (tp) { const u = usageFrom(tp); emitUsage(u.byModel, { scope: 'agent', agent_id: p.agent_id, agent_type: p.agent_type, task_id: meta.toolUseId, offset_to: u.offset }); }
      break;
    }

    case 'Stop':
    case 'SessionEnd':
    case 'PreCompact': {
      // token increment of the main session since the last reading
      if (p.transcript_path && !p.agent_id) {
        const k = 'sess-' + p.session_id;
        const s = stGet(k) || { offset: 0, seen: [] };
        const u = usageFrom(p.transcript_path, s.offset, s.seen, true);
        emitUsage(u.byModel, { scope: 'main', offset_to: u.offset });
        stSet(k, { offset: u.offset, seen: u.seen, at: now });
      }
      if (ev === 'Stop') emit({ ...base, type: 'turn.completed' });
      if (ev === 'PreCompact') emit({ ...base, type: 'context.compacted', meta: { trigger: p.trigger } });
      if (ev === 'SessionEnd') {
        const reads = stGet('reads-' + p.session_id); stDel('reads-' + p.session_id);
        emit({ ...base, type: 'session.completed', status: 'COMPLETED', meta: { reason: p.reason, reads: reads?.n } });
      }
      break;
    }

    case 'StopFailure':
      emit({ ...base, type: 'session.error', status: 'FAILED', meta: { error: sanitize(p.error_type || p.error, 60) } });
      break;

    case 'TaskCreated':
    case 'TaskCompleted':
      emit({ ...base, type: ev === 'TaskCreated' ? 'task.created' : 'task.completed', task_id: p.task_id,
        meta: { subject: sanitize(p.task_subject, 80), teammate: p.teammate_name, kind: 'todo' } });
      break;

    case 'PermissionRequest':
      emit({ ...base, type: 'approval.requested', meta: { tool: p.tool_name } });
      break;
  }
  heartbeat('telemetry');
} catch { /* silent */ }
