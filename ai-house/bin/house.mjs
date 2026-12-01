#!/usr/bin/env node
// AI Software House CLI - deterministic overviews from the local activity log (no LLM, no network).
//   house.mjs status | report <tokens|cost|agents|efficiency|fable|time|score|improve> [--days N] | graph
//   house.mjs dashboard [--port N] [--no-open] [--demo]   start the standalone Control Center on 127.0.0.1 (--demo = synthetic, read-only)
//   house.mjs agent register <name> --dept <id> --level <n> [--reports-to <id>]
//   house.mjs fable-outcome <task_id> success|partial|fail [note] | baseline <task_id> <minutes> [source]
//   house.mjs benchmark add <json>      (result of a with/without Graphify comparison)
//   house.mjs item start "<title>" --level L2 --estimate 120     (CEO for L2+; session from CLAUDE_CODE_SESSION_ID)
//   house.mjs item done <id> success|partial|fail|cancelled [--attempts N] [--escalation "<why>"] | item list
//   house.mjs approval request <kind> "<title>" --reason ".." [--benefit ..] [--risks ..] [--scope ..] [--alternatives ..]
//   house.mjs approval get <id> | approval list
//   house.mjs mode ECO|BALANCED|MAX | rate <agent_run_id> 1-5 [note]
import { writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { build, telemetryStatus, usageBy, agentStats, subscription, graphStats, fableStats, improvements, timeSavings, effectiveness, approvalsView, config, manual, ROOT } from '../lib/analytics.mjs';
import * as M from '../lib/manage.mjs';
import { projectOf } from '../hooks/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const flag = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
const projectKey = (cwd) => projectOf(cwd).key;

const [cmd = 'status', sub, ...rest] = process.argv.slice(2);

if (cmd === 'dashboard') {
  const args = [join(here, '..', '..', 'dashboard', 'server.mjs')];
  // installed layout: <root>/ai-house/bin -> dashboard is shipped next to it in <root>/ai-house/dashboard
  const installed = join(here, '..', 'dashboard', 'server.mjs');
  const entry = existsSync(installed) ? installed : args[0];
  const pass = [entry]; const port = flag('port'); if (port) pass.push('--port', port); if (process.argv.includes('--no-open')) pass.push('--no-open'); if (process.argv.includes('--demo')) pass.push('--demo');
  const child = spawn(process.execPath, pass, { stdio: 'inherit', env: { ...process.env, AI_HOUSE_ROOT: ROOT } });
  child.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGINT', () => child.kill('SIGINT'));
  await new Promise(() => {});
}

const days = Number((process.argv.find((a) => a.startsWith('--days=')) || '').split('=')[1] || (process.argv.includes('--days') ? process.argv[process.argv.indexOf('--days') + 1] : 30));
const k = (n) => n == null ? 'N/A' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? Math.round(n / 1e3) + ' k' : String(n);
const usd = (n) => n == null ? 'N/A' : '$' + n.toFixed(2);
const min = (ms) => ms == null ? 'N/A' : ms < 60e3 ? Math.round(ms / 1e3) + ' s' : (ms / 60e3).toFixed(1) + ' min';
const saveManual = (m) => { const f = join(ROOT, 'manual.json'); writeFileSync(f + '.tmp', JSON.stringify(m, null, 2)); renameSync(f + '.tmp', f); };

const m = build({ days });
const out = [];
try {
if (cmd === 'status') {
  const t = telemetryStatus(m); const c = config(); const sub = subscription(m);
  const active = m.sessions.filter((s) => ['RUNNING', 'WAITING'].includes(s.status));
  const running = m.runs.filter((r) => r.status === 'RUNNING');
  out.push(`AI House · mode ${c.mode} · orchestration ${c.orchestration ? 'ON' : 'OFF'} · activity log ${t.status}${t.reason ? ' - ' + t.reason : ''}`);
  out.push(`Last event: ${t.lastEvent || '-'} · events (${days} d): ${t.events}`);
  out.push(`Active sessions: ${active.length} · running agents: ${running.length}${running.length ? ' (' + running.map((r) => r.agent_type).join(', ') + ')' : ''}`);
  out.push(`Subscription: ${sub.quality === 'MEASURED' ? `5 h ${sub.five_hour_pct}% · 7 days ${sub.seven_day_pct}% (MEASURED ${sub.at})` : 'UNAVAILABLE - ' + sub.reason}`);
  const g = graphStats(m); const stale = g.graphs.filter((x) => x.ageHours > 72);
  out.push(`Graphify: ${g.graphs.length} graphs, ${stale.length} older than 3 days · queries ${g.queries} · updates ${g.updates}`);
} else if (cmd === 'report') {
  const kind = sub || 'tokens';
  if (kind === 'tokens' || kind === 'cost') {
    out.push(`Tokens over ${days} days (MEASURED from transcripts; cost = API-equivalent at list price, DERIVED - NOT an invoice):`);
    for (const [title, key] of [['Model', 'family'], ['Agent', 'agent'], ['Project', 'project'], ['Mode', 'mode']]) {
      out.push(`\n${title}:`); for (const r of usageBy(m, key).slice(0, 12)) out.push(`  ${String(r.key).padEnd(34)} ${k(r.usage.total).padStart(8)}  (in ${k(r.usage.input)}, out ${k(r.usage.output)}, cache r ${k(r.usage.cache_read)}, w ${k(r.usage.cache_creation)}, thinking ${k(r.usage.thinking)})  ${r.usdKnown ? usd(r.usd) : usd(r.usd) + '*'}`);
    }
    const sub2 = subscription(m); out.push(`\nSubscription: ${sub2.quality === 'MEASURED' ? `5 h ${sub2.five_hour_pct}% / 7 d ${sub2.seven_day_pct}%` : 'UNAVAILABLE'} · Actually billed: UNAVAILABLE (flat fee) · Extra usage: UNAVAILABLE`);
  } else if (kind === 'agents' || kind === 'efficiency') {
    const { stats } = agentStats(m);
    out.push(`Agents over ${days} days (runs MEASURED, mean/median DERIVED; first-pass success UNAVAILABLE without attempt records):`);
    for (const a of Object.values(stats).sort((x, y) => y.runs - x.runs)) out.push(`  ${(a.id + (a.builtIn ? ' (built-in)' : '')).padEnd(38)} runs ${String(a.runs).padStart(3)} · done ${a.done} · running ${a.running} · unknown ${a.unknown} · median ${min(a.median_ms)} · tokens ${k(a.usage.total)} · per task ${k(a.tokensPerDone)} · ${usd(a.usd)}`);
  } else if (kind === 'fable') {
    const f = fableStats(m);
    out.push(`Fable over ${days} days: activations ${f.activations} (via escalation ${f.viaEscalation}, outside it ${f.unplanned}) · token share ${f.share == null ? 'N/A' : (f.share * 100).toFixed(1) + '%'} (DERIVED)`);
    for (const a of f.list.slice(0, 15)) out.push(`  ${a.started?.slice(0, 16) || '?'} ${a.agent} · ${a.project} · ${k(a.tokens)} · ${usd(a.usd)} · outcome: ${a.outcome?.result || 'not recorded (MANUAL)'}`);
  } else if (kind === 'time') {
    const ts = timeSavings(m); out.push(ts.totals.note); out.push(`Items: ${ts.totals.items} · with data: ${ts.totals.withData} · estimated saving: ${ts.totals.withData ? (ts.totals.saved_ms / 36e5).toFixed(1) + ' h (' + ts.totals.quality + ')' : 'UNAVAILABLE'}`);
    for (const x of ts.items.slice(0, 15)) out.push(`  ${x.id} ${x.level || '?'} ${x.title}: baseline ${x.baseline_ms ? Math.round(x.baseline_ms / 6e4) + ' min ' + x.baselineQ : 'N/A'} · human ${min(x.human_ms)} ${x.humanQ} · delivery ${min(x.elapsed_ms)} · agents ${min(x.agent_sum_ms)} (saved by parallelism ${min(x.parallel_saved_ms)})`);
  } else if (kind === 'score') {
    const e = effectiveness(m); out.push('Effectiveness score - ' + e.formula); out.push('Weights: ' + JSON.stringify(e.weights));
    for (const x of e.list) out.push(`  ${x.agent.padEnd(30)} ${x.score == null ? 'insufficient data (' + x.why + ')' : x.score + ' / 100'} · runs ${x.runs}`);
  } else if (kind === 'improve') {
    const r = improvements(m); out.push(`Recommendations (${days} days) - suggestions only, nothing changes automatically:`); for (const x of r) out.push('  - ' + x.text); if (!r.length) out.push('  Not enough data yet.');
  }
} else if (cmd === 'graph') {
  const g = graphStats(m);
  out.push(`Graphify queries ${g.queries} (failed ${g.failed}, median ${min(g.median_ms)}) · updates ${g.updates} - MEASURED from hooks since installation`);
  for (const x of g.graphs) out.push(`  ${x.project.padEnd(36)} nodes ${String(x.nodes).padStart(5)} · edges ${String(x.edges).padStart(5)} · files ${x.files ?? 'N/A'} · age ${x.ageHours} h${x.ageHours > 72 ? ' (stale)' : ''}`);
} else if (cmd === 'agent' && sub === 'register') {
  const [name] = rest;
  const r = M.registerAgent(name, { dept: flag('dept'), level: flag('level') || 3, reportsTo: flag('reports-to') || 'solution-architect' }, 'cli');
  out.push(`Registered ${r.name} in ${r.file} (department ${r.dept}, level ${r.level}).`);
} else if (cmd === 'fable-outcome' || cmd === 'baseline') {
  const man = manual(); const [id, val, ...note] = [sub, ...rest];
  if (!id || !val) { console.error('missing task_id or value'); process.exit(2); }
  if (cmd === 'fable-outcome') man.outcomes[id] = { result: val, note: note.join(' '), at: new Date().toISOString(), quality: 'MANUAL' };
  else man.baselines[id] = { minutes: Number(val), source: note.join(' ') || 'manual', at: new Date().toISOString(), quality: 'MANUAL' };
  saveManual(man); out.push('Written to manual.json.');
} else if (cmd === 'benchmark' && sub === 'add') {
  const man = manual(); man.benchmarks.push({ ...JSON.parse(rest.join(' ')), at: new Date().toISOString() }); saveManual(man); out.push('Benchmark recorded.');
} else if (cmd === 'item') {
  if (sub === 'start') {
    const it = M.itemStart({ title: rest.filter((x, i) => !x.startsWith('--') && !(rest[i - 1] || '').startsWith('--')).join(' '), level: flag('level'), estimateMin: flag('estimate'), estimateSource: flag('source') || 'ai', project: projectKey(process.cwd()), session_id: process.env.CLAUDE_CODE_SESSION_ID });
    out.push(it.id);
  } else if (sub === 'done') { const [iid, result] = rest; M.itemUpdate(iid, { result, attempts: flag('attempts'), escalation: flag('escalation') }, 'ceo'); out.push('OK ' + iid); }
  else if (sub === 'list') { for (const x of timeSavings(m).items.slice(0, 20)) out.push(`${x.id} ${x.level || '?'} ${x.result || 'running'} · ${x.title} · baseline ${x.baseline_ms ? Math.round(x.baseline_ms / 60e3) + ' min (' + x.baselineQ + ')' : 'N/A'} · delivery ${min(x.elapsed_ms)}`); }
} else if (cmd === 'approval') {
  if (sub === 'request') { const [kind, ...t] = rest; const a = M.approvalRequest({ kind, title: t.filter((x, i) => !x.startsWith('--') && !(t[i - 1] || '').startsWith('--')).join(' '), reason: flag('reason'), benefit: flag('benefit'), risks: flag('risks'), scope: flag('scope'), alternatives: flag('alternatives'), project: projectKey(process.cwd()), session_id: process.env.CLAUDE_CODE_SESSION_ID }); out.push(`${a.id} PENDING - the owner decides in the Control Center (house.mjs dashboard) -> Approvals, or directly in the chat.`); }
  else if (sub === 'get') { const a = manual().approvals.find((x) => x.id === rest[0]); out.push(a ? `${a.id} ${a.status}${a.decisionNote ? ' - ' + a.decisionNote : ''}` : 'does not exist'); }
  else { const v = approvalsView(m); out.push(`Pending: ${v.pending}`); for (const a of v.requests.slice(0, 15)) out.push(`  ${a.id} ${a.status} ${a.kind} · ${a.title}`); }
} else if (cmd === 'mode') { const c = M.setConfig({ mode: sub }, 'ceo'); out.push('Mode: ' + c.mode + ' (applies immediately in this conversation, new sessions load it on start)'); }
else if (cmd === 'rate') { M.setRating(sub, rest[0], rest.slice(1).join(' ')); out.push('Rating recorded.'); }
else { out.push('Unknown command. See the header of this file.'); }
} catch (e) { console.error('Error: ' + (e && e.message || e)); process.exit(1); }
console.log(out.join('\n'));
