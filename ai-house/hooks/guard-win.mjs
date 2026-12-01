// AI Software House - guard rules for Windows shapes (PowerShell, cmd.exe, Git Bash drive paths). Pure functions, no I/O.
// Used by guard.mjs on every platform (a Windows command can be proposed on any OS; the path logic always uses path.win32 so it is unit-tested on macOS/Linux).
// A safety net, not a sandbox: it catches common destructive / remote-exec shapes; Claude Code's own permissions still apply.
import path from 'node:path';
import { realpathSync, statSync } from 'node:fs';

const W = path.win32;
const lc = (s) => String(s).toLowerCase();

// ---- quote-aware splitting and tokenizing (PowerShell/cmd: a backslash is a path separator, not an escape) ----
// parens=false keeps (...) sub-expressions inside the segment (so `-Path (Resolve-Path ~)` stays one command); parens=true also splits on ( ) like a statement list.
export function splitSegments(cmd, parens = true) {
  const out = []; let cur = ''; let q = null;
  const seps = parens ? ';&|\n(){}' : ';&|\n{}';
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '`' && i + 1 < cmd.length) { cur += c + cmd[++i]; continue; }
    if (c === '$' && cmd[i + 1] === '{') { const e = cmd.indexOf('}', i); if (e > 0) { cur += cmd.slice(i, e + 1); i = e; continue; } } // ${env:NAME} is a variable, not a script block
    if (seps.includes(c)) { out.push(cur); cur = ''; continue; }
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
// cmd.exe accepts `rd/s/q C:\x` and `/s/q`: split the glued switches into separate tokens
function expandCmdSwitches(toks) {
  const out = [];
  for (const t of toks) {
    const g = /^(rd|rmdir|del|erase)((?:\/[a-z?](?::[^\/\s]*)?)+)$/i.exec(t);
    if (g) { out.push(g[1], ...g[2].split('/').filter(Boolean).map((x) => '/' + x)); continue; }
    if (/^(?:\/[a-z?](?::[^\/\s]*)?){2,}$/i.test(t)) { out.push(...t.split('/').filter(Boolean).map((x) => '/' + x)); continue; }
    out.push(t);
  }
  return out;
}

const DELETERS = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir']);
const CMD_STYLE = new Set(['del', 'erase', 'rd', 'rmdir']);
const POWERSHELLS = new Set(['powershell', 'pwsh']);
const SHELL_C = new Set(['bash', 'sh']);
const PS_VALUE_FLAGS = /^-(executionpolicy|ep|windowstyle|w|version|v|inputformat|outputformat|configurationname|workingdirectory|wd|psconsolefile|custompipename|settingsfile)$/i;

const HOME_TOKEN = /^(~|\$\{?HOME\}?|\$\{?env:USERPROFILE\}?|%USERPROFILE%|\$\{?env:HOMEPATH\}?|%HOMEPATH%|\$\{?env:HOMEDRIVE\}?\$\{?env:HOMEPATH\}?|%HOMEDRIVE%%HOMEPATH%)(?=[\\/]|$)/i;
const SYS_TOKENS = [[/^(\$\{?env:SystemDrive\}?|%SystemDrive%)/i, 'C:'], [/^(\$\{?env:(SystemRoot|windir)\}?|%(SystemRoot|windir)%)/i, 'C:\\Windows'],
  [/^(\$\{?env:ProgramFiles\}?|%ProgramFiles%)/i, 'C:\\Program Files'], [/^(\$\{?env:ProgramData\}?|%ProgramData%)/i, 'C:\\ProgramData']];
const SYSTEM_DIRS = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'system volume information']);
const WIN_SHAPED = /^[a-zA-Z]:|^\\|\\|\$\{?env:|%\w+%/;
// on a POSIX host a backslash is just an escape (`./my\ dir`): only drive / UNC / %VAR% / $env: forms are Windows-shaped there
const WIN_SHAPED_POSIX_HOST = /^[a-zA-Z]:|^\\\\|\$\{?env:|%\w+%/;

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
  if (/\$|%[^%\\/]+%|`|^\(/.test(t)) return 'ask'; // an unresolvable variable or sub-expression ("Program Files (x86)" has parens in the middle and is a real folder)
  if (/^(hklm|hkcu|hkcr|hku|hkey_[a-z_]+):/i.test(t)) return /^[a-z_]+:[\\/]*\*?$/i.test(t) ? 'deny' : 'ask'; // registry provider
  if (ctx.isWinHost) t = t.replace(/^\/([a-zA-Z])(?=[\\/]|$)/, '$1:'); // Git Bash /c/Users -> c:/Users (only on a Windows host)
  t = t.replace(/\//g, '\\');
  t = t.replace(/^\\\\[?.]\\/, ''); // \\?\C:\x and \\.\C:\x (device / long-path prefix)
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

const PATH_PARAM = /^(path|literalpath|lp|pa|pat|lit\w*)$/;
const VALUE_PARAM = /^(include|exclude|filter|erroraction|ea|stream|credential|inc\w*|exc\w*|fil\w*|errora\w*)$/;

// delete commands in cmd -> 'deny' | 'ask' | null
function deleteVerdict(toks, i, ctx) {
  const name = baseName(toks[i]); let recursive = false; const targets = []; let expect = false; let skip = false;
  for (const x of toks.slice(i + 1)) {
    if (skip) { skip = false; continue; }
    if (expect) { targets.push(...x.split(',')); expect = false; continue; }
    const l = lc(x);
    const pv = /^-([a-z]+):(.+)$/i.exec(x); // -Path:C:\x (parameter and value in one token)
    if (pv && PATH_PARAM.test(lc(pv[1]))) { targets.push(...pv[2].split(',')); continue; }
    if (/^-([a-z]+):?$/.test(l) && PATH_PARAM.test(l.replace(/^-/, '').replace(/:$/, ''))) { expect = true; continue; }
    if (VALUE_PARAM.test(l.replace(/^-/, '').replace(/:$/, '')) && l.startsWith('-') && !l.includes(':')) { skip = true; continue; }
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
  // a recursive delete with no literal target (input comes from a pipeline) cannot be judged
  if (targets.length === 0 && name !== 'rm') return 'ask';
  let verdict = null;
  const shaped = ctx.isWinHost ? WIN_SHAPED : WIN_SHAPED_POSIX_HOST;
  for (const tg of targets) {
    // plain POSIX-shaped rm targets are judged by the POSIX rules in guard.mjs (on every host); here only Windows-shaped ones (and ~ / Git Bash /c/... on a Windows host)
    if (name === 'rm' && !(shaped.test(tg) || (ctx.isWinHost && (HOME_TOKEN.test(tg) || /^\/[a-zA-Z](\/|$)/.test(tg))))) continue;
    const v = targetVerdict(tg, ctx);
    if (v === 'deny') return 'deny';
    if (v === 'ask') verdict = 'ask';
  }
  return verdict;
}

// the command body a shell wrapper runs: powershell -c "..." / powershell "..." / powershell -NoProfile Remove-Item ... / cmd /c "..." / cmd /c"..." / bash -c "..."
function wrapperBody(toks, i, kind) {
  if (kind === 'cmd') {
    const j = toks.findIndex((x, k) => k > i && /^\/[ck]/i.test(x));
    if (j < 0) return null;
    return [toks[j].slice(2), ...toks.slice(j + 1)].join(' ').replace(/\^/g, ''); // /c"rd ..." glues the first word; ^ is cmd's escape character
  }
  if (kind === 'sh') {
    const j = toks.findIndex((x, k) => k > i && /^-[a-z]*c$/.test(x));
    return j < 0 ? null : toks.slice(j + 1).join(' ');
  }
  for (let k = i + 1; k < toks.length; k++) {
    const l = lc(toks[k]);
    if (/^-c(o(m(m(a(nd?)?)?)?)?)?$/.test(l)) return toks.slice(k + 1).join(' ');
    const cc = /^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?:(.*)$/is.exec(toks[k]); // -Command:"..." / -c:"..." (value glued after the colon)
    if (cc) return [cc[1], ...toks.slice(k + 1)].join(' ');
    if (/^-(file|f)$/.test(l)) return null; // runs a script file, not a command string
    if (PS_VALUE_FLAGS.test(l)) { k++; continue; }
    if (l.startsWith('-')) continue;
    return toks.slice(k).join(' '); // first non-flag argument = the command
  }
  return null;
}

// walks the commands in cmd (recursing into powershell / cmd / bash bodies) -> { verdict, why } for deletions
export function deletionVerdict(cmd, ctx, depth = 0) {
  let verdict = null; let why = null;
  const consider = (r) => { if (r.verdict === 'ask' && !verdict) { verdict = 'ask'; why = r.why; } };
  for (const parens of [false, true]) {
    for (const seg of splitSegments(cmd, parens)) {
      const toks = expandCmdSwitches(tokenizeWin(seg));
      for (let i = 0; i < Math.min(toks.length, 4); i++) {
        const n = baseName(toks[i]);
        if (DELETERS.has(n)) { const v = deleteVerdict(toks, i, ctx); if (v === 'deny') return { verdict: 'deny', why: 'guard.deny.rm_home' }; if (v === 'ask') consider({ verdict: 'ask', why: 'guard.ask.rm_outside' }); break; }
        const kind = POWERSHELLS.has(n) ? 'ps' : n === 'cmd' ? 'cmd' : SHELL_C.has(n) ? 'sh' : null;
        if (kind && depth < 3) {
          const body = wrapperBody(toks, i, kind);
          if (body) { const r = deletionVerdict(body, ctx, depth + 1); if (r.verdict === 'deny') return r; consider(r); }
          break;
        }
      }
    }
  }
  return { verdict, why };
}

// ---- regex rules (case-insensitive, both slashes) ----
const DOWNLOAD = /\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl(\.exe)?|wget(\.exe)?|bitsadmin|certutil(\.exe)?\b[^\n]*-urlcache|start-bitstransfer)\b|downloadstring|downloadfile|net\.webclient|system\.net\.http/i;
const IEX = /(^|[\s;|&(`"'$])(iex|invoke-expression)(?![\w-])/i;
// a powershell invocation as the command of ONE segment (so `grep powershell . | sed -e ...` is not mistaken for -EncodedCommand)
const psSegments = (cmd) => splitSegments(cmd, false).map(tokenizeWin).filter((t) => t.slice(0, 3).some((x) => POWERSHELLS.has(baseName(x))));
const ENC = /^-(e|ec|en[a-z]*)(:.*)?$/i;
const CMDARG = /^-c(o(m(m(a(nd?)?)?)?)?)?(:.*)?$/i;

export const WIN_DENY = [
  // download piped into an interpreter / invoke-expression, iex (iwr ...), iex of a download in any order
  [(c) => DOWNLOAD.test(c) && IEX.test(c), 'guard.deny.pipe_shell'],
  [(c) => /\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl(\.exe)?|wget(\.exe)?)\b[^\n]*\|\s*(&\s*)?(powershell|pwsh|cmd|mshta|wscript|cscript|rundll32|regsvr32)(\.exe)?(\s|$)/i.test(c), 'guard.deny.pipe_shell'],
  [(c) => /\b(mshta|regsvr32|rundll32|wscript|cscript)(\.exe)?\b[^\n]*https?:\/\//i.test(c), 'guard.deny.pipe_shell'],
  // powershell -c "...iex..." (the body invokes an expression string)
  [(c) => psSegments(c).some((t) => { const k = t.findIndex((x) => CMDARG.test(x)); return k >= 0 && IEX.test(' ' + [t[k].replace(/^[^:]*:?/, ''), ...t.slice(k + 1)].join(' ')); }), 'guard.deny.pipe_shell'],
  // -EncodedCommand in any abbreviation, in the arguments of the same powershell command
  [(c) => psSegments(c).some((t) => t.some((x) => ENC.test(x))), 'guard.deny.encoded_command'],
  // Set-ExecutionPolicy Unrestricted / Bypass for the machine (default scope = LocalMachine)
  [(c) => /\bset-executionpolicy\b/i.test(c) && /\b(unrestricted|bypass)\b/i.test(c) && !/-scope[\s:]+(process|currentuser)\b/i.test(c), 'guard.deny.exec_policy'],
  // registry hive roots / HKLM top keys, formatting and wiping disks, shadow copies
  [(c) => /\breg(\.exe)?\s+delete\s+("?)(hklm|hkey_local_machine)([\\/]+(software|system|sam|security|hardware))?("?)(\s|$)/i.test(c) || /\breg(\.exe)?\s+delete\s+"?(hkcu|hkey_current_user|hklm|hkey_local_machine|hkcr|hku)"?(\s|$)/i.test(c), 'guard.deny.reg_delete'],
  [(c) => /(^|[\s;&|(])format(\.com)?\s+[a-z]:/i.test(c) || /\b(format-volume|clear-disk|remove-partition|initialize-disk)\b/i.test(c) || /\bvssadmin(\.exe)?\s+delete\s+shadows\b/i.test(c) || /\bwmic\b[^\n]*shadowcopy[^\n]*delete/i.test(c), 'guard.deny.disk_ops'],
];
// az / az.cmd must START a command segment (a commit message that mentions "az ... delete" is not an az call)
const AZ_START = /^\s*(?:&\s*)?"?az(?:\.cmd)?"?\s+/i;
const AZ_DEPLOY = /^\s*(?:&\s*)?"?az(?:\.cmd)?"?\s+(?:\S+\s+)*(deploy|up|publish)\b/i;
const AZ_DELETE = /^\s*(?:&\s*)?"?az(?:\.cmd)?"?\s+(?:\S+\s+)*delete\b/i;
export const WIN_ASK = [
  [/\bset-executionpolicy\b/i, 'guard.ask.exec_policy'],
  [/\breg(\.exe)?\s+delete\b/i, 'guard.ask.reg_delete'],
  [/(^|[\s;&|(])diskpart(\.exe)?(\s|$)/i, 'guard.ask.diskpart'],
  [/\b(set|add)-mppreference\b|\bdisable-windowsoptionalfeature\b[^\n]*defender|\bsc(\.exe)?\s+(stop|config|delete)\s+windefend/i, 'guard.ask.defender'],
  // Azure / .NET / IIS deployments and cloud deletions
  [/(^|[\s;&|(])func(\.exe)?\s+azure\s+functionapp\s+publish\b|\bdotnet\s+publish\b[^\n]*[-\/]p(roperty)?:\s*PublishProfile|\bmsdeploy(\.exe)?\b|\bpublish-azwebapp\w*|\bnew-azresourcegroupdeployment\b|\bnew-azdeployment\b|\bstart-azdeployment\b/i, 'guard.ask.deploy'],
  [/(^|[\s;&|(])remove-az\w+\b/i, 'guard.ask.cloud_delete'],
  // other ways to run a delete the rules above cannot see into
  [/\[(system\.)?io\.(directory|file)\]::delete/i, 'guard.ask.rm_outside'],
  [/(^|[\s;&|(])(start-process|saps)\s+[^\n]*\b(cmd|powershell|pwsh)(\.exe)?\b[^\n]*-argumentlist/i, 'guard.ask.rm_outside'],
];
export function winRegexVerdict(cmd) {
  for (const [fn, why] of WIN_DENY) if (fn(cmd)) return { verdict: 'deny', why };
  for (const [re, why] of WIN_ASK) if (re.test(cmd)) return { verdict: 'ask', why };
  for (const seg of splitSegments(cmd, false)) {
    if (!AZ_START.test(seg)) continue;
    if (AZ_DEPLOY.test(seg)) return { verdict: 'ask', why: 'guard.ask.deploy' };
    if (AZ_DELETE.test(seg)) return { verdict: 'ask', why: 'guard.ask.cloud_delete' };
  }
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
// Windows path tricks are normalized away before comparing: \\?\ and \\.\ prefixes, ::$DATA / :stream suffixes (a ':' after the drive letter is refused),
// trailing dots and spaces in a segment ("settings.json." is the same file). macOS (APFS) is case-insensitive by default, so it is compared lower-cased.
// returns { verdict: 'deny'|'ask'|null, why }
export function normalizeWinFilePath(p) {
  let s = String(p).replace(/\//g, '\\').replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\[?.]\\/, '');
  s = s.replace(/::\$[A-Za-z_]+$/, ''); // ::$DATA
  // loopback / admin-share UNC and the \\.\C$ device form name a local drive: \\localhost\C$\x, \\127.0.0.1\C$\x, \\?\UNC\localhost\C$\x, \\.\C$\x -> C:\x
  s = s.replace(/^\\\\(?:localhost|127\.0\.0\.1|\[?::1\]?)\\([a-zA-Z])\$(?=\\|$)/i, '$1:').replace(/^([a-zA-Z])\$(?=\\|$)/, '$1:');
  if (/^\\\\/.test(s) && /(^|\\)\.claude(\\|$)/i.test(s)) return null; // any other UNC path that names the protected folder
  const drive = /^[a-zA-Z]:/.exec(s)?.[0] || '';
  const rest = s.slice(drive.length);
  if (rest.includes(':')) return null; // alternate data stream or other ':' tricks
  const segs = rest.split('\\').map((x) => (x === '.' || x === '..' ? x : x.replace(/[. ]+$/, '')));
  return drive + segs.join('\\');
}
// ---- Extension 4: factory store, project agent / settings files, shell rules ----
// THREAT MODEL (read first): this is ACCIDENT / CASUAL-TAMPER FRICTION for a careless or shortcut-taking model. It is NOT protection against a
// program deliberately written to evade it (a script file that is then run, string-built paths, forged events or headers). Tampering is made
// harder to do by accident and detectable afterwards, not impossible. The real controls are independent review and the owner opening the artifact.
export const STORE_NAMES = ['factory', 'factory.local.json', 'factory-state', 'events']; // below <AI_HOUSE_ROOT>

// Is `filePath` inside the protected part of the AI House root? Two independent checks:
//  1. lexical (case-folded, both slash kinds) against <aihRoot>/<name>
//  2. file system (only when `platform` is the host platform): walk from the path up to "/" and compare (dev, ino) of every EXISTING ancestor with the
//     inodes of the protected entries and of the root itself. This sees through symlinks, the macOS /System/Volumes/Data firmlink, case-insensitive
//     volumes and hard links of the protected files, because the kernel decides what is "the same directory". A not-yet-existing protected
//     directory is covered by "ancestor == root and the next path segment is a protected name". Errors never block (no verdict).
export function storeVerdict({ filePath, aihRoot, cwd, home, platform = process.platform }) {
  if (!aihRoot || !filePath) return false;
  const api = platform === 'win32' ? path.win32 : path.posix;
  const lcAll = (s) => String(s).toLowerCase();
  const names = new Set(STORE_NAMES.map(lcAll));
  const norm = (s) => api.resolve(String(s)).replace(/\\/g, '/').replace(/\/+$/, '');
  const expand = (s) => String(s).replace(/^~(?=[\\/]|$)/, home || '');
  let abs;
  try { abs = api.resolve(cwd && (platform === 'win32' ? isWinAbs(cwd) : api.isAbsolute(cwd)) ? cwd : '/', expand(filePath)); } catch { return false; }
  const rootN = lcAll(norm(aihRoot)); const absN = lcAll(norm(abs));
  if (absN.startsWith(rootN + '/') && names.has(absN.slice(rootN.length + 1).split('/')[0])) return true; // 1. lexical
  if (platform !== process.platform) return false;
  try {
    const id = (p) => { const s = statSync(p, { bigint: true }); return s.ino === 0n ? null : `${s.dev}:${s.ino}`; };
    const rootId = (() => { try { return id(aihRoot); } catch { return null; } })();
    const protectedIds = new Set();
    for (const n of STORE_NAMES) { try { const i = id(api.join(aihRoot, n)); if (i) protectedIds.add(i); } catch { /* does not exist (yet) */ } }
    if (!rootId && protectedIds.size === 0) return false;
    // second candidate: the nearest existing ancestor resolved to its real location, then the rest appended
    const cands = [abs];
    try {
      let d = abs; const rest = [];
      for (;;) { try { const rp = realpathSync.native(d); cands.push(rest.length ? api.join(rp, ...rest.reverse()) : rp); break; } catch { const par = api.dirname(d); if (par === d) break; rest.push(api.basename(d)); d = par; } }
    } catch { /* ignore */ }
    for (const cand of cands) {
      let d = cand; const segs = [];
      for (let depth = 0; depth < 64; depth++) {
        let cur = null; try { cur = id(d); } catch { /* does not exist */ }
        if (cur) {
          if (protectedIds.has(cur)) return true;
          if (rootId && cur === rootId && segs.length && names.has(lcAll(segs[segs.length - 1]))) return true;
        }
        const par = api.dirname(d); if (par === d) break;
        segs.push(api.basename(d)); d = par;
      }
    }
  } catch { /* a guard error never blocks */ }
  return false;
}

// `.claude/agents/**` and `.claude/settings*.json` of ANY project (lexical, case-folded; the real path of an existing file is judged too by the caller)
const PROJECT_AGENT_RE = /(^|\/)\.claude\/(agents(\/|$)|settings[^/]*\.json$)/;
// callers pass a path already folded for the platform (key()): case-insensitive on win32 / darwin, exact on linux
export const isProjectAgentFile = (fp) => PROJECT_AGENT_RE.test(String(fp).replace(/\\/g, '/'));

// the real location of the nearest existing ancestor + the not-yet-existing rest (host platform only); '' when unknown
function realOf(p, api, platform) {
  if (platform !== process.platform) return '';
  try {
    let d = api.resolve(String(p)); const rest = [];
    for (;;) { try { return api.join(realpathSync.native(d), ...rest.reverse()); } catch { const par = api.dirname(d); if (par === d) return ''; rest.push(api.basename(d)); d = par; } }
  } catch { return ''; }
}

export function fileVerdict({ filePath, home, mode = 'default', isAgent = false, platform = process.platform, aihRoot, cwd, _real = false }) {
  const api = platform === 'win32' ? path.win32 : path.posix;
  const ci = platform === 'win32' || platform === 'darwin';
  let input = String(filePath);
  if (platform === 'win32') {
    const n = normalizeWinFilePath(input.replace(/^~(?=[\\/]|$)/, home));
    if (n === null) return { verdict: 'deny', why: 'guard.deny.path_trick' };
    input = n;
    // 8.3 short names (PROGRA~1, JOZEFM~1, CLAUDE~1) cannot be compared with the protected paths: refuse them for agents unless they are part of the literal home prefix
    if (isAgent || mode === 'docs-only') {
      const hl = (normalizeWinFilePath(home) || '').toLowerCase(); const nl = n.toLowerCase();
      const tail = hl && nl.startsWith(hl + '\\') ? n.slice(hl.length + 1) : n;
      if (tail.split('\\').some((sg) => /~\d/.test(sg))) return { verdict: 'deny', why: 'guard.deny.path_trick' };
    }
  }
  const key = (p) => { const r = api.resolve(String(p)); return platform === 'win32' ? lc(r.replace(/\\/g, '/')) : ci ? lc(r) : r; };
  const expand = (p) => String(p).replace(/^~(?=[\\/]|$)/, home);
  const fp = key(expand(input));
  const H = (...x) => key(api.resolve(home, ...x));
  // the factory store: all sessions, main session included (the CLI is the only writer)
  if (!_real && storeVerdict({ filePath: input, aihRoot: aihRoot || api.join(home, '.claude', 'ai-house'), cwd, home, platform })) return { verdict: 'deny', why: 'guard.deny.store' };
  if (mode === 'docs-only' && !/\.(md|mdx)$/i.test(fp) && !/\/docs\//.test(fp)) return { verdict: 'deny', why: 'guard.deny.docs_only' };
  if (isAgent && (fp === H('.claude/settings.json') || fp.startsWith(H('.claude/ai-house/hooks')))) return { verdict: 'deny', why: 'guard.deny.settings' };
  // the approvals store: agents deny, the main session is asked (it is only written by the house.mjs CLI)
  if (!isAgent && fp === H('.claude/ai-house/manual.json')) return { verdict: 'ask', why: 'guard.ask.manual_store' };
  if (isAgent && (fp.startsWith(H('.claude/agents')) || ['config.json', 'manual.json', 'audit.jsonl', 'org.custom.json'].some((f) => fp === H('.claude/ai-house', f)) || fp.startsWith(H('.claude/ai-house/backups')))) return { verdict: 'deny', why: 'guard.deny.agent_files' };
  // agent definitions and Claude Code settings of ANY project: agents deny, the main session is asked
  if (isProjectAgentFile(fp) || isProjectAgentFile(key(realOf(input, api, platform) || '/'))) return { verdict: isAgent ? 'deny' : 'ask', why: isAgent ? 'guard.deny.project_agents' : 'guard.ask.project_agents' };
  if (/\/\.env(\.[\w-]+)?$/.test(fp) && !/\.env\.example$/.test(fp)) return { verdict: 'ask', why: 'guard.ask.env_write' };
  // an existing file: also judge where it really is (junctions, symlinks, short names resolve here); the only file system access in this module
  if (platform === 'win32' && process.platform === 'win32' && !_real) {
    try { const rp = realpathSync.native(String(input)); if (key(rp) !== fp) { const v = fileVerdict({ filePath: rp, home, mode, isAgent, platform, _real: true }); if (v.verdict) return v; } } catch { /* does not exist (yet) */ }
  }
  return { verdict: null, why: null };
}

// ---- Extension 4: shell rules (pure; same threat model as above - friction against accidents, not against deliberate evasion) ----
const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a word that writes / changes files (POSIX + PowerShell + cmd), or a redirect once harmless stderr/null redirects are removed
const WRITER_WORDS = /(?:^|[\s;&|(`'"])(?:\S*[\\/])?(?:tee|cp|mv|rm|ln|install|rsync|truncate|dd|touch|sponge|unlink|shred|perl|python3?|node|ruby|set-content|add-content|out-file|copy-item|move-item|remove-item|new-item|clear-content|rename-item|ri|del|erase|rd|rmdir|ren|move|copy|xcopy|robocopy|mklink|ni|cpi|mi|ac|sc)(?:\.exe)?(?=[\s;&|)`'"]|$)|\[(?:System\.)?IO\.File\]::(?:Write|Append|Copy|Move|Delete|Create|Open|Replace)|\bsed\s+(?:-\S*i|--in-place)|\bperl\s+-\S*i/i;
export function isWriterCommand(cmd) {
  const c = String(cmd).replace(/\d*>&\d+/g, ' ').replace(/\d*>>?\s*(\/dev\/null|nul)\b/gi, ' ').replace(/=>/g, ' ');
  return c.includes('>') || WRITER_WORDS.test(c);
}
const POSTISH = /(?:^|\s)(?:--post-data\b|--post-file\b|--body-data\b|--body-file\b|--method[=\s]+['"]?(?!GET\b|HEAD\b)\w+|-[A-Za-z]+X['"]?\s*(?!GET\b|HEAD\b)\S+|-[A-Za-z]*[dFT](?![A-Za-z-])|-[A-Za-z]+[dFT](?=[@'"{\w])|-X\s*(?!GET\b|HEAD\b)\S+|--request[=\s]+(?!GET\b|HEAD\b)\S+|-d\b|--data(?:-\w+)?\b|--json\b|-F\b|--form\b|-T\b|--upload-file\b)|-Method\s+(?:Post|Put|Patch|Delete)\b|-Body\b|(?:^|[\s;&|])https?\s+(?:-\S+\s+)*(?:POST|PUT|PATCH|DELETE)\b|\b(?:requests|httpx|session|client)\.(?:post|put|patch|delete)\s*\(|\burllib\b[^\n]*\bdata\s*=|\burlopen\s*\([^)]*\bdata\s*=|\bmethod['"]?\s*[:=]\s*['"]?(?:POST|PUT|PATCH|DELETE)\b/i;
const HOSTFORM = /(?:\b127(?:\.\d{1,3}){0,3}\b|\blocalhost\b|\[::1?\]|(?<![\w:])::1(?![\w:])|\b0\.0\.0\.0\b)/i;
const HTTP_CLIENT = /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|fetch|http\.request|requests\.\w+|httpx|axios)\b/i;
const JS_RUNNERS = new Set(['node', 'nodejs', 'deno', 'bun', 'tsx', 'ts-node']);
// does this command run inline JavaScript (-e / -p / --eval / --print / --input-type / --import / --require / -r / "-" / heredoc / stdin pipe)?
// Flags are only read directly after the runner name (before the script path), so "node house.mjs ... -p x" is not inline. Recurses into bash -c "...".
function runsInlineJs(cmd, depth = 0) {
  for (const seg of splitSegments(String(cmd), false)) {
    const toks = tokenizeWin(seg);
    for (let i = 0; i < toks.length; i++) {
      if (depth < 2 && /\s/.test(toks[i]) && /^-[a-z]*c$/.test(toks[i - 1] || '') && runsInlineJs(toks[i], depth + 1)) return true;
      if (!JS_RUNNERS.has(baseName(toks[i]))) continue;
      const rest = toks.slice(i + 1);
      if (rest.some((x) => /^\d*<<?-?/.test(x))) return true; // heredoc / here-string / "< file"
      if (baseName(toks[i]) === 'deno' && rest[0] === 'eval') return true;
      let k = 0;
      for (; k < rest.length && rest[k].startsWith('-') && rest[k] !== '-'; k++) {
        if (/^(-e|-p|--eval|--print|--input-type.*|--import(=.*)?|--require(=.*)?|-r|-pe|-ep)$/.test(rest[k])) return true;
      }
      if (rest[k] === '-' || rest.length === 0) return true; // reads the program from stdin
      break;
    }
  }
  return false;
}

// -> { verdict: 'deny'|'ask'|null, why }.  ctx: { isAgent, aihRoot }
// Rules (see the table in the extension 4 plan, 2.2): store writers (agents), AI House module imports / emit( from inline scripts (agents),
// agent-definition + Claude Code settings writers (agents deny, main ask), dashboard token / POST decision / preview-frame (agents deny, main ask).
// Read-only GETs, repo greps (no host in the command) and /api/state stay allowed.
export function factoryShellVerdict(cmd, ctx = {}) {
  const c = String(cmd || '');
  const { isAgent = false, aihRoot } = ctx;
  const res = (verdict, why) => ({ verdict, why });
  const writer = isWriterCommand(c);
  if (isAgent && writer) {
    // the live AI House folder only: the repository's own ai-house/factory/ source folder is an ordinary project path
    const rootRe = aihRoot ? `|${reEsc(String(aihRoot).replace(/\\/g, '/')).replace(/\//g, '[\\\\/]+')}` : '';
    const live = new RegExp(`(?:\\.claude[\\\\/]+ai-house${rootRe}|AI_HOUSE_ROOT)`, 'i');
    const names = /(?:^|[\s\/\\'"=:])(?:events|factory|factory-state|factory\.local\.json)(?=[\s\/\\'"]|$)/i;
    if (/factory-state|factory\.local\.json/i.test(c) || (live.test(c) && names.test(c))) return res('deny', 'guard.deny.store_shell');
  }
  if (isAgent) {
    const inline = runsInlineJs(c);
    // emit( and AI House module paths only count in a command that runs inline JavaScript (a grep for "emit(" in the repository stays allowed)
    if (inline && (/ai-house[\\/]+(lib|hooks|bin)\b/i.test(c) || /\bemit\s*\(/.test(c))) return res('deny', 'guard.deny.agent_import');
  }
  if (writer && /\.claude[\\/]+(?:agents(?:[\\/]|\b)|settings[^\s'"`;|&)]*\.json)/i.test(c)) return res(isAgent ? 'deny' : 'ask', isAgent ? 'guard.deny.project_agents' : 'guard.ask.project_agents');
  const host = HOSTFORM.test(c);
  const dash = () => res(isAgent ? 'deny' : 'ask', isAgent ? 'guard.deny.dashboard_token' : 'guard.ask.dashboard_token');
  if ((host || HTTP_CLIENT.test(c)) && /x-aih-token/i.test(c)) return dash();
  if (host && /aih-token/i.test(c)) return dash();
  if (host && /\/api\/agents\b/i.test(c) && POSTISH.test(c)) return dash();
  if (host && /\/preview-frame\b/i.test(c)) return dash();
  return res(null, null);
}
