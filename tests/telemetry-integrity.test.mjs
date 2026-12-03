// Telemetry integrity hooks (audit F1, F2, F3, F5): per-agent increments, per-day backfill, state retention, agent model attribution.
// Real-shaped, anonymised transcript lines; temp AI_HOUSE_ROOT, never the real ~/.claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, appendFileSync, mkdirSync, utimesSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run, readEvents } from './helpers.mjs';

const H = (n) => join(REPO, 'ai-house', 'hooks', n);
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let seq = 0;
// one assistant response line as Claude Code writes it (message.id + requestId + timestamp + usage)
function line(model, ts, { i = 100, o = 10, cr = 1000, cc = 50 } = {}, sidechain = false) {
  seq++;
  return JSON.stringify({ parentUuid: null, isSidechain: sidechain, type: 'assistant', uuid: 'u-' + seq, timestamp: ts, requestId: 'req_' + seq,
    message: { id: 'msg_' + seq, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'x' }],
      usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cc } } }) + '\n';
}
const tot = (u) => u.input + u.output + u.cache_read + u.cache_creation;
const setup = () => { const home = tempHome(); const root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'state'), { recursive: true }); mkdirSync(join(home, 'proj'), { recursive: true }); return { home, root, env: { AI_HOUSE_ROOT: root } }; };
const hook = (ctx, payload) => run(H('telemetry.mjs'), [], { home: ctx.home, env: ctx.env, input: JSON.stringify({ cwd: join(ctx.home, 'proj'), ...payload }) });
const usage = (ctx, filter) => readEvents(ctx.home).filter((e) => e.type === 'model.usage' && filter(e));

test('F1: 3x SubagentStop on a growing agent transcript -> usage events sum to the transcript total, deltas carry offsets', () => {
  const c = setup(); const tp = join(c.home, 'agent-aaa.jsonl'); const now = new Date().toISOString();
  writeFileSync(tp, line('claude-sonnet-5-5', now, { i: 10 }, true) + line('claude-sonnet-5-5', now, { i: 20 }, true));
  writeFileSync(join(c.home, 'agent-aaa.meta.json'), JSON.stringify({ model: 'claude-sonnet-5-5', pickedEffortModel: 'claude-opus-4-7', toolUseId: 'toolu_x' }));
  const stop = () => hook(c, { hook_event_name: 'SubagentStop', session_id: 's1', agent_id: 'aaa', agent_type: 'qa-tester', agent_transcript_path: tp });
  stop();
  appendFileSync(tp, line('claude-sonnet-5-5', now, { i: 30 }, true)); stop();
  appendFileSync(tp, line('claude-sonnet-5-5', now, { i: 40 }, true) + line('claude-sonnet-5-5', now, { i: 50 }, true)); stop();
  stop(); // no new data -> no new usage event
  const ev = usage(c, (e) => e.agent_id === 'aaa');
  assert.equal(ev.length, 3);
  assert.equal(ev.reduce((s, e) => s + e.usage.total, 0), (10 + 20 + 30 + 40 + 50) + 5 * (10 + 1000 + 50));
  assert.deepEqual(ev.map((e) => e.usage_mode), ['cumulative', 'delta', 'delta']);
  assert.equal(ev[0].offset_from, 0); assert.equal(ev[1].offset_from, ev[0].offset_to); assert.equal(ev[2].offset_from, ev[1].offset_to);
  assert.equal(new Set(ev.map((e) => e.id)).size, 3);
  assert.equal(ev[0].backfill, undefined); // today's data is not history
  // agent.completed: own model (F5), parent's pick kept separately
  const done = readEvents(c.home).filter((e) => e.type === 'agent.completed');
  assert.equal(done.length, 4); assert.ok(done.every((e) => e.model === 'claude-sonnet-5-5' && e.model_picked === 'claude-opus-4-7'));
});

test('F1: agent without state (pre-patch / lost) is marked cumulative from offset 0, later deltas follow its offset_to', () => {
  const c = setup(); const tp = join(c.home, 'agent-bbb.jsonl'); const now = new Date().toISOString();
  writeFileSync(tp, line('claude-haiku-4-5', now) + line('claude-haiku-4-5', now));
  const stop = () => hook(c, { hook_event_name: 'SubagentStop', session_id: 's1', agent_id: 'bbb', agent_type: 'x', agent_transcript_path: tp });
  stop();
  const a = usage(c, (e) => e.agent_id === 'bbb'); assert.equal(a.length, 1);
  assert.equal(a[0].usage_mode, 'cumulative'); assert.equal(a[0].offset_from, 0); assert.ok(a[0].offset_to > 0);
  appendFileSync(tp, line('claude-haiku-4-5', now)); stop();
  const b = usage(c, (e) => e.agent_id === 'bbb'); assert.equal(b[1].usage_mode, 'delta'); assert.ok(b[1].offset_from >= a[0].offset_to);
  assert.equal(b[1].usage.requests, 1);
  // read side rule: latest cumulative + deltas with offset_from >= its offset_to
  assert.equal(tot(b[0].usage) + tot(b[1].usage), 3 * (100 + 10 + 1000 + 50));
});

test('F5: without meta.model the dominant model of the agent is used (not the parent pick)', () => {
  const c = setup(); const tp = join(c.home, 'agent-ccc.jsonl'); const now = new Date().toISOString();
  writeFileSync(tp, line('claude-haiku-4-5', now) + line('claude-sonnet-5-5', now) + line('claude-sonnet-5-5', now));
  writeFileSync(join(c.home, 'agent-ccc.meta.json'), JSON.stringify({ pickedEffortModel: 'claude-opus-4-7', toolUseId: 't' }));
  hook(c, { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'ccc', agent_type: 'x', agent_transcript_path: tp });
  const d = readEvents(c.home).find((e) => e.type === 'agent.completed');
  assert.equal(d.model, 'claude-sonnet-5-5'); assert.equal(d.model_picked, 'claude-opus-4-7');
});

test('F2: old session without state -> one event per (model, day), history is not stamped today, backfill flagged', () => {
  const c = setup(); const tp = join(c.home, 'sess.jsonl');
  const d1 = new Date(Date.now() - 20 * 864e5); const d2 = new Date(Date.now() - 19 * 864e5); const today = new Date();
  writeFileSync(tp, line('claude-opus-4-7', d1.toISOString()) + line('claude-opus-4-7', d1.toISOString()) + line('claude-sonnet-5-5', d2.toISOString()) + line('claude-opus-4-7', today.toISOString()));
  hook(c, { hook_event_name: 'SessionEnd', session_id: 'old1', transcript_path: tp, reason: 'other' });
  const ev = usage(c, (e) => e.session_id === 'old1');
  assert.equal(ev.length, 3);
  const by = Object.fromEntries(ev.map((e) => [e.model + '|' + e.usage_day, e]));
  assert.equal(by['claude-opus-4-7|' + localDay(d1)].usage.requests, 2);
  assert.equal(by['claude-opus-4-7|' + localDay(d1)].backfill, true);
  assert.equal(by['claude-sonnet-5-5|' + localDay(d2)].backfill, true);
  const t = by['claude-opus-4-7|' + localDay(today)];
  assert.equal(t.backfill, undefined); assert.equal(t.usage.requests, 1);
  assert.ok(ev.every((e) => e.first_ts && e.last_ts && e.usage_mode === 'delta' && e.offset_from === 0));
  // usage attributed to today = only today's single request, not the 20-day history
  const todayTotal = ev.filter((e) => e.usage_day === localDay(today)).reduce((s, e) => s + e.usage.total, 0);
  assert.equal(todayTotal, 100 + 10 + 1000 + 50);
  // a second reading with state emits nothing
  hook(c, { hook_event_name: 'Stop', session_id: 'old1', transcript_path: tp });
  assert.equal(usage(c, (e) => e.session_id === 'old1').length, 3);
});

test('F3: session-init keeps sess-/aus- state younger than retentionDays, still removes other old state after 3 days', () => {
  const c = setup(); const st = join(c.root, 'state');
  writeFileSync(join(c.root, 'config.json'), JSON.stringify({ retentionDays: 30 }));
  const age = (name, days) => { const f = join(st, name); writeFileSync(f, '{}'); const t = new Date(Date.now() - days * 864e5); utimesSync(f, t, t); return f; };
  const s4 = age('sess-abc.json', 4), a4 = age('aus-abc.json', 4), r4 = age('reads-abc.json', 4), s40 = age('sess-old.json', 40), ag4 = age('agent-abc.json', 4);
  const r = run(H('session-init.mjs'), [], { home: c.home, env: c.env, input: JSON.stringify({ cwd: join(c.home, 'proj'), source: 'startup', session_id: 'n' }) });
  assert.equal(r.code, 0);
  assert.ok(existsSync(s4) && existsSync(a4));
  assert.ok(!existsSync(r4) && !existsSync(ag4) && !existsSync(s40));
});

test('F3: resumed session after state age 4 days -> only the increment is counted', () => {
  const c = setup(); const tp = join(c.home, 'sess.jsonl'); const old = new Date(Date.now() - 6 * 864e5).toISOString(); const now = new Date().toISOString();
  writeFileSync(join(c.root, 'config.json'), JSON.stringify({ retentionDays: 30 }));
  writeFileSync(tp, line('claude-opus-4-7', old) + line('claude-opus-4-7', old));
  hook(c, { hook_event_name: 'Stop', session_id: 'res1', transcript_path: tp });
  const f = join(c.root, 'state', 'sess-res1.json'); const t = new Date(Date.now() - 4 * 864e5); utimesSync(f, t, t);
  appendFileSync(tp, line('claude-opus-4-7', now));
  run(H('session-init.mjs'), [], { home: c.home, env: c.env, input: JSON.stringify({ cwd: join(c.home, 'proj'), source: 'startup', session_id: 'n' }) });
  assert.ok(existsSync(f), 'state survived session-init');
  hook(c, { hook_event_name: 'Stop', session_id: 'res1', transcript_path: tp });
  const ev = usage(c, (e) => e.session_id === 'res1');
  const last = ev[ev.length - 1];
  assert.equal(last.usage.requests, 1); assert.equal(last.usage_day, localDay(new Date())); assert.equal(last.backfill, undefined);
  assert.equal(ev.reduce((s, e) => s + e.usage.requests, 0), 3);
});

test('hooks stay fail-safe: unreadable agent transcript and empty payload exit 0', () => {
  const c = setup();
  assert.equal(hook(c, { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'zzz', agent_transcript_path: join(c.home, 'missing.jsonl') }).code, 0);
  assert.equal(run(H('telemetry.mjs'), [], { home: c.home, env: c.env, input: '' }).code, 0);
});

test('M1: an unreadable agent transcript (a directory) still writes agent.completed', () => {
  const c = setup(); const tp = join(c.home, 'agent-ddd.jsonl'); mkdirSync(tp);
  writeFileSync(join(c.home, 'agent-ddd.meta.json'), JSON.stringify({ model: 'claude-sonnet-5-5', toolUseId: 't' }));
  assert.equal(hook(c, { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'ddd', agent_type: 'x', agent_transcript_path: tp }).code, 0);
  assert.equal(readEvents(c.home).filter((e) => e.type === 'agent.completed').length, 1);
  assert.equal(usage(c, () => true).length, 0);
});

test('M2: damaged state files (seen not an array, non-numeric offset) are treated as no state', () => {
  const c = setup(); const tp = join(c.home, 'agent-eee.jsonl'); const now = new Date().toISOString();
  writeFileSync(tp, line('claude-sonnet-5-5', now) + line('claude-sonnet-5-5', now));
  writeFileSync(join(c.root, 'state', 'aus-eee.json'), JSON.stringify({ offset: 'x', seen: 'oops', models: [] }));
  hook(c, { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'eee', agent_type: 'x', agent_transcript_path: tp });
  const ev = usage(c, (e) => e.agent_id === 'eee'); assert.equal(ev.length, 1); assert.equal(ev[0].usage_mode, 'cumulative'); assert.equal(ev[0].usage.requests, 2);
  // main session: seen is a string, offset valid -> still reads only the increment
  const tm = join(c.home, 'm.jsonl'); writeFileSync(tm, line('claude-opus-4-7', now));
  writeFileSync(join(c.root, 'state', 'sess-mm.json'), JSON.stringify({ offset: 0, seen: 'oops' }));
  hook(c, { hook_event_name: 'Stop', session_id: 'mm', transcript_path: tm });
  assert.equal(usage(c, (e) => e.session_id === 'mm').length, 1);
});

test('M5: a non-numeric retentionDays does not skip the state cleanup and never prunes event files', () => {
  const c = setup(); const st = join(c.root, 'state'); const evd = join(c.root, 'events'); mkdirSync(evd, { recursive: true });
  writeFileSync(join(c.root, 'config.json'), JSON.stringify({ retentionDays: 'forever' }));
  const old = join(evd, '2020-01.jsonl'); writeFileSync(old, '');
  const f = join(st, 'reads-x.json'); writeFileSync(f, '{}'); const t = new Date(Date.now() - 5 * 864e5); utimesSync(f, t, t);
  run(H('session-init.mjs'), [], { home: c.home, env: c.env, input: JSON.stringify({ cwd: join(c.home, 'proj'), source: 'startup', session_id: 'n' }) });
  assert.ok(!existsSync(f)); assert.ok(existsSync(old));
});
