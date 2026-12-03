#!/usr/bin/env node
// AI Software House - lightweight session init (SessionStart). Deterministic, no LLM, target < 300 ms.
// Puts 1-3 lines into the context: mode, project, orchestration state, Graphify, activity log, open work.
import { readdirSync, readFileSync, unlinkSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readStdin, emit, heartbeat, loadConfig, projectOf, projectSettings, fileAgeHours, existsSync, EVENTS_DIR, STATE_DIR } from './lib.mjs';

const p = await readStdin();
const cwd = p.cwd || process.cwd();
const cfg = loadConfig();
const proj = projectOf(cwd, cfg);
const ps = projectSettings(proj.root);
const envOff = process.env.AI_HOUSE === 'off';
const orchestration = cfg.orchestration && !envOff && ps.orchestration !== false && !cfg.disabledProjects.includes(proj.key);
const logOn = cfg.activityLog && process.env.AI_HOUSE_TELEMETRY !== '0' && ps.activityLog !== false;
const mode = (ps.mode || cfg.mode || 'BALANCED').toUpperCase();

// Graphify: does a graph exist and is it newer than the last commit / change?
let graph = 'none';
const gj = join(proj.root, 'graphify-out', 'graph.json');
if (cfg.graphify === false || ps.graphify === false) graph = 'off';
else if (existsSync(gj)) {
  const age = fileAgeHours(gj);
  let stale = false;
  try {
    const ct = Number(execFileSync('git', ['-C', proj.root, 'log', '-1', '--format=%ct'], { timeout: 800, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim());
    if (ct && ct * 1000 > statSync(gj).mtimeMs) stale = true;
  } catch { /* not a git repo */ }
  graph = `${stale ? 'STALE' : 'OK'} (${age < 48 ? Math.round(age) + ' h' : Math.round(age / 24) + ' d'})`;
}

// Open work: open items in the project's TASKS.md (if it exists)
let open = 0;
for (const f of [join(proj.root, 'TASKS.md'), join(proj.root, 'docs', 'TASKS.md')]) {
  try { open += (readFileSync(f, 'utf8').match(/^\s*- \[ \]/gm) || []).length; break; } catch { /* none */ }
}

// Activity log retention (monthly files) + old state files
if (logOn && p.source === 'startup') {
  try {
    const rd = Number(cfg.retentionDays); const keepDays = Number.isFinite(rd) && rd > 0 ? rd : 30; // a non-number must not skip the cleanup
    const keepFrom = new Date(Date.now() - keepDays * 864e5).toISOString().slice(0, 7);
    // event files are only pruned with a valid configured retentionDays (never with the fallback)
    if (Number.isFinite(rd) && rd > 0) try { for (const f of readdirSync(EVENTS_DIR)) if (/^\d{4}-\d{2}\.jsonl$/.test(f) && f.slice(0, 7) < keepFrom) unlinkSync(join(EVENTS_DIR, f)); } catch { /* no events dir yet: the state cleanup below must still run */ }
    // F3: usage-offset state (sess-*, aus-*) must outlive long idle periods, otherwise a resumed session re-counts its whole history; it follows retentionDays
    const keepUsageDays = keepDays;
    for (const f of readdirSync(STATE_DIR)) {
      const fp = join(STATE_DIR, f);
      const days = /^(sess|aus)-/.test(f) ? keepUsageDays : 3;
      if (!f.endsWith('.heartbeat') && Date.now() - statSync(fp).mtimeMs > days * 864e5) unlinkSync(fp);
    }
  } catch { /* silent */ }
}

if (logOn) {
  emit({ type: 'session.started', session_id: p.session_id, project: proj.key, model: p.model, status: 'RUNNING',
    source: 'hook:SessionStart', quality: 'MEASURED', meta: { start: p.source, mode, orchestration, graph: graph.split(' ')[0], agent_type: p.agent_type } });
  heartbeat('telemetry');
}

const line = `[AI House] project=${proj.key} · mode=${mode} · orchestration=${orchestration ? 'ON' : 'OFF'} · graphify=${graph} · activity-log=${logOn ? 'ON' : 'OFF'}${open ? ` · open tasks in TASKS.md: ${open}` : ''}`;
const extra = orchestration ? '' : '\nOrchestration is OFF for this session/project: ignore the "AI Software House – CEO" routing rules in ~/.claude/CLAUDE.md and work as a plain single assistant (safety rules still apply).';
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line + extra } }));
