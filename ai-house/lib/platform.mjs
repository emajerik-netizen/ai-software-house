// AI Software House - small cross-platform helpers (pure functions, no side effects). Node >= 18.
// Every function that depends on the OS takes the platform / path API as a parameter, so the Windows behaviour is unit-tested on any OS.
import path from 'node:path';

export const pathApi = (platform = process.platform) => (platform === 'win32' ? path.win32 : path.posix);

// C:\work\me\x -> C:/work/me/x. Forward slashes work in Git Bash, cmd.exe and PowerShell when the path is quoted, and keep the
// "/ai-house/hooks/" marker the merge/uninstall logic looks for identical on every platform.
export const toFwd = (p) => String(p).replace(/\\/g, '/');

// Characters that cannot be embedded safely inside a double-quoted shell argument for bash AND cmd.exe.
// POSIX additionally refuses a backslash (an escape in bash). On Windows backslashes are converted to '/' first, so they are fine.
export function unsafeEmbeddedChars(value, platform = process.platform) {
  const v = platform === 'win32' ? toFwd(value) : String(value);
  const re = platform === 'win32' ? /["'`$%!\n\r]/ : /["'$`\\\n\r]/;
  const m = re.exec(v);
  return m ? m[0] : null;
}

// Is `target` strictly inside `base`? Case-insensitive on win32 (path.win32.relative compares case-insensitively).
export function isInside(base, target, platform = process.platform) {
  const api = pathApi(platform);
  const rel = api.relative(api.resolve(base), api.resolve(target));
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + api.sep) && !api.isAbsolute(rel);
}

// A comparison key for a path: absolute, forward slashes, lower-cased on win32 (the file system is case-insensitive there).
export function pathKey(p, platform = process.platform) {
  const api = pathApi(platform);
  const r = api.resolve(String(p));
  return platform === 'win32' ? toFwd(r).toLowerCase() : r;
}

// The command settings.json runs for a hook. Chosen format: "<node>" "<script>" [args] - both paths double-quoted, forward slashes on Windows.
export function hookCommand(node, script, platform = process.platform) {
  const f = platform === 'win32' ? toFwd : (x) => String(x);
  return `"${f(node)}" "${f(script)}"`;
}

// Status line command. statusLine has no `args` field, so it is always a shell string. On Windows the shell may be Git Bash or PowerShell:
// `node "<script>"` (bare `node` from PATH, one double-quoted path argument) is valid in both; an absolute quoted exe is not valid in PowerShell without `&`.
export function statusLineCommand(platform, node, script) {
  const f = platform === 'win32' ? toFwd : (x) => String(x);
  return platform === 'win32' ? `node "${f(script)}"` : `"${f(node)}" "${f(script)}"`;
}

// Exec-form hooks: { command: <node>, args: [<script>, ...] } - run without a shell, arguments verbatim. agent front matter uses the same shape.
export function toExecFrontmatter(text) {
  return text.replace(/^(\s*)command: '"([^"]+)" "([^"]+)"((?: [^'"]*)?)'$/gm, (m, ind, node, script, rest) => {
    const extra = rest.trim() ? rest.trim().split(/\s+/) : [];
    return `${ind}command: '${node}'\n${ind}args: [${[script, ...extra].map((x) => "'" + x + "'").join(', ')}]`;
  });
}

// How to open a URL in the default browser (loopback URLs only; the caller validates). No shell metacharacters are interpreted on Windows
// because the URL is passed as a single quoted argument to `cmd /c start ""`.
// The URL is validated here (only http://127.0.0.1:<port>/ is ever opened) and the Windows shell is an absolute path (%ComSpec%), never found via PATH.
export const LOOPBACK_URL = /^http:\/\/127\.0\.0\.1:\d+\/$/;
export const sysRoot = (env = process.env) => env.SystemRoot || env.windir || 'C:\\Windows';
export const comSpec = (env = process.env) => env.ComSpec || path.win32.join(sysRoot(env), 'System32', 'cmd.exe');
export function openerFor(platform, url, env = process.env) {
  if (typeof url !== 'string' || !LOOPBACK_URL.test(url)) throw new Error('refusing to open a non-loopback URL');
  if (platform === 'darwin') return { cmd: 'open', args: [url] };
  if (platform === 'win32') return { cmd: comSpec(env), args: ['/d', '/s', '/c', `start "" "${url}"`], windowsVerbatimArguments: true };
  return { cmd: 'xdg-open', args: [url] };
}

// Windows: how to kill a process tree if process.kill is refused (EPERM) - absolute path, not looked up on PATH.
export const taskkillArgs = (pid) => ['/PID', String(Number(pid)), '/T', '/F'];
export const taskkillPath = (env = process.env) => path.win32.join(sysRoot(env), 'System32', 'taskkill.exe');

// Git Bash locations to try for the chained status line (first existing one wins; the caller checks existence). Never a bare `bash` from PATH.
export function gitBashCandidates(env = process.env) {
  const out = [];
  if (env.CLAUDE_CODE_GIT_BASH_PATH) out.push(env.CLAUDE_CODE_GIT_BASH_PATH);
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs')]) {
    if (base) out.push(path.win32.join(base, 'Git', 'bin', 'bash.exe'));
  }
  return [...new Set(out)];
}
