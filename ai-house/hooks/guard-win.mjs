// AI Software House - guard rules for Windows shapes (PowerShell, cmd.exe, Git Bash drive paths). Pure functions, no I/O.
// Used by guard.mjs on every platform (a Windows command can be proposed on any OS; the path logic always uses path.win32 so it is unit-tested on macOS/Linux).
// A safety net, not a sandbox: it catches common destructive / remote-exec shapes; Claude Code's own permissions still apply.
import path from 'node:path';

const W = path.win32;
const lc = (s) => String(s).toLowerCase();

// ---- quote-aware splitting and tokenizing (PowerShell/cmd: a backslash is a path separator, not an escape) ----
export function splitSegments(cmd) {
  const out = []; let cur = ''; let q = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '`' && i + 1 < cmd.length) { cur += c + cmd[++i]; continue; }
    if (c === '$' && cmd[i + 1] === '{') { const e = cmd.indexOf('}', i); if (e > 0) { cur += cmd.slice(i, e + 1); i = e; continue; } } // ${env:NAME} is a variable, not a script block
    if (';&|\n(){}'.includes(c)) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
export function tokenizeWin(seg) {
  const out = []; let cur = null; let q = null;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (q) { if (c === q) { if (seg[i + 1] === q) { cur += q; i++; } else q = null; } else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur = cur ?? ''; continue; }
    if (c === '`' && i + 1 < seg.length) { cur = (cur ?? '') + seg[++i]; continue; }
    if (/\s/.test(c)) { if (cur !== null) { out.push(cur); cur = null; } continue; }
    cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return out;
}
const baseName = (tok) => lc(tok.replace(/^.*[\\/]/, '')).replace(/\.(exe|cmd|bat|com)$/, '');

const DELETERS = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir']);
const CMD_STYLE = new Set(['del', 'erase', 'rd', 'rmdir']);
const POWERSHELLS = new Set(['powershell', 'pwsh']);
const SHELL_C = new Set(['bash', 'sh']);

const HOME_TOKEN = /^(~|\$\{?HOME\}?|\$\{?env:USERPROFILE\}?|%USERPROFILE%|\$\{?env:HOMEPATH\}?|%HOMEPATH%|\$\{?env:HOMEDRIVE\}?\$\{?env:HOMEPATH\}?|%HOMEDRIVE%%HOMEPATH%)(?=[\\/]|$)/i;
const SYS_TOKENS = [[/^(\$\{?env:SystemDrive\}?|%SystemDrive%)/i, 'C:'], [/^(\$\{?env:(SystemRoot|windir)\}?|%(SystemRoot|windir)%)/i, 'C:\\Windows'],
  [/^(\$\{?env:ProgramFiles\}?|%ProgramFiles%)/i, 'C:\\Program Files'], [/^(\$\{?env:ProgramData\}?|%ProgramData%)/i, 'C:\\ProgramData']];
const SYSTEM_DIRS = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'system volume information']);
const WIN_SHAPED = /^[a-zA-Z]:|^\\|\\|\$\{?env:|%\w+%/;

const isWinAbs = (p) => /^[a-zA-Z]:[\\/]/.test(p) || /^\\\\/.test(p);

// target -> 'deny' | 'ask' | null.  ctx: { cwd, home, isWinHost }
export function targetVerdict(raw, ctx) {
  let t = String(raw).trim();
  if (t === '') return null;
  const cwdAbs = ctx.cwd && isWinAbs(ctx.cwd) ? W.resolve(ctx.cwd) : null;
  const homeAbs = ctx.home && isWinAbs(ctx.home) ? W.resolve(ctx.home) : null;
  const PLACEHOLDER_HOME = 'C:\\Users\\__home__';
  const hm = HOME_TOKEN.exec(t);
  if (hm) t = (homeAbs || PLACEHOLDER_HOME) + t.slice(hm[0].length);
  else {
    for (const [re, val] of SYS_TOKENS) { const m = re.exec(t); if (m) { t = val + t.slice(m[0].length); break; } }
    const pw = /^(\$\{?PWD\}?|\$\{?pwd\}?)(?=[\\/]|$)/.exec(t);
    if (pw && cwdAbs) t = cwdAbs + t.slice(pw[0].length);
  }
  if (/\$|%[^%\\/]+%|`/.test(t)) return 'ask'; // an unresolvable variable
  if (/^(hklm|hkcu|hkcr|hku|hkey_[a-z_]+):/i.test(t)) return /^[a-z_]+:[\\/]*\*?$/i.test(t) ? 'deny' : 'ask'; // registry provider
  if (ctx.isWinHost) t = t.replace(/^\/([a-zA-Z])(?=[\\/]|$)/, '$1:'); // Git Bash /c/Users -> c:/Users (only on a Windows host)
  t = t.replace(/\//g, '\\');
  t = t.replace(/(\\+(\*|\.)?)+$/, ''); // trailing \, \*, \.
  let abs;
  if (t === '') abs = W.resolve(cwdAbs ? W.parse(cwdAbs).root : 'C:\\'); // was "/" or "\": the root of the current drive
  else if (/^[a-zA-Z]:$/.test(t)) abs = t + '\\';
  else if (isWinAbs(t)) abs = W.resolve(t);
  else if (/^\\(?!\\)/.test(t)) abs = W.resolve(cwdAbs ? W.parse(cwdAbs).root : 'C:\\', t);
  else if (/^[a-zA-Z]:/.test(t)) return 'ask'; // drive-relative
  else if (cwdAbs) abs = W.resolve(cwdAbs, t);
  else return 'ask';
  const root = W.parse(abs).root;
  if (lc(abs) === lc(root)) return 'deny';
  const parts = abs.slice(root.length).split('\\').filter(Boolean).map(lc);
  if (/^\\\\/.test(abs)) return cwdAbs && isUnder(cwdAbs, abs) ? null : 'ask'; // UNC: \\server\share itself is the root (denied above)
  if (parts[0] === 'users' && parts.length <= 2) return 'deny';
  if (parts.length === 1 && SYSTEM_DIRS.has(parts[0])) return 'deny';
  if (parts[0] === 'windows' && parts[1] === 'system32' && parts.length <= 2) return 'deny';
  const h = homeAbs ? lc(homeAbs) : null; const a = lc(abs);
  if (h && (a === h || h.startsWith(a + '\\'))) return 'deny';
  if (cwdAbs && (lc(cwdAbs) === a || isUnder(cwdAbs, abs))) return null;
  return 'ask';
}
const isUnder = (base, target) => { const r = W.relative(W.resolve(base), W.resolve(target)); return r !== '' && r !== '..' && !r.startsWith('..\\') && !W.isAbsolute(r); };

// delete commands in cmd -> 'deny' | 'ask' | null
function deleteVerdict(toks, i, ctx) {
  const name = baseName(toks[i]); let recursive = false; const targets = []; let expect = false; let skip = false;
  for (const x of toks.slice(i + 1)) {
    if (skip) { skip = false; continue; }
    if (expect) { targets.push(...x.split(',')); expect = false; continue; }
    const l = lc(x);
    if (/^-(path|literalpath|lp|pa|pat|lit\w*)$/.test(l)) { expect = true; continue; }
    if (/^-(include|exclude|filter|erroraction|ea|stream|credential|inc\w*|exc\w*|fil\w*|errora\w*)$/.test(l)) { skip = true; continue; }
    if (CMD_STYLE.has(name) && /^\/[a-z?](:\S*)?$/.test(l)) { if (l === '/s') recursive = true; continue; }
    if (l.startsWith('--')) { if (l === '--recursive') recursive = true; continue; }
    if (/^-[a-z]+:?\S*$/.test(l)) {
      const f = l.replace(/^-/, '').replace(/:.*$/, '');
      if ('recurse'.startsWith(f) || /^[rfivdi]*r[rfivdi]*$/.test(f)) recursive = true;
      continue;
    }
    targets.push(...x.split(','));
  }
  if (!recursive) return null;
  let verdict = null;
  for (const tg of targets) {
    // plain POSIX-shaped rm targets are judged by the POSIX rules in guard.mjs (on every host); here only Windows-shaped ones (and ~ / Git Bash /c/... on a Windows host)
    if (name === 'rm' && !(WIN_SHAPED.test(tg) || (ctx.isWinHost && (HOME_TOKEN.test(tg) || /^\/[a-zA-Z](\/|$)/.test(tg))))) continue;
    const v = targetVerdict(tg, ctx);
    if (v === 'deny') return 'deny';
    if (v === 'ask') verdict = 'ask';
  }
  return verdict;
}

// walks the commands in cmd (recursing into powershell -c "...", cmd /c "...", bash -c "...") -> { verdict, why } for deletions + inline rules
export function deletionVerdict(cmd, ctx, depth = 0) {
  let verdict = null; let why = null;
  for (const seg of splitSegments(cmd)) {
    const toks = tokenizeWin(seg);
    for (let i = 0; i < Math.min(toks.length, 4); i++) {
      const n = baseName(toks[i]);
      if (DELETERS.has(n)) { const v = deleteVerdict(toks, i, ctx); if (v === 'deny') return { verdict: 'deny', why: 'guard.deny.rm_home' }; if (v === 'ask') { verdict = 'ask'; why = 'guard.ask.rm_outside'; } break; }
      const isPs = POWERSHELLS.has(n); const isCmd = n === 'cmd'; const isSh = SHELL_C.has(n);
      if ((isPs || isCmd || isSh) && depth < 3) {
        const j = toks.findIndex((x, k) => k > i && (isCmd ? /^\/[ck]$/i.test(x) : isSh ? /^-[a-z]*c$/.test(x) : /^-c(o(m(m(a(nd?)?)?)?)?)?$/i.test(x)));
        if (j >= 0) { const r = deletionVerdict(toks.slice(j + 1).join(' '), ctx, depth + 1); if (r.verdict === 'deny') return r; if (r.verdict === 'ask') { verdict = 'ask'; why = r.why; } }
        break;
      }
    }
  }
  return { verdict, why };
}

// ---- regex rules on the whole command (case-insensitive, both slashes) ----
const DOWNLOAD = /\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl(\.exe)?|wget(\.exe)?|bitsadmin|certutil(\.exe)?\b[^\n]*-urlcache|start-bitstransfer)\b|downloadstring|downloadfile|net\.webclient|system\.net\.http/i;
const IEX = /(^|[\s;|&(`"'$])(iex|invoke-expression)(?![\w-])/i;
export const WIN_DENY = [
  // download piped into an interpreter / invoke-expression, iex (iwr ...), iex of a download in any order
  [(c) => DOWNLOAD.test(c) && IEX.test(c), 'guard.deny.pipe_shell'],
  [(c) => /\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl(\.exe)?|wget(\.exe)?)\b[^\n]*\|\s*(&\s*)?(powershell|pwsh|cmd|mshta|wscript|cscript|rundll32|regsvr32)(\.exe)?(\s|$)/i.test(c), 'guard.deny.pipe_shell'],
  [(c) => /\b(mshta|regsvr32|rundll32|wscript|cscript)(\.exe)?\b[^\n]*https?:\/\//i.test(c), 'guard.deny.pipe_shell'],
  // powershell -c "...iex..." (the body invokes an expression string), -EncodedCommand in any abbreviation
  [(c) => /\b(powershell|pwsh)(\.exe)?\b[^\n]*\s-c(o(m(m(a(nd?)?)?)?)?)?[\s:]+[^\n]*(^|[\s;|&(`"'$])(iex|invoke-expression)(?![\w-])/i.test(c), 'guard.deny.pipe_shell'],
  [(c) => /\b(powershell|pwsh)(\.exe)?\b[^\n]*\s-(e|ec|en[a-z]*)(\s|:)/i.test(c), 'guard.deny.encoded_command'],
  // Set-ExecutionPolicy Unrestricted / Bypass for the machine (default scope = LocalMachine)
  [(c) => /\bset-executionpolicy\b/i.test(c) && /\b(unrestricted|bypass)\b/i.test(c) && !/-scope[\s:]+(process|currentuser)\b/i.test(c), 'guard.deny.exec_policy'],
  // registry hive roots / HKLM top keys, formatting and wiping disks, shadow copies
  [(c) => /\breg(\.exe)?\s+delete\s+("?)(hklm|hkey_local_machine)([\\/]+(software|system|sam|security|hardware))?("?)(\s|$)/i.test(c) || /\breg(\.exe)?\s+delete\s+"?(hkcu|hkey_current_user|hklm|hkey_local_machine|hkcr|hku)"?(\s|$)/i.test(c), 'guard.deny.reg_delete'],
  [(c) => /(^|[\s;&|(])format(\.com)?\s+[a-z]:/i.test(c) || /\b(format-volume|clear-disk|remove-partition|initialize-disk)\b/i.test(c) || /\bvssadmin(\.exe)?\s+delete\s+shadows\b/i.test(c) || /\bwmic\b[^\n]*shadowcopy[^\n]*delete/i.test(c), 'guard.deny.disk_ops'],
];
export const WIN_ASK = [
  [/\bset-executionpolicy\b/i, 'guard.ask.exec_policy'],
  [/\breg(\.exe)?\s+delete\b/i, 'guard.ask.reg_delete'],
  [/(^|[\s;&|(])diskpart(\.exe)?(\s|$)/i, 'guard.ask.diskpart'],
  [/\b(set|add)-mppreference\b|\bdisable-windowsoptionalfeature\b[^\n]*defender|\bsc(\.exe)?\s+(stop|config|delete)\s+windefend/i, 'guard.ask.defender'],
  // Azure / .NET / IIS deployments and cloud deletions
  [/(^|[\s;&|(])func(\.exe)?\s+azure\s+functionapp\s+publish\b|\bdotnet\s+publish\b[^\n]*[-\/]p(roperty)?:\s*PublishProfile|\bmsdeploy(\.exe)?\b|\bpublish-azwebapp\b|\bpublish-azwebapp\w*|\bnew-azresourcegroupdeployment\b|\bnew-azdeployment\b|\bstart-azdeployment\b/i, 'guard.ask.deploy'],
  [/\baz(\.cmd)?\s+(?:\S+\s+)*(deploy|up|publish)\b/i, 'guard.ask.deploy'],
  [/\baz(\.cmd)?\s+(?:\S+\s+)*delete\b|\bremove-az\w+\b/i, 'guard.ask.cloud_delete'],
];
export function winRegexVerdict(cmd) {
  for (const [fn, why] of WIN_DENY) if (fn(cmd)) return { verdict: 'deny', why };
  for (const [re, why] of WIN_ASK) if (re.test(cmd)) return { verdict: 'ask', why };
  return { verdict: null, why: null };
}

// everything for a Bash-tool command: deletions first (deny wins), then the regex rules
export function winVerdict(cmd, ctx) {
  const d = deletionVerdict(cmd, ctx);
  if (d.verdict === 'deny') return d;
  const r = winRegexVerdict(cmd);
  if (r.verdict === 'deny') return r;
  return d.verdict ? d : r;
}

// ---- Edit/Write file rules, path logic per platform ----
// returns { verdict: 'deny'|'ask'|null, why }
export function fileVerdict({ filePath, home, mode = 'default', isAgent = false, platform = process.platform }) {
  const api = platform === 'win32' ? path.win32 : path.posix;
  const key = (p) => { const r = api.resolve(String(p)); return platform === 'win32' ? lc(r.replace(/\\/g, '/')) : r; };
  const expand = (p) => String(p).replace(/^~(?=[\\/]|$)/, home);
  const fp = key(expand(filePath));
  const H = (...x) => key(api.resolve(home, ...x));
  if (mode === 'docs-only' && !/\.(md|mdx)$/i.test(fp) && !/\/docs\//.test(fp)) return { verdict: 'deny', why: 'guard.deny.docs_only' };
  if (isAgent && (fp === H('.claude/settings.json') || fp.startsWith(H('.claude/ai-house/hooks')))) return { verdict: 'deny', why: 'guard.deny.settings' };
  if (isAgent && (fp.startsWith(H('.claude/agents')) || ['config.json', 'manual.json', 'audit.jsonl', 'org.custom.json'].some((f) => fp === H('.claude/ai-house', f)) || fp.startsWith(H('.claude/ai-house/backups')))) return { verdict: 'deny', why: 'guard.deny.agent_files' };
  if (/\/\.env(\.[\w-]+)?$/.test(fp) && !/\.env\.example$/.test(fp)) return { verdict: 'ask', why: 'guard.ask.env_write' };
  return { verdict: null, why: null };
}
