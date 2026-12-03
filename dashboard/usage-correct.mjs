// Mission Control v2 - telemetry read-time corrections (WP-C). Pure, no imports, idempotent.
//
//   correctModel(m, rawEvents, A) -> m        (m = A.build() output, rawEvents = A.loadEvents({ days }), A = the analytics module)
//
// Uses only exports that the LIVE analytics library also has: A.apiEquivalentUsd, A.family, A.localDay (loadEvents is called by the caller).
// If m.corrections already exists nothing is done (a future analytics.mjs that corrects by itself is respected; a second call is a no-op).
// It rebuilds m.usage from the raw model.usage events and recomputes usage/usd/usdKnown of m.sessions, m.runs, m.tasks FROM SCRATCH.
//
// Rules (events written by the hooks before patch 006 have none of the new fields; both shapes are handled):
//  F1b  An agent is counted once: latest cumulative group + deltas. A cumulative snapshot of an agent is a GROUP of events (one per model/usage_day)
//       sharing the same offset_to (inside the winning group, events without usage_mode are dropped when any event has one). Events without usage_mode (pre-patch) are cumulative. total(agent) = events of the cumulative group with the
//       highest offset_to + usage_mode:'delta' events with offset_from >= that offset_to. Everything else is `superseded` and dropped from m.usage.
//       Cumulative events without any offset_to (should not exist) fall back to: per (agent, model) the one with most requests, newest ts.
//  F2b  day = e.usage_day (YYYY-MM-DD) || localDay(e.ts). quality 'BACKFILL' when e.backfill === true, or (old event, no usage_day) a main-scope event of a
//       session that has no prompt.submitted and no session.started in the LOADED window (depends on the `days` window of rawEvents; a prompt older than the window is not seen). BACKFILL stays in session/run/task totals (real tokens) and in
//       by-family/model/agent/project/session sums, but is NOT in "today", "7 days" or the byDay series (agents-api filters on quality).
//  F4   per record and per total: fresh = input + output + cache_creation, cacheRead = cache_read, processed = total (input+output+cache_read+cache_creation).
//  F5b  run.model = the model with most requests in the run's corrected usage (modelSource 'usage'); else the model of task.completed of its task
//       ('task'); else the recorded one ('completed'). run.modelRecorded = what agent.completed wrote. Same for tasks (modelRecorded, modelSource).
//
// API shape (additive; see agents-api.mjs): usage records get fresh/cacheRead/quality; m.corrections = { version:1, superseded, backfillEvents, backfillTokens,
// modelFixed }; m.backfill = { total, fresh, sessions:[{ key, total, firstTs }] }; runs/tasks get modelRecorded/modelSource. No server text is added (D4).

const KEYS = ['input', 'output', 'cache_read', 'cache_creation', 'thinking', 'requests', 'total'];
const zeroU = () => ({ input: 0, output: 0, cache_read: 0, cache_creation: 0, thinking: 0, requests: 0, total: 0 });
const addU = (a, u) => { for (const k of KEYS) a[k] += u[k] || 0; return a; };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const freshOf = (u) => (u.input || 0) + (u.output || 0) + (u.cache_creation || 0);

function normUsage(raw) {
  const u = zeroU(); const src = raw && typeof raw === 'object' ? raw : {};
  for (const k of KEYS) u[k] = num(src[k]);
  if (!(u.total > 0)) u.total = u.input + u.output + u.cache_read + u.cache_creation;
  return u;
}

export function correctModel(m, rawEvents, A) {
  if (!m || m.corrections) return m;
  const ev = Array.isArray(rawEvents) ? rawEvents : [];
  const family = A && A.family ? A.family : (x) => x || 'N/A';
  const localDay = A && A.localDay ? A.localDay : (d) => new Date(d).toISOString().slice(0, 10);
  const usdOf = A && A.apiEquivalentUsd ? A.apiEquivalentUsd : () => null;

  // ---- index raw events (dedup by id again: cheap and keeps the function idempotent on any input) ----
  const seen = new Set(); const usageEv = []; const lively = new Set(); const taskModel = new Map();
  for (const e of ev) {
    if (!e || typeof e !== 'object') continue;
    if (e.id) { if (seen.has(e.id)) continue; seen.add(e.id); }
    if (e.type === 'model.usage') usageEv.push(e);
    else if ((e.type === 'prompt.submitted' || e.type === 'session.started') && e.session_id) lively.add(e.session_id);
    else if (e.type === 'task.completed' && e.task_id && e.model) taskModel.set(e.task_id, e.model);
  }
  usageEv.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));

  // ---- F1b: which agent events count ----
  const byAgent = new Map();
  usageEv.forEach((e, i) => { if (e.scope === 'agent' && e.agent_id) { if (!byAgent.has(e.agent_id)) byAgent.set(e.agent_id, []); byAgent.get(e.agent_id).push(i); } });
  const dropped = new Set();
  for (const idxs of byAgent.values()) {
    const cum = idxs.filter((i) => usageEv[i].usage_mode !== 'delta');
    const withOff = cum.filter((i) => isNum(usageEv[i].offset_to));
    let cumOff = null;
    if (withOff.length) {
      cumOff = Math.max(...withOff.map((i) => usageEv[i].offset_to));
      for (const i of cum) if (!isNum(usageEv[i].offset_to) || usageEv[i].offset_to !== cumOff) dropped.add(i);
      // pre- and post-patch snapshots with the same offset_to: the patch-006 group (has usage_mode) wins, the mode-less pre-patch events are a duplicate
      const grp = cum.filter((i) => usageEv[i].offset_to === cumOff);
      if (grp.some((i) => usageEv[i].usage_mode)) for (const i of grp) if (!usageEv[i].usage_mode) dropped.add(i);
    } else if (cum.length) {
      const best = new Map(); // per (model, usage_day): most requests, newest ts
      for (const i of cum) { const e = usageEv[i]; const k = (e.model || '') + '|' + (e.usage_day || '-'); const b = best.get(k); const r = num(e.usage && e.usage.requests); if (!b || r > b.r || (r === b.r && e.ts >= usageEv[b.i].ts)) best.set(k, { i, r }); }
      const keep = new Set([...best.values()].map((b) => b.i));
      for (const i of cum) if (!keep.has(i)) dropped.add(i);
    }
    if (cumOff != null) for (const i of idxs) { const e = usageEv[i]; if (e.usage_mode === 'delta' && isNum(e.offset_from) && e.offset_from < cumOff) dropped.add(i); }
  }

  // ---- candidates -> corrected usage records ----
  const sessById = new Map((m.sessions || []).map((s) => [s.session_id, s]));
  const mainLabel = ((m.usage || []).find((r) => r.scope !== 'agent') || {}).agent || 'ceo (main session)'; // the live library localises this label; keep whatever build() produced
  const usage = []; let superseded = 0; let backfillEvents = 0; let backfillTokens = 0;
  const bfSess = new Map();
  usageEv.forEach((e, i) => {
    if (dropped.has(i)) { superseded++; return; }
    const u = normUsage(e.usage); const usd = usdOf(e.model, u);
    const hasDay = typeof e.usage_day === 'string' && DAY.test(e.usage_day);
    const day = hasDay ? e.usage_day : localDay(e.ts);
    const backfill = e.backfill === true || (!hasDay && e.backfill !== false && e.scope === 'main' && !!e.session_id && !lively.has(e.session_id));
    const s = sessById.get(e.session_id);
    const rec = { ts: e.ts, day, session_id: e.session_id, project: e.project, scope: e.scope, agent: e.scope === 'agent' ? (e.agent_type || 'unknown') : mainLabel, agent_id: e.agent_id, task_id: e.task_id, model: e.model, family: family(e.model),
      usage: u, usd, mode: (s && s.mode) || 'N/A', fresh: freshOf(u), cacheRead: u.cache_read, quality: backfill ? 'BACKFILL' : 'MEASURED' };
    usage.push(rec);
    if (backfill) {
      backfillEvents++; backfillTokens += u.total;
      const k = e.session_id || '-'; const b = bfSess.get(k) || { key: k, total: 0, fresh: 0, firstTs: e.first_ts || e.ts };
      b.total += u.total; b.fresh += rec.fresh; const t0 = e.first_ts || e.ts; if (t0 < b.firstTs) b.firstTs = t0; bfSess.set(k, b);
    }
  });

  // ---- recompute accumulators from scratch ----
  const reset = (o) => { o.usage = zeroU(); o.usd = 0; o.usdKnown = true; };
  const runById = new Map((m.runs || []).map((r) => [r.agent_id, r])); const taskById = new Map((m.tasks || []).map((t) => [t.task_id, t]));
  for (const o of [...(m.sessions || []), ...(m.runs || []), ...(m.tasks || [])]) reset(o);
  const runModels = new Map(); // agent_id -> model -> { requests, total }
  for (const rec of usage) {
    const acc = (o) => { addU(o.usage, rec.usage); if (rec.usd == null) o.usdKnown = false; else o.usd += rec.usd; };
    const s = sessById.get(rec.session_id); if (s) acc(s);
    const r = rec.agent_id && runById.get(rec.agent_id); if (r) acc(r);
    const t = rec.task_id && taskById.get(rec.task_id); if (t) acc(t);
    if (rec.scope === 'agent' && rec.agent_id && rec.model) { let mm = runModels.get(rec.agent_id); if (!mm) runModels.set(rec.agent_id, (mm = new Map())); const c = mm.get(rec.model) || { requests: 0, total: 0 }; c.requests += rec.usage.requests; c.total += rec.usage.total; mm.set(rec.model, c); }
  }

  // ---- F5b: model from the real usage ----
  let modelFixed = 0;
  for (const r of m.runs || []) {
    const rec0 = r.model || null; r.modelRecorded = rec0;
    const mm = runModels.get(r.agent_id);
    if (mm && mm.size) {
      const [best] = [...mm.entries()].sort((a, b) => (b[1].requests - a[1].requests) || (b[1].total - a[1].total) || (a[0] < b[0] ? -1 : 1))[0];
      if (rec0 && family(rec0) !== family(best)) modelFixed++;
      r.model = best; r.modelSource = 'usage';
    } else if (r.task_id && taskModel.has(r.task_id)) {
      const tm = taskModel.get(r.task_id);
      if (rec0 && family(rec0) !== family(tm)) modelFixed++;
      r.model = tm; r.modelSource = 'task';
    } else r.modelSource = rec0 ? 'completed' : null;
  }
  for (const t of m.tasks || []) {
    const rec0 = t.model || null; t.modelRecorded = rec0;
    const r = t.agent_id && runById.get(t.agent_id);
    if (r && r.modelSource === 'usage') { t.model = r.model; t.modelSource = 'usage'; }
    else if (taskModel.has(t.task_id)) { t.model = taskModel.get(t.task_id); t.modelSource = 'task'; }
    else t.modelSource = rec0 ? 'completed' : null;
  }

  m.usage = usage;
  m.backfill = { total: backfillTokens, fresh: [...bfSess.values()].reduce((a, b) => a + b.fresh, 0), sessions: [...bfSess.values()].sort((a, b) => b.total - a.total).map(({ key, total, firstTs }) => ({ key, total, firstTs })) };
  m.corrections = { version: 1, superseded, backfillEvents, backfillTokens, modelFixed };
  return m;
}

// totals helper for the API: { value (= fresh), fresh, cacheRead, processed } over a list of corrected usage records
export function tokenTotals(rows) {
  let fresh = 0, cacheRead = 0, processed = 0;
  for (const r of rows) { fresh += r.fresh != null ? r.fresh : freshOf(r.usage); cacheRead += r.usage.cache_read || 0; processed += r.usage.total || 0; }
  return { value: fresh, fresh, cacheRead, processed };
}
