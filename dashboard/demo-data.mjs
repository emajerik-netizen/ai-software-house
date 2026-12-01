// Synthetic demo data for `house.mjs dashboard --demo`. Everything here is invented: fake projects, fake numbers.
// buildDemo(dir) writes a complete, throw-away AI_HOUSE_ROOT (events, config, org, pricing, manual data, fake agents and
// fake Graphify graphs) into `dir`. It never reads any real data.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const AGENTS = [
  ['solution-architect', 'opus', 'Read, Grep, Glob, Bash, Write, Edit', 'Designs the solution and the plan before implementation.'],
  ['business-analyst', 'opus', 'Read, Grep, Glob, Write, Edit', 'Turns requests into requirements and acceptance criteria.'],
  ['m365-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'Implements SharePoint / SPFx features.'],
  ['power-automate-specialist', 'sonnet', 'Read, Grep, Glob, Write', 'Designs flows and approval processes.'],
  ['backend-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'API and database logic.'],
  ['git-manager', 'sonnet', 'Read, Grep, Glob, Bash', 'Commits, branches and pull requests; secret check before every commit.'],
  ['windows-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'Windows desktop apps.'],
  ['android-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'Android apps.'],
  ['ios-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'iOS and macOS apps.'],
  ['qa-tester', 'sonnet', 'Read, Grep, Glob, Bash', 'Runs tests and reports evidence.'],
  ['code-reviewer', 'opus', 'Read, Grep, Glob, Bash', 'Independent code review.'],
  ['security-reviewer', 'opus', 'Read, Grep, Glob, Bash', 'Security review.'],
  ['accessibility-checker', 'sonnet', 'Read, Grep, Glob', 'Checks screens against WCAG and reports accessibility problems. Custom agent, not listed in org.json - placed automatically.'],
  ['tech-writer', 'haiku', 'Read, Grep, Glob, Write, Edit', 'Documentation and handover.'],
  ['graphify-knowledge-manager', 'haiku', 'Read, Grep, Glob, Bash', 'Code graph and impact analysis.'],
  ['cto-advisor', 'opus', 'Read, Grep, Glob, Bash', 'Expert advisor for hard cases (approval needed).'],
];
const MODEL_ID = { opus: 'claude-opus-4-8', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function buildDemo(dir) {
  const rnd = rng(20261201); const ri = (a, b) => Math.floor(a + rnd() * (b - a + 1));
  const now = Date.now(); const min = 60e3;
  const iso = (ms) => new Date(ms).toISOString();
  const projects = ['demo/acme-portal', 'demo/demo-app', 'demo/mobile-notes'];
  const events = []; let seq = 0;
  const add = (e) => events.push({ v: 1, id: 'demo-' + (++seq), ...e });
  const baselines = {}; const ratings = {}; const outcomes = {};

  const usageOf = (model, scale) => { const input = ri(8, 60) * 1000 * scale; const output = ri(2, 14) * 1000 * scale; return { input, output, cache_read: ri(40, 400) * 1000 * scale, cache_creation: ri(5, 40) * 1000 * scale, thinking: 0, requests: ri(2, 9), total: 0 }; };
  const fin = (u) => ({ ...u, total: u.input + u.output + u.cache_read + u.cache_creation });
  const PLAN = [ // [agent, typical minutes]
    ['solution-architect', 6], ['business-analyst', 5], ['m365-developer', 9], ['backend-developer', 8], ['qa-tester', 5], ['code-reviewer', 4],
    ['security-reviewer', 5], ['tech-writer', 3], ['power-automate-specialist', 7], ['graphify-knowledge-manager', 2], ['git-manager', 2],
  ];
  let runN = 0;
  // history: 6 days back, 2-3 sessions per day
  for (let d = 6; d >= 1; d--) {
    for (let k = 0; k < ri(2, 3); k++) {
      const sid = `demo-sess-${d}-${k}`; const project = projects[ri(0, 2)]; let t = now - d * 24 * 60 * min + ri(8, 15) * 60 * min + k * 3 * 60 * min;
      add({ type: 'session.started', ts: iso(t), session_id: sid, project, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
      for (let p = 0; p < ri(2, 3); p++) {
        t += ri(2, 6) * min; const pts = iso(t);
        add({ type: 'prompt.submitted', ts: pts, session_id: sid, project, meta: { chars: ri(60, 400) } });
        const nAg = ri(0, 3);
        for (let a = 0; a < nAg; a++) {
          const [ag, typ] = PLAN[ri(0, PLAN.length - 1)]; const dur = Math.round(typ * (0.6 + rnd() * 0.9) * min); const aid = 'demo-run-' + (++runN); const tid = 'demo-tool-' + runN;
          add({ type: 'task.assigned', ts: iso(t), session_id: sid, project, task_id: tid, tool_use_id: tid, agent_type: undefined, meta: { subagent: ag, description: 'Demo task for ' + ag } });
          add({ type: 'agent.started', ts: iso(t), session_id: sid, project, agent_id: aid, agent_type: ag, status: 'RUNNING' });
          t += dur;
          const model = MODEL_ID[AGENTS.find((x) => x[0] === ag)[1]];
          add({ type: 'agent.completed', ts: iso(t), session_id: sid, project, agent_id: aid, agent_type: ag, status: 'COMPLETED', duration_ms: dur, task_id: tid, tool_use_id: tid, model, meta: { description: 'Demo task for ' + ag, reads: ri(3, 40) } });
          add({ type: 'model.usage', ts: iso(t), session_id: sid, project, scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: fin(usageOf(model, 1)) });
          add({ type: 'task.completed', ts: iso(t), session_id: sid, project, task_id: tid, tool_use_id: tid, duration_ms: dur });
          if (rnd() < 0.5) ratings[aid] = { score: ri(3, 5), note: 'demo', at: iso(t), quality: 'MANUAL' };
        }
        add({ type: 'model.usage', ts: iso(t + 1000), session_id: sid, project, scope: 'main', model: MODEL_ID.opus, usage: fin(usageOf('opus', 1)) });
        if (rnd() < 0.5) add({ type: 'graph.query', ts: iso(t), session_id: sid, project, status: 'ok', duration_ms: ri(200, 900), meta: { command: 'query' } });
        if (rnd() < 0.4) add({ type: 'test.completed', ts: iso(t), session_id: sid, project, status: rnd() < 0.85 ? 'passed' : 'failed', meta: { runner: 'npm test' } });
        if (rnd() < 0.3) add({ type: 'skill.invoked', ts: iso(t), session_id: sid, project, meta: { skill: ['sh-fix', 'sh-review', 'sh-test', 'sh-report'][ri(0, 3)] } });
        t += 30e3; add({ type: 'turn.completed', ts: iso(t), session_id: sid, project });
        if (nAg >= 1 && rnd() < 0.7) baselines[`auto:${sid.slice(0, 8)}:${pts}`] = { minutes: ri(30, 240), reviewMin: ri(5, 25), source: 'MANUAL', note: 'demo', at: iso(t), quality: 'MANUAL' };
      }
      add({ type: 'session.completed', ts: iso(t + 2 * min), session_id: sid, project, status: 'COMPLETED', meta: { reason: 'other' } });
    }
  }
  // an advisor escalation (opus) with outcome
  const eSid = 'demo-sess-esc'; let et = now - 26 * 60 * min;
  add({ type: 'session.started', ts: iso(et), session_id: eSid, project: projects[0], model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'MAX' } });
  add({ type: 'prompt.submitted', ts: iso(et + min), session_id: eSid, project: projects[0], meta: { chars: 310 } });
  add({ type: 'task.assigned', ts: iso(et + 2 * min), session_id: eSid, project: projects[0], task_id: 'demo-tool-esc', tool_use_id: 'demo-tool-esc', meta: { subagent: 'cto-advisor', description: 'Review the permission model' } });
  add({ type: 'escalation.requested', ts: iso(et + 2 * min), session_id: eSid, project: projects[0], task_id: 'demo-tool-esc', tool_use_id: 'demo-tool-esc', model: 'opus', meta: { description: 'Review the permission model' } });
  add({ type: 'agent.started', ts: iso(et + 2 * min), session_id: eSid, project: projects[0], agent_id: 'demo-run-esc', agent_type: 'cto-advisor', status: 'RUNNING' });
  add({ type: 'agent.completed', ts: iso(et + 9 * min), session_id: eSid, project: projects[0], agent_id: 'demo-run-esc', agent_type: 'cto-advisor', status: 'COMPLETED', duration_ms: 7 * min, task_id: 'demo-tool-esc', tool_use_id: 'demo-tool-esc', model: MODEL_ID.opus, meta: {} });
  add({ type: 'model.usage', ts: iso(et + 9 * min), session_id: eSid, project: projects[0], scope: 'agent', agent_id: 'demo-run-esc', agent_type: 'cto-advisor', task_id: 'demo-tool-esc', model: MODEL_ID.opus, usage: fin(usageOf('opus', 2)) });
  add({ type: 'turn.completed', ts: iso(et + 10 * min), session_id: eSid, project: projects[0] });
  add({ type: 'session.completed', ts: iso(et + 11 * min), session_id: eSid, project: projects[0], status: 'COMPLETED', meta: { reason: 'other' } });
  outcomes['demo-tool-esc'] = { result: 'success', note: 'demo outcome', at: iso(et + 12 * min), quality: 'MANUAL' };

  // today: a live session with running agents (ETA needs >= 3 completed runs of the same agent type - history above provides them)
  const live = 'demo-sess-live'; const lp = projects[0]; let lt = now - 38 * min;
  add({ type: 'session.started', ts: iso(lt), session_id: live, project: lp, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
  add({ type: 'prompt.submitted', ts: iso(lt + 2 * min), session_id: live, project: lp, meta: { chars: 220 } });
  const finishedAgents = [['solution-architect', 6], ['business-analyst', 4]];
  let c = lt + 3 * min;
  for (const [ag, dm] of finishedAgents) {
    const aid = 'demo-live-' + ag; const tid = 't-' + aid; const model = MODEL_ID[AGENTS.find((x) => x[0] === ag)[1]];
    add({ type: 'task.assigned', ts: iso(c), session_id: live, project: lp, task_id: tid, tool_use_id: tid, meta: { subagent: ag, description: 'Plan the customer portal change' } });
    add({ type: 'agent.started', ts: iso(c), session_id: live, project: lp, agent_id: aid, agent_type: ag, status: 'RUNNING' }); c += dm * min;
    add({ type: 'agent.completed', ts: iso(c), session_id: live, project: lp, agent_id: aid, agent_type: ag, status: 'COMPLETED', duration_ms: dm * min, task_id: tid, tool_use_id: tid, model, meta: {} });
    add({ type: 'model.usage', ts: iso(c), session_id: live, project: lp, scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: fin(usageOf('opus', 1)) });
  }
  add({ type: 'prompt.submitted', ts: iso(now - 12 * min), session_id: live, project: lp, meta: { chars: 140 } });
  // each running agent has its own short task label (the delegation brief); the dashboard links it to the agent.started that follows (DERIVED)
  const LIVE_TASK = { 'm365-developer': 'Build the filter web part', 'qa-tester': 'Test the filter on 3 browsers', 'backend-developer': 'Add the filter API endpoint', 'git-manager': 'Commit and open the pull request', 'accessibility-checker': 'Check the filter for keyboard and screen reader use' };
  for (const [ag, ago] of [['m365-developer', 7], ['qa-tester', 2], ['backend-developer', 14], ['git-manager', 1], ['accessibility-checker', 3]]) {
    const tid = 't-live-' + ag;
    add({ type: 'task.assigned', ts: iso(now - ago * min), session_id: live, project: lp, task_id: tid, tool_use_id: tid, meta: { subagent: ag, description: LIVE_TASK[ag], background: true } });
    add({ type: 'agent.started', ts: iso(now - ago * min), session_id: live, project: lp, agent_id: 'demo-live-run-' + ag, agent_type: ag, status: 'RUNNING' });
    add({ type: 'model.usage', ts: iso(now - 1 * min), session_id: live, project: lp, scope: 'agent', agent_id: 'demo-live-run-' + ag, agent_type: ag, task_id: tid, model: MODEL_ID.sonnet, usage: fin(usageOf('sonnet', 1)) });
  }
  // self-reported progress of the running agents (house.mjs progress); git-manager has not reported yet
  const rp = (ag, ago, done, total, text) => add({ type: 'agent.progress', ts: iso(now - ago * min), session_id: live, project: lp, agent_type: ag, source: 'agent-report', quality: 'ESTIMATED', meta: { done, total, text } });
  rp('m365-developer', 6, 1, 5, 'plan agreed, reading the list web part'); rp('m365-developer', 4, 2, 5, 'filter component written'); rp('m365-developer', 1.5, 3, 5, 'wiring the filter to the list query');
  rp('qa-tester', 1, 1, 3, 'writing test cases for the filter');
  rp('backend-developer', 12, 1, 4, 'schema change drafted'); rp('backend-developer', 11, 2, 4, 'writing the migration and the index');
  add({ type: 'model.usage', ts: iso(now - 30e3), session_id: live, project: lp, scope: 'main', model: MODEL_ID.opus, usage: fin(usageOf('opus', 2)) });
  add({ type: 'approval.requested', ts: iso(now - 5 * min), session_id: live, project: lp, source: 'hook:guard', meta: { tool: 'Bash', reason: 'Deployment / publishing to production - requires owner approval.' } });
  // failed tasks: one still needs a look ("Waiting for you"); one was retried successfully with the same description (hidden there, still in Tasks)
  add({ type: 'task.assigned', ts: iso(now - 26 * min), session_id: live, project: lp, task_id: 't-fail-sec', tool_use_id: 't-fail-sec', meta: { subagent: 'security-reviewer', description: 'Review the upload endpoint for injection risks' } });
  add({ type: 'task.failed', ts: iso(now - 24 * min), session_id: live, project: lp, task_id: 't-fail-sec', tool_use_id: 't-fail-sec' });
  add({ type: 'task.assigned', ts: iso(now - 33 * min), session_id: live, project: lp, task_id: 't-fail-mig', tool_use_id: 't-fail-mig', meta: { subagent: 'backend-developer', description: 'Write the index migration' } });
  add({ type: 'task.failed', ts: iso(now - 31 * min), session_id: live, project: lp, task_id: 't-fail-mig', tool_use_id: 't-fail-mig' });
  add({ type: 'task.assigned', ts: iso(now - 29 * min), session_id: live, project: lp, task_id: 't-retry-mig', tool_use_id: 't-retry-mig', meta: { subagent: 'backend-developer', description: 'Write the index migration' } });
  add({ type: 'agent.started', ts: iso(now - 29 * min), session_id: live, project: lp, agent_id: 'demo-retry-mig', agent_type: 'backend-developer', status: 'RUNNING' });
  add({ type: 'agent.completed', ts: iso(now - 27 * min), session_id: live, project: lp, agent_id: 'demo-retry-mig', agent_type: 'backend-developer', status: 'COMPLETED', duration_ms: 2 * min, task_id: 't-retry-mig', tool_use_id: 't-retry-mig', model: MODEL_ID.sonnet, meta: {} });
  add({ type: 'subscription.snapshot', ts: iso(now - 90e3), session_id: live, project: lp, source: 'statusline', quality: 'MEASURED', meta: { five_hour_pct: 37, five_hour_resets: Math.floor((now + 2 * 3600e3) / 1000), seven_day_pct: 18, seven_day_resets: Math.floor((now + 4 * 864e5) / 1000) } });

  // a second, idle session today
  const s2 = 'demo-sess-idle'; let t2 = now - 5 * 60 * min;
  add({ type: 'session.started', ts: iso(t2), session_id: s2, project: projects[1], model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'ECO' } });
  add({ type: 'prompt.submitted', ts: iso(t2 + min), session_id: s2, project: projects[1], meta: { chars: 90 } });
  add({ type: 'model.usage', ts: iso(t2 + 3 * min), session_id: s2, project: projects[1], scope: 'main', model: MODEL_ID.haiku, usage: fin(usageOf('haiku', 1)) });
  add({ type: 'turn.completed', ts: iso(t2 + 4 * min), session_id: s2, project: projects[1] });
  add({ type: 'session.completed', ts: iso(t2 + 6 * min), session_id: s2, project: projects[1], status: 'COMPLETED', meta: { reason: 'other' } });

  // ---- write the demo root ----
  mkdirSync(join(dir, 'events'), { recursive: true });
  const byMonth = {};
  for (const e of events.sort((a, b) => (a.ts < b.ts ? -1 : 1))) (byMonth[e.ts.slice(0, 7)] ||= []).push(JSON.stringify(e));
  for (const [mo, lines] of Object.entries(byMonth)) writeFileSync(join(dir, 'events', mo + '.jsonl'), lines.join('\n') + '\n');

  const orgCandidates = [join(here, '..', 'ai-house', 'defaults', 'org.json'), join(here, '..', 'org.json')];
  const pricingCandidates = [join(here, '..', 'ai-house', 'defaults', 'pricing.json'), join(here, '..', 'pricing.json')];
  const pick = (l) => l.find((p) => existsSync(p));
  writeFileSync(join(dir, 'org.json'), readFileSync(pick(orgCandidates), 'utf8'));
  writeFileSync(join(dir, 'pricing.json'), readFileSync(pick(pricingCandidates), 'utf8'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ language: process.env.AIH_DEMO_LANG === 'sk' ? 'sk' : 'en', mode: 'BALANCED', orchestration: true, activityLog: true, graphify: true, advisorModel: 'opus', maxParallelAgents: 3, retentionDays: 90, disabledProjects: [], projectRoots: [{ path: join(dir, 'projects'), group: 'demo' }], dashboard: { port: 4520, openBrowser: true } }, null, 2));
  mkdirSync(join(dir, 'state'), { recursive: true }); writeFileSync(join(dir, 'state', 'telemetry.heartbeat'), iso(now));

  mkdirSync(join(dir, 'agents'), { recursive: true });
  for (const [name, model, tools, desc] of AGENTS) writeFileSync(join(dir, 'agents', name + '.md'), `---\nname: ${name}\ndescription: ${desc}\ntools: ${tools}\nmodel: ${model}\n---\nSynthetic demo agent. Graphify-first.\n<!-- ai-house:protocol v2 -->\n`);
  for (const [i, [name, nodes]] of [['acme-portal', 1840], ['demo-app', 920], ['mobile-notes', 410]].entries()) {
    const gd = join(dir, 'projects', name, 'graphify-out'); mkdirSync(gd, { recursive: true });
    const ns = Array.from({ length: nodes }, (_, k) => ({ id: 'n' + k, source_file: `src/file${k % (60 + i * 20)}.ts` }));
    writeFileSync(join(gd, 'graph.json'), JSON.stringify({ nodes: ns, links: Array.from({ length: Math.round(nodes * 1.6) }, (_, k) => ({ source: 'n' + (k % nodes), target: 'n' + ((k * 7) % nodes) })) }));
  }
  const stamp = (ms) => iso(now - ms);
  writeFileSync(join(dir, 'manual.json'), JSON.stringify({
    baselines, outcomes, ratings, benchmarks: [], tasks: [],
    items: [
      { id: 'W-demo-0001', title: 'Customer portal: add filter and export', level: 'L2', project: projects[0], started: stamp(5 * 3600e3), finished: stamp(4 * 3600e3), result: 'success', attempts: 1, escalation: null, baseline: { minutes: 240, source: 'ESTIMATED', note: 'AI estimate of the effort without AI' }, humanMin: { minutes: 35, source: 'MANUAL' }, quality: { score: 4, source: 'MANUAL' } },
      { id: 'W-demo-0002', title: 'Fix login redirect loop', level: 'L1', project: projects[1], started: stamp(30 * 3600e3), finished: stamp(29 * 3600e3), result: 'success', attempts: 2, escalation: null, baseline: { minutes: 90, source: 'MANUAL', note: 'owner estimate' } },
      { id: 'W-demo-0003', title: 'New approval flow (draft)', level: 'L3', project: projects[0], started: stamp(50 * 60e3), finished: null, result: null, attempts: 1, escalation: null, baseline: { minutes: 480, source: 'ESTIMATED', note: 'AI estimate of the effort without AI' } },
    ],
    approvals: [
      { id: 'A-demo-0001', kind: 'production', title: 'Deploy portal v1.4 to production', reason: 'Release candidate passed all tests', benefit: 'Customers get the new filter', risks: 'Brief downtime during the switch', scope: 'demo/acme-portal', alternatives: 'Deploy next week', requestedBy: 'ceo', project: projects[0], created: stamp(20 * 60e3), status: 'PENDING', decidedAt: null, decisionNote: null },
      { id: 'A-demo-0002', kind: 'migration', title: 'Run the database migration 0042', reason: 'Adds an index for the new filter', benefit: 'Faster queries', risks: 'Table lock for about 2 seconds', scope: 'demo/acme-portal', alternatives: 'Run it at night', requestedBy: 'ceo', project: projects[0], created: stamp(15 * 60e3), status: 'PENDING', decidedAt: null, decisionNote: null },
      { id: 'A-demo-0003', kind: 'fable', title: 'Ask the advisor about the permission model', reason: 'Two failed attempts with evidence', benefit: 'A tested design', risks: 'Higher token cost', scope: 'demo/acme-portal', alternatives: 'Continue alone', requestedBy: 'ceo', project: projects[0], created: stamp(27 * 3600e3), status: 'APPROVED', decidedAt: stamp(26.9 * 3600e3), decisionNote: 'ok, demo', decidedBy: 'owner' },
    ],
  }, null, 2));
  mkdirSync(join(dir, 'backups'), { recursive: true });
  return { events: events.length };
}
