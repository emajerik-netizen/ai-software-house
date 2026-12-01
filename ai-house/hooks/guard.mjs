#!/usr/bin/env node
// AI Software House - security guard (PreToolUse, synchronous). It does NOT bypass the native Claude Code confirmation,
// it only enforces it ("ask") or blocks the operation ("deny"). On its own error it does nothing (normal permissions apply).
// A safety net, not a sandbox: it catches common destructive shapes, not every possible one; Claude Code's own permissions still apply.
//   guard.mjs            -> Bash / Edit / Write rules (global)
//   guard.mjs docs-only  -> the agent may only write .md files and docs/ folders (analysts, documentation)
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { readStdin, emit, sanitize, projectOf, loadConfig } from './lib.mjs';
import { t } from '../lib/i18n.mjs';

const HOME = homedir();
const p = await readStdin();
const mode = process.argv[2] || 'default';
const ti = p.tool_input || {};
const cfg = loadConfig();
const port = String(Number(cfg.dashboard?.port) || 4520);

const DENY = [
  // remote code execution shapes: download piped into an interpreter, process/command substitution of a download
  [/\b(curl|wget)\b[^\n]*\|\s*(sudo\s+(-\S+\s+)*)?(env\s+(\S+=\S*\s+)*)?(\S*\/)?(sh|bash|zsh|python3?|node)\b/, 'guard.deny.pipe_shell'],
  [/\b(sh|bash|zsh|source|\.)\s+(-\w+\s+)*<\(\s*(curl|wget)\b/, 'guard.deny.pipe_shell'],
  [/\b(eval|sh|bash|zsh)\b[^\n|;]*(\$\(|`)\s*(curl|wget)\b/, 'guard.deny.pipe_shell'],
];

// --- rm analysis: split into simple commands, tokenize with quotes, check EVERY target ---
function tokenize(seg) {
  const out = []; let cur = null; let q = null;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < seg.length) cur += seg[++i]; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur = cur ?? ''; continue; }
    if (c === '\\' && i + 1 < seg.length) { cur = (cur ?? '') + seg[++i]; continue; }
    if (/\s/.test(c)) { if (cur !== null) { out.push(cur); cur = null; } continue; }
    cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return out;
}
function expand(tok) {
  return tok.replace(/^~(?=\/|$)/, HOME).replace(/\$\{HOME\}|\$HOME(?![\w])/g, HOME);
}
// returns 'deny' | 'ask' | null for the rm commands found in cmd
function rmVerdict(cmd) {
  let verdict = null;
  const cwd = p.cwd ? resolve(p.cwd) : null;
  for (const seg of cmd.split(/&&|\|\||[;&|\n]|\$\(|`|\(|\)/)) {
    const toks = tokenize(seg);
    const i = toks.findIndex((x) => /^(\S*\/)?rm$/.test(x));
    if (i < 0) continue;
    let recursive = false; const targets = []; let endOpts = false;
    for (const x of toks.slice(i + 1)) {
      if (!endOpts && x === '--') { endOpts = true; continue; }
      if (!endOpts && x.startsWith('--')) { if (x === '--recursive') recursive = true; continue; }
      if (!endOpts && /^-[a-zA-Z]+$/.test(x)) { if (/[rR]/.test(x)) recursive = true; continue; }
      targets.push(x);
    }
    if (!recursive) continue;
    for (const raw of targets) {
      let t0 = expand(raw);
      if (/\$|`/.test(t0)) { verdict = verdict || 'ask'; continue; } // unresolvable variable
      t0 = t0.replace(/\/(\*|\.)?$/, '').replace(/\/+$/, '') || '/';
      const abs = resolve(cwd || '.', t0);
      const parts = abs.split('/').filter(Boolean);
      const isRoot = abs === '/';
      const isHomeParent = parts.length <= 2 && parts.length >= 1 && /^(Users|home)$/.test(parts[0]);
      if (isRoot || isHomeParent || abs === resolve(HOME) || resolve(HOME).startsWith(abs + '/')) return 'deny';
      if (!cwd || !(abs === cwd || abs.startsWith(cwd + '/'))) verdict = verdict || 'ask';
    }
  }
  return verdict;
}
const ASK = [
  [/\b(Add-PnPApp\b[^\n]*-Publish|Publish-PnPApp|Install-PnPApp|m365\s+spo\s+app\s+(deploy|install|add)|pac\s+(solution\s+import|pages\s+upload)|vercel\b[^\n]*--prod|npm\s+publish|gh\s+release\s+create)/i, 'guard.ask.deploy'],
  [/\b((Grant|Set|Add)-PnP\w*(Permission|SiteCollectionAdmin|GroupMember|RoleAssignment)\w*|New-Mg\w*(Oauth2PermissionGrant|AppRoleAssignment)\w*|m365\s+(spo|entra|aad)\b[^\n]*(grant|permission|role))/i, 'guard.ask.permissions'],
  [/\bRemove-PnP(List|ListItem|Site|Web|Field|ContentType|File|Folder|Group|Tenant\w*)\b/i, 'guard.ask.sharepoint_delete'],
  [/\b(DROP\s+(TABLE|SCHEMA|DATABASE|POLICY|FUNCTION)|TRUNCATE\s+|ALTER\s+TABLE\s+\S+\s+DROP|DELETE\s+FROM\s+[\w."]+\s*(;|'|"|$))/i, 'guard.ask.db_destructive'],
  [/\bgit\s+(push\b[^\n]*(--force\b|--force-with-lease\b|\s-f\b)|reset\s+--hard|clean\s+-[a-z]*f|branch\s+-D)/, 'guard.ask.git_irreversible'],
  [/\bcurl\b[^\n]*-X\s*DELETE/i, 'guard.ask.http_delete'],
  [/\b(az\s+(webapp\s+deploy|functionapp\s+deployment|deployment\s+(group|sub)\s+create)|firebase\s+deploy|netlify\s+deploy\b[^\n]*--prod|fly(ctl)?\s+deploy|kubectl\s+(apply|delete)|terraform\s+(apply|destroy)|docker\s+push|wrangler\s+(deploy|publish))\b/i, 'guard.ask.deploy'],
];

function decide(decision, key) {
  const reason = t(key);
  emit({ type: decision === 'deny' ? 'approval.denied' : 'approval.requested', session_id: p.session_id, agent_id: p.agent_id, agent_type: p.agent_type,
    project: projectOf(p.cwd || '', cfg).key, source: 'hook:guard', quality: 'MEASURED', meta: { tool: p.tool_name, reason: sanitize(reason, 100) } });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: t('guard.prefix') + reason } }));
  process.exit(0);
}

try {
  if (p.tool_name === 'Bash') {
    const cmd = String(ti.command || '');
    for (const [re, why] of DENY) if (re.test(cmd)) decide('deny', why);
    const rmv = rmVerdict(cmd);
    if (rmv === 'deny') decide('deny', 'guard.deny.rm_home');
    // a subagent must not control agents through the local dashboard API or rewrite their configuration through the shell
    if (p.agent_id && new RegExp(`(127\\.0\\.0\\.1|localhost):${port}/api/agents`).test(cmd)) decide('deny', 'guard.deny.dashboard_api');
    if (p.agent_id && /(\.claude\/agents|\.claude\/ai-house\/(config\.json|manual\.json|audit\.jsonl|backups|org\.custom\.json))/.test(cmd) && /(>|tee|mv|cp|rm|sed -i|perl -i|python|node)/.test(cmd)) decide('deny', 'guard.deny.agent_config_shell');
    // a subagent must not change the model map, the mode or stop the Control Center through the CLI (reading / progress / items stay allowed)
    // also catches wrapper / quoted forms: bash -c 'aih models reset', aih 'models' set …, "aih" "mode" MAX
    if (p.agent_id && /(house\.mjs|(^|[\s\/;&|(`'"])aih)["']?\s+["']?(models["']?\s+["']?(set|reset|detect)\b|mode\b|dashboard\b[^\n]*--stop)/.test(cmd)) decide('deny', 'guard.deny.house_cli');
    if (rmv === 'ask') decide('ask', 'guard.ask.rm_outside');
    for (const [re, why] of ASK) {
      if (!re.test(cmd)) continue;
      decide('ask', why);
    }
  } else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(p.tool_name)) {
    const fp = resolve(String(ti.file_path || ti.notebook_path || '').replace(/^~/, HOME));
    if (mode === 'docs-only' && !/\.(md|mdx)$/i.test(fp) && !/\/docs\//.test(fp)) decide('deny', 'guard.deny.docs_only');
    if (p.agent_id && (fp === resolve(HOME, '.claude/settings.json') || fp.startsWith(resolve(HOME, '.claude/ai-house/hooks')))) decide('deny', 'guard.deny.settings');
    if (p.agent_id && (fp.startsWith(resolve(HOME, '.claude/agents')) || ['config.json', 'manual.json', 'audit.jsonl', 'org.custom.json'].some((f) => fp === resolve(HOME, '.claude/ai-house', f)) || fp.startsWith(resolve(HOME, '.claude/ai-house/backups')))) decide('deny', 'guard.deny.agent_files');
    if (/\/\.env(\.[\w-]+)?$/.test(fp) && !/\.env\.example$/.test(fp)) decide('ask', 'guard.ask.env_write');
  }
} catch { /* on a guard error the normal permissions apply */ }
process.exit(0);
