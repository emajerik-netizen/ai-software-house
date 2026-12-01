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

// How to open a URL in the default browser (loopback URLs only; the caller validates). No shell metacharacters are interpreted on Windows
// because the URL is passed as a single quoted argument to `cmd /c start ""`.
export function openerFor(platform, url) {
  if (platform === 'darwin') return { cmd: 'open', args: [url] };
  if (platform === 'win32') return { cmd: 'cmd.exe', args: ['/d', '/s', '/c', `start "" "${url}"`], windowsVerbatimArguments: true };
  return { cmd: 'xdg-open', args: [url] };
}

// Windows: how to kill a process tree if process.kill is refused (EPERM).
export const taskkillArgs = (pid) => ['/PID', String(Number(pid)), '/T', '/F'];
