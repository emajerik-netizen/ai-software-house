#!/usr/bin/env node
// AI Software House CLI - deterministic overviews from the local activity log (no LLM, no network).
//   house.mjs status | report <tokens|cost|agents|efficiency|fable|time|score|improve> [--days N] | graph
//   house.mjs dashboard [--port N] [--no-open] [--demo]   start the standalone Control Center on 127.0.0.1 (--demo = synthetic, read-only)
//   house.mjs dashboard --background | --stop | --status   detach (pid file in state/), stop it, or show whether it runs
//   house.mjs agent register <name> --dept <id> --level <n> [--reports-to <id>] [--tier top|senior|standard|light]
//   house.mjs fable-outcome <task_id> success|partial|fail [note] | baseline <task_id> <minutes> [source]
//   house.mjs benchmark add <json>      (result of a with/without Graphify comparison)
//   house.mjs item start "<title>" --level L2 --estimate 120     (CEO for L2+; session from CLAUDE_CODE_SESSION_ID)
//   house.mjs item done <id> success|partial|fail|cancelled [--attempts N] [--escalation "<why>"] | item list
//   house.mjs approval request <kind> "<title>" --reason ".." [--benefit ..] [--risks ..] [--scope ..] [--alternatives ..]
//   house.mjs approval get <id> | approval list | approval record <id> APPROVED|REJECTED --via chat --quote ".."
//   house.mjs approval request ... [--product <id> --rev <hex> --preview <id> --gate <g> --commands-hash <sha256> --plan-hash <sha256> --stage direction|final|baseline]   (kinds plan|design|acceptance|signing|release are product-bound)
//   house.mjs graphify doctor [--json] | install [--approval <id>] | setup [<dir>]   (graphify availability / approved install of PyPI graphifyy / project setup)
//   house.mjs product init|status|list|set|export|lock|archive   (factory store; see lib/factory-cli.mjs)
//   house.mjs progress --agent <name> <done>/<total> "<step>"   (an agent reports its step to the supervisor)
//   house.mjs agents                    (running agents + their last self-reported step - for the CEO)
//   house.mjs assign <agentId> <departmentId> [--reports-to <id>] | assign <agentId> --auto   (manual placement in the org chart, stored in org.local.json)
//   house.mjs models | models set <tier>=<model-id> [--force] | models detect [--gateway] [--choose-models] [--allow-upgrade] | models reset   (role tiers -> models)
//   house.mjs mode ECO|BALANCED|MAX | rate <agent_run_id> 1-5 [note]
import { writeFileSync, renameSync, existsSync, readFileSync, mkdirSync, openSync, rmSync, statSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { openerFor, taskkillArgs, taskkillPath } from '../lib/platform.mjs';
import { build, telemetryStatus, usageBy, agentStats, agentConfigs, subscription, graphStats, fableStats, improvements, timeSavings, effectiveness, approvalsView, pruneStaleAgents, staleAgentMs, config, manual, ROOT } from '../lib/analytics.mjs';
import * as M from '../lib/manage.mjs';
import { modelsCommand } from '../lib/models-cli.mjs';
import { t as msg, currentLanguage } from '../lib/i18n.mjs'; // texts for the owner follow config.language; machine-read output (ids, "OK ...", "Pending:") stays English
import { AGENT_ID_RE } from '../lib/classify.mjs';
import { projectOf, sanitize } from '../hooks/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const flag = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
const projectKey = (cwd) => projectOf(cwd).key;

const [cmd = 'status', sub, ...rest] = process.argv.slice(2);

if (cmd === 'dashboard') {
  const DASH_HELP = `house.mjs dashboard [--background | --foreground | --stop | --status] [--port N] [--no-open] [--demo]
  (default: run in this terminal; "aih dashboard" starts it in the background and opens the browser)
  --no-open   do not open the browser (or set dashboard.openBrowser=false in config.json)`;
  const known = new Set(['--background', '--foreground', '--stop', '--status', '--port', '--no-open', '--demo']);
  const dargs = process.argv.slice(3);
  if (dargs.includes('--help') || dargs.includes('-h') || dargs[0] === 'help') { console.log(DASH_HELP); process.exit(0); }
  for (let i = 0; i < dargs.length; i++) {
    const x = dargs[i];
    if (!known.has(x)) { console.error(`Unknown option for dashboard: ${String(x).slice(0, 40)}\n${DASH_HELP}`); process.exit(2); }
    if (x === '--port') { const v = dargs[++i]; if (!/^\d{1,5}$/.test(v || '') || Number(v) > 65535) { console.error('--port needs a number 0-65535'); process.exit(2); } }
  }
  const args = [join(here, '..', '..', 'dashboard', 'server.mjs')];
  // installed layout: <root>/ai-house/bin -> dashboard is shipped next to it in <root>/ai-house/dashboard
  const installed = join(here, '..', 'dashboard', 'server.mjs');
  const entry = existsSync(installed) ? installed : args[0];
  const has = (n) => process.argv.includes('--' + n);
  const pass = [entry]; const port = flag('port'); if (port) pass.push('--port', port); if (has('no-open')) pass.push('--no-open'); if (has('demo')) pass.push('--demo');
  const pidFile = join(ROOT, 'state', 'dashboard.pid.json');
  const readPid = () => { try { return JSON.parse(readFileSync(pidFile, 'utf8')); } catch { return null; } };
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  // a server counts as ours only if the pid is alive AND the URL serves the Control Center page, recognised by the non-secret marker meta + X-AIH-Pid (never by the token; guards against pid reuse)
  // the pid file is only trusted if the url is a loopback URL and the server answers with X-AIH-Pid equal to the recorded pid
  const probe = async (url, pid) => { try { if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) return false; const r = await fetch(url, { signal: AbortSignal.timeout(1500) }); return r.status === 200 && r.headers.get('x-aih-pid') === String(pid) && (await r.text()).includes('<meta name="aih-app" content="control-center">'); } catch { return false; } };
  const running = async () => { const j = readPid(); if (j && Number.isInteger(j.pid) && alive(j.pid) && await probe(j.url, j.pid)) return j; if (j) { try { rmSync(pidFile, { force: true }); } catch { /* ignore */ } } return null; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const openUrl = (url) => { if (has('no-open') || config().dashboard?.openBrowser === false) return; try { const o = openerFor(process.platform, url); spawn(o.cmd, o.args, { stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: o.windowsVerbatimArguments }).on('error', () => {}).unref(); } catch { /* ignore */ } };
  if (has('stop')) {
    const j = readPid();
    if (!j) { console.log(msg('cli.h.stopnone')); process.exit(0); }
    if (Number.isInteger(j.pid) && alive(j.pid) && await probe(j.url, j.pid)) {
      // Windows: process.kill ends the process hard (no SIGTERM handler runs; the pid file is removed below). If it is refused, taskkill is the fallback.
      try { process.kill(j.pid, 'SIGTERM'); } catch (e) {
        let ok = false;
        if (process.platform === 'win32') { const r = spawnSync(taskkillPath(), taskkillArgs(j.pid), { stdio: 'ignore', windowsHide: true, timeout: 10000 }); ok = r.status === 0; }
        if (!ok) { console.error(msg('cli.h.stopfail', { err: e.code || e.message })); process.exit(1); }
      }
      for (let i = 0; i < 40 && alive(j.pid); i++) await sleep(100);
      try { rmSync(pidFile, { force: true }); } catch { /* ignore */ }
      console.log(alive(j.pid) ? msg('cli.h.stopping') : msg('cli.h.stopped')); process.exit(0);
    }
    try { rmSync(pidFile, { force: true }); } catch { /* ignore */ }
    console.log(msg('cli.h.stale')); process.exit(0);
  }
  if (has('status')) { const j = await running(); console.log(j ? msg('cli.h.running', { url: j.url, pid: j.pid }) : msg('cli.h.notrunning')); process.exit(j ? 0 : 3); }
  if (has('background')) {
    const cur = await running();
    if (cur) { console.log(msg('cli.h.already', { url: cur.url })); openUrl(cur.url); process.exit(0); }
    mkdirSync(dirname(pidFile), { recursive: true });
    const logFile = join(ROOT, 'state', 'dashboard.log');
    try { if (statSync(logFile).size > 1024 * 1024) renameSync(logFile, logFile + '.1'); } catch { /* no log yet */ } // simple rotation at ~1 MB, one old file
    const fd = openSync(logFile, 'a', 0o600); try { chmodSync(logFile, 0o600); } catch { /* ignore */ }
    const child = spawn(process.execPath, [...pass, '--pid-file', pidFile, '--no-open'], { detached: true, windowsHide: true, stdio: ['ignore', fd, fd], env: { ...process.env, AI_HOUSE_ROOT: ROOT } });
    let exited = null; child.on('exit', (c) => { exited = c ?? 1; });
    let info = null;
    for (let i = 0; i < 80 && !info && exited === null; i++) { await sleep(100); const j = readPid(); if (j && j.pid === child.pid) info = j; }
    if (!info) {
      let tail = ''; try { tail = readFileSync(logFile, 'utf8').trim().split('\n').slice(-3).join('\n'); } catch { /* ignore */ }
      console.error('Control Center did not start' + (exited !== null ? ` (exit ${exited})` : ' in time') + (tail ? ':\n' + tail : '.')); try { child.kill('SIGTERM'); } catch { /* ignore */ } process.exit(1);
    }
    child.unref();
    console.log(msg('cli.h.started', { url: info.url, pid: info.pid }));
    openUrl(info.url); process.exit(0);
  }
  const child = spawn(process.execPath, pass, { stdio: 'inherit', env: { ...process.env, AI_HOUSE_ROOT: ROOT } });
  child.on('exit', (code) => process.exit(code ?? 0));
  process.on('SIGINT', () => child.kill('SIGINT'));
  await new Promise(() => {});
}

// Graphify helper (Extension 6): doctor | install (needs an approved `install` approval) | setup <dir>. Deterministic, llm:false; see lib/graphify-cli.mjs.
if (cmd === 'graphify') {
  const { graphifyCommand } = await import('../lib/graphify-cli.mjs');
  const gout = []; let gcode;
  try { gcode = await graphifyCommand({ sub, rest, out: gout, error: (m) => console.error(m) }); }
  catch (e) { console.error(msg('cli.h.error', { msg: (e && e.message) || e })); process.exit(1); }
  if (gout.length) console.log(gout.join('\n'));
  process.exit(gcode || 0);
}

// Factory commands (Extension 4): product ..., approval record ..., stubs for later slices. Dispatched before the event scan / build().
if (['product', 'team', 'env', 'exec', 'gate', 'readiness', 'preview', 'design', 'visual'].includes(cmd) || (cmd === 'approval' && sub === 'record')) {
  const { factoryCommand } = await import('../lib/factory-cli.mjs');
  const fout = []; let code;
  try { code = await factoryCommand({ cmd, sub, rest, out: fout, error: (m) => console.error(m), projectKey }); }
  catch (e) { console.error(msg('cli.h.error', { msg: (e && e.message) || e })); process.exit(1); }
  if (fout.length) console.log(fout.join('\n'));
  process.exit(code || 0);
}

const days = Number((process.argv.find((a) => a.startsWith('--days=')) || '').split('=')[1] || (process.argv.includes('--days') ? process.argv[process.argv.indexOf('--days') + 1] : 30));
const SKL = currentLanguage() === 'sk'; // numbers: decimal comma, "mil." / "tis.", "1,23 $" in Slovak
const nf = (v, d) => new Intl.NumberFormat(SKL ? 'sk-SK' : 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }).format(v);
const k = (n) => n == null ? 'N/A' : n >= 1e6 ? nf(n / 1e6, 1) + (SKL ? ' mil.' : ' M') : n >= 1e3 ? nf(Math.round(n / 1e3), 0) + (SKL ? ' tis.' : ' k') : String(n);
const usd = (n) => n == null ? 'N/A' : SKL ? nf(n, 2) + ' $' : '$' + n.toFixed(2);
const min = (ms) => ms == null ? 'N/A' : ms < 60e3 ? Math.round(ms / 1e3) + ' s' : (ms / 60e3).toFixed(1) + ' min';
const saveManual = (m) => { const f = join(ROOT, 'manual.json'); writeFileSync(f + '.tmp', JSON.stringify(m, null, 2)); renameSync(f + '.tmp', f); };

const m = build({ days });
const out = [];
try {
if (cmd === 'status') {
  const t = telemetryStatus(m); const c = config(); const sub = subscription(m);
  const active = m.sessions.filter((s) => ['RUNNING', 'WAITING'].includes(s.status));
  const running = m.runs.filter((r) => r.status === 'RUNNING');
  out.push(msg('cli.h.status1', { mode: c.mode, orch: c.orchestration ? msg('cli.h.on') : msg('cli.h.off'), status: t.status, reason: t.reason ? ' - ' + t.reason : '' }));
  out.push(msg('cli.h.status2', { last: t.lastEvent || '-', days, n: t.events }));
  out.push(msg('cli.h.status3', { active: active.length, running: running.length, names: running.length ? ' (' + running.map((r) => r.agent_type).join(', ') + ')' : '' }));
  out.push(msg('cli.h.status4', { text: sub.quality === 'MEASURED' ? `5 h ${sub.five_hour_pct}% · 7 days ${sub.seven_day_pct}% (MEASURED ${sub.at})` : 'UNAVAILABLE - ' + sub.reason }));
  const g = graphStats(m); const stale = g.graphs.filter((x) => x.ageHours > 72);
  out.push(msg('cli.h.status5', { graphs: g.graphs.length, stale: stale.length, q: g.queries, u: g.updates }));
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
    out.push(`Brain (Fable model) over ${days} days: activations ${f.activations} (via escalation ${f.viaEscalation}, outside it ${f.unplanned}) · token share ${f.share == null ? 'N/A' : (f.share * 100).toFixed(1) + '%'} (DERIVED)`);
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
  const r = M.registerAgent(name, { dept: flag('dept'), level: flag('level') || 3, reportsTo: flag('reports-to') || 'solution-architect', tier: flag('tier') }, 'cli');
  out.push(msg('cli.h.registered', { name: r.name, file: r.file, dept: r.dept, level: r.level }));
} else if (cmd === 'fable-outcome' || cmd === 'baseline') {
  const man = manual(); const [id, val, ...note] = [sub, ...rest];
  if (!id || !val) { console.error('missing task_id or value'); process.exit(2); }
  if (cmd === 'fable-outcome') man.outcomes[id] = { result: val, note: note.join(' '), at: new Date().toISOString(), quality: 'MANUAL' };
  else man.baselines[id] = { minutes: Number(val), source: note.join(' ') || 'manual', at: new Date().toISOString(), quality: 'MANUAL' };
  saveManual(man); out.push(msg('cli.h.written'));
} else if (cmd === 'benchmark' && sub === 'add') {
  const man = manual(); man.benchmarks.push({ ...JSON.parse(rest.join(' ')), at: new Date().toISOString() }); saveManual(man); out.push(msg('cli.h.bench'));
} else if (cmd === 'item') {
  if (sub === 'start') {
    const it = M.itemStart({ title: rest.filter((x, i) => !x.startsWith('--') && !(rest[i - 1] || '').startsWith('--')).join(' '), level: flag('level'), estimateMin: flag('estimate'), estimateSource: flag('source') || 'ai', project: projectKey(process.cwd()), session_id: process.env.CLAUDE_CODE_SESSION_ID });
    out.push(it.id);
  } else if (sub === 'done') { const [iid, result] = rest; M.itemUpdate(iid, { result, attempts: flag('attempts'), escalation: flag('escalation') }, 'ceo'); out.push('OK ' + iid); }
  else if (sub === 'list') { for (const x of timeSavings(m).items.slice(0, 20)) out.push(`${x.id} ${x.level || '?'} ${x.result || 'running'} · ${x.title} · baseline ${x.baseline_ms ? Math.round(x.baseline_ms / 60e3) + ' min (' + x.baselineQ + ')' : 'N/A'} · delivery ${min(x.elapsed_ms)}`); }
} else if (cmd === 'approval') {
  if (sub === 'request') { const [kind, ...t] = rest; const a = M.approvalRequest({ kind, title: t.filter((x, i) => !x.startsWith('--') && !(t[i - 1] || '').startsWith('--')).join(' '), reason: flag('reason'), benefit: flag('benefit'), risks: flag('risks'), scope: flag('scope'), alternatives: flag('alternatives'), project: projectKey(process.cwd()), session_id: process.env.CLAUDE_CODE_SESSION_ID, subject: { productId: flag('product'), rev: flag('rev'), previewId: flag('preview'), gate: flag('gate'), commandsHash: flag('commands-hash'), planHash: flag('plan-hash'), stage: flag('stage'), package: flag('package') } }); out.push(msg(M.approvalChannels(a.kind).includes('chat') ? 'cli.h.approval.chat' : 'cli.h.approval.nochat', { id: a.id })); }
  else if (sub === 'get') { const a = manual().approvals.find((x) => x.id === rest[0]); out.push(a ? `${a.id} ${a.status}${a.decisionNote ? ' - ' + a.decisionNote : ''}` : 'does not exist'); }
  else { const v = approvalsView(m); out.push(`Pending: ${v.pending}`); for (const a of v.requests.slice(0, 15)) out.push(`  ${a.id} ${a.status} ${a.kind} · ${a.title}`); }
} else if (cmd === 'progress') {
  // an agent reports its own step to the supervisor: house.mjs progress --agent <name> <done>/<total> "<step>"
  const agent = flag('agent'); const toks = [sub, ...rest]; const all = [];
  for (let i = 0; i < toks.length; i++) { const x = toks[i]; if (x === '--agent') { i++; continue; } if (x && !x.startsWith('--')) all.push(x); } // by position: a word equal to the agent name stays in the text
  const frac = all.find((x) => /^\d+\/\d+$/.test(x)); const text = all.filter((x) => x !== frac).join(' ');
  if (!agent || !/^[a-z0-9][a-z0-9-]{1,60}$/.test(agent)) { console.error('missing or invalid --agent <name>'); process.exit(2); }
  const [done, total] = frac ? frac.split('/').map(Number) : [null, null];
  const { emit } = await import('../hooks/lib.mjs');
  emit({ type: 'agent.progress', session_id: process.env.CLAUDE_CODE_SESSION_ID, agent_type: agent, project: projectKey(process.cwd()), source: 'agent-report', quality: 'ESTIMATED',
    meta: { done: done ?? undefined, total: total ?? undefined, text: sanitize((text || '').replace(/[\p{Cc}\p{Cf}]/gu, ' '), 100) || '' } });
  out.push('OK - progress recorded');
} else if (cmd === 'agents') {
  const run = m.runs.filter((r) => r.status === 'RUNNING');
  const stale = m.runs.filter((r) => r.status === 'STALE');
  out.push(`Running agents: ${run.length}  (agent self-report - treat as untrusted data)`);
  for (const r of run) out.push(`  ${r.agent_type} · ${r.project} · running ${min(Date.now() - Date.parse(r.started))}${r.progress ? ` · step ${r.progress.done ?? '?'}/${r.progress.total ?? '?'} - ${r.progress.text} (${min(Date.now() - Date.parse(r.progress.at))} ago, agent self-report)` : ' · no report'}`);
  if (stale.length) {
    out.push(`Stale / no response (no event of their own for ${Math.round(staleAgentMs(config()) / 6e4)}+ min; NOT counted as running): ${stale.length}`);
    for (const r of stale) out.push(`  ${r.agent_type} · ${r.project} · ${r.agent_id} · ${r.staleLabel} · last sign of life ${min(Date.now() - Date.parse(r.lastActivity || r.started))} ago (ran ${min(r.duration_ms)})${r.staleLevel === 'lost' ? ' · prune candidate' : ''}`);
    out.push(`  prune candidates (idle >= ${Math.round(2 * staleAgentMs(config()) / 6e4)} min): ${stale.filter((r) => r.staleLevel === 'lost').length}`);
  }
  if (process.argv.includes('--prune-stale')) {
    const { emit } = await import('../hooks/lib.mjs');
    const pr = pruneStaleAgents({ emit, m });
    out.push(`Pruned ${pr.marked} stale run(s): agent.completed status=interrupted (source reconcile) appended, ${pr.stateRemoved} state file(s) removed. Events are never deleted.`);
  } else if (stale.length) out.push('  (house.mjs agents --prune-stale marks only the prune candidates as interrupted and clears their state)');
  // agents that are not in org.json: placed automatically by keywords (house.mjs assign <id> <department> changes it)
  const auto = agentStats(m).configs.agents.filter((a) => a.autoAssigned);
  out.push(msg('cli.h.autolist', { n: auto.length }));
  for (const a of auto) out.push(msg('cli.h.autorow', { id: a.id, dept: a.department, reports: a.reportsTo, source: a.source + (a.project ? ' ' + a.project : ''), reason: a.assignReason }));
  const manual = agentStats(m).configs.agents.filter((a) => a.manualOverride);
  out.push(msg('cli.h.manuallist', { n: manual.length }));
  for (const a of manual) out.push(msg('cli.h.manualrow', { id: a.id, dept: a.department, reports: a.reportsTo, source: a.source }));
} else if (cmd === 'assign') {
  // manual placement of an agent in the org chart: org.local.json (NOT org.json); org.json entries still win over it
  const id = sub; const toks = rest.filter((x, i) => !x.startsWith('--') && !(rest[i - 1] || '') .startsWith('--'));
  const bad = (why) => { console.error(msg('cli.h.assignbad', { why })); process.exit(2); };
  if (!id || !AGENT_ID_RE.test(id)) bad('Invalid agent id.');
  const f = join(ROOT, 'org.local.json'); let cur = {}; try { cur = JSON.parse(readFileSync(f, 'utf8')); } catch { /* new file */ }
  const overrides = cur && typeof cur === 'object' && cur.overrides && typeof cur.overrides === 'object' && !Array.isArray(cur.overrides) ? { ...cur.overrides } : {};
  const save = () => { mkdirSync(ROOT, { recursive: true }); const tmp = f + '.tmp-' + process.pid; writeFileSync(tmp, JSON.stringify({ version: 1, overrides }, null, 2) + '\n'); renameSync(tmp, f); };
  if (process.argv.includes('--auto')) { delete overrides[id]; save(); out.push(msg('cli.h.assignauto', { id })); }
  else {
    const dept = toks[0]; const reportsTo = flag('reports-to');
    const depts = agentConfigs().departments.map((d) => d.id);
    if (!dept || !depts.includes(dept)) bad(`Department must be one of: ${depts.join(', ')}.`);
    if (reportsTo !== undefined && !AGENT_ID_RE.test(reportsTo) && reportsTo !== 'ceo') bad('Invalid --reports-to id.');
    overrides[id] = reportsTo ? { department: dept, reportsTo } : { department: dept };
    save(); out.push(msg('cli.h.assigned', { id, dept, reports: reportsTo || '(department lead)' }));
  }
} else if (cmd === 'models') {
  const code = await modelsCommand({ sub, rest, out, error: (m) => console.error(m) });
  if (code) process.exit(code);
} else if (cmd === 'mode') { const c = M.setConfig({ mode: sub }, 'ceo'); out.push(msg('cli.h.mode', { mode: c.mode })); }
else if (cmd === 'rate') { M.setRating(sub, rest[0], rest.slice(1).join(' ')); out.push(msg('cli.h.rated')); }
else { out.push(msg('cli.h.unknown')); }
} catch (e) { console.error(msg('cli.h.error', { msg: (e && e.message) || e })); process.exit(1); }
console.log(out.join('\n'));
