#!/usr/bin/env node
// Idempotent merge of the AI House hooks into ~/.claude/settings.json.
// Rule: remove every hook entry whose command contains "/ai-house/hooks/" (ours, any earlier version), then append ours.
// Never touches other hooks, permissions, enabledPlugins, env or any other key. Atomic write (tmp + rename) + re-parse check.
//   node merge-settings.mjs --settings <file> --node <node> --aih <ai-house dir> [--statusline-cmd <cmd>] [--remove] [--dry-run]
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOOK_MARKER, parseArgs } from './common.mjs';

const ASYNC = { async: true, timeout: 10 };
// event -> [{ matcher?, script, args?, opts }]
export const HOOK_PLAN = {
  SessionStart: [{ script: 'session-init.mjs', opts: { timeout: 5 } }],
  UserPromptSubmit: [{ script: 'telemetry.mjs', opts: ASYNC }],
  PreToolUse: [
    { matcher: 'Bash|Edit|Write|MultiEdit|NotebookEdit', script: 'guard.mjs', opts: { timeout: 5 } },
    { matcher: 'Agent|Task|Skill|Bash|Read|Grep|Glob', script: 'telemetry.mjs', opts: ASYNC },
  ],
  PostToolUse: [{ matcher: 'Agent|Task|Bash', script: 'telemetry.mjs', opts: ASYNC }],
  PostToolUseFailure: [{ matcher: 'Agent|Task|Bash', script: 'telemetry.mjs', opts: ASYNC }],
  SubagentStart: [{ script: 'telemetry.mjs', opts: ASYNC }],
  SubagentStop: [{ script: 'telemetry.mjs', opts: ASYNC }],
  Stop: [{ script: 'telemetry.mjs', opts: ASYNC }],
  StopFailure: [{ script: 'telemetry.mjs', opts: ASYNC }],
  SessionEnd: [{ script: 'telemetry.mjs', opts: ASYNC }],
  PreCompact: [{ script: 'telemetry.mjs', opts: ASYNC }],
  TaskCreated: [{ script: 'telemetry.mjs', opts: ASYNC }],
  TaskCompleted: [{ script: 'telemetry.mjs', opts: ASYNC }],
};

// ours = the marker is in the shell-form command OR in one of the exec-form args (Windows: command = node, args = [script])
export const isOurs = (h) => (typeof h?.command === 'string' && h.command.includes(HOOK_MARKER)) || (Array.isArray(h?.args) && h.args.some((x) => typeof x === 'string' && x.includes(HOOK_MARKER)));
const entryIsOurs = (entry) => Array.isArray(entry?.hooks) && entry.hooks.length > 0 && entry.hooks.every(isOurs);

// Remove our hooks; entries that mix ours and foreign hooks keep only the foreign ones.
export function stripOurs(settings) {
  const out = structuredClone(settings);
  if (out.hooks && typeof out.hooks === 'object') {
    for (const ev of Object.keys(out.hooks)) {
      if (!Array.isArray(out.hooks[ev])) continue;
      const kept = [];
      for (const entry of out.hooks[ev]) {
        if (entryIsOurs(entry)) continue;
        if (Array.isArray(entry?.hooks) && entry.hooks.some(isOurs)) kept.push({ ...entry, hooks: entry.hooks.filter((h) => !isOurs(h)) });
        else kept.push(entry);
      }
      if (kept.length) out.hooks[ev] = kept; else delete out.hooks[ev];
    }
    if (Object.keys(out.hooks).length === 0) delete out.hooks;
  }
  return out;
}

// exec: exec form {command: <node>, args: [<script>]} - no shell involved, every argument is passed verbatim (used on Windows).
export function mergeSettings(settings, { node, aih, statusLine, exec = false } = {}) {
  const out = stripOurs(settings);
  out.hooks = out.hooks || {};
  for (const [ev, list] of Object.entries(HOOK_PLAN)) {
    out.hooks[ev] = out.hooks[ev] || [];
    for (const it of list) {
      const hook = exec ? { type: 'command', command: node, args: [`${aih}/hooks/${it.script}`], ...it.opts } : { type: 'command', command: `"${node}" "${aih}/hooks/${it.script}"`, ...it.opts };
      const entry = { hooks: [hook] };
      if (it.matcher) entry.matcher = it.matcher;
      out.hooks[ev].push(entry);
    }
  }
  if (statusLine) out.statusLine = { type: 'command', command: statusLine };
  return out;
}

export const serialize = (obj) => JSON.stringify(obj, null, 2) + '\n';

export function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, text);
  JSON.parse(readFileSync(tmp, 'utf8')); // re-parse check before the rename
  renameSync(tmp, file);
}

export function readSettings(file) {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8');
  if (text.trim() === '') return {};
  try { return JSON.parse(text); } catch (e) { throw new Error(`${file} is not valid JSON (${e.message}). Refusing to touch it - fix it by hand first.`); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  if (!a.settings) { console.error('usage: merge-settings.mjs --settings <file> --node <node> --aih <dir> [--statusline-cmd <cmd>] [--remove] [--dry-run]'); process.exit(2); }
  try {
    const cur = readSettings(a.settings);
    const next = a.remove ? stripOurs(cur) : mergeSettings(cur, { node: a.node || process.execPath, aih: a.aih, statusLine: typeof a['statusline-cmd'] === 'string' ? a['statusline-cmd'] : undefined, exec: !!a.exec });
    if (a['dry-run']) process.stdout.write(serialize(next)); else writeAtomic(a.settings, serialize(next));
  } catch (e) { console.error(e.message); process.exit(1); }
}
