// Shared helpers for install / uninstall (no dependencies, Node >= 18).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MARK_BEGIN = '<!-- ai-house:begin v1 -->';
export const MARK_END = '<!-- ai-house:end -->';
export const HOOK_MARKER = '/ai-house/hooks/';
// status line commands installed by us (bash wrapper on macOS/Linux, Node script on Windows or with --statusline-node)
export const STATUSLINE_RE = /\/ai-house\/statusline\.(sh|mjs)/;
export { isInside, toFwd, unsafeEmbeddedChars } from '../ai-house/lib/platform.mjs';

export const sha = (data) => createHash('sha256').update(data).digest('hex');
export const readText = (f) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
export const exists = (f) => existsSync(f);

// all files below a directory, as sorted relative paths with forward slashes
export function walk(dir, base = dir) {
  const out = [];
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries.sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(p.slice(base.length + 1).split('\\').join('/'));
  }
  return out;
}

export function render(text, vars) {
  let s = text;
  for (const [k, v] of Object.entries(vars)) s = s.split('{{' + k + '}}').join(String(v));
  return s;
}

// CLAUDE.md block handling. The block text excludes the markers; they are added here.
export const wrapBlock = (block) => `${MARK_BEGIN}\n${block.replace(/\n+$/, '')}\n${MARK_END}`;

export function upsertBlock(text, block) {
  const wrapped = wrapBlock(block);
  const s = text.indexOf(MARK_BEGIN);
  const e = text.indexOf(MARK_END);
  if (s !== -1 && e > s) return text.slice(0, s) + wrapped + text.slice(e + MARK_END.length);
  const sep = text === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  return text + sep + wrapped + '\n';
}

export function removeBlock(text) {
  const s = text.indexOf(MARK_BEGIN);
  const e = text.indexOf(MARK_END);
  if (s === -1 || e < s) return text;
  let before = text.slice(0, s);
  let after = text.slice(e + MARK_END.length);
  if (after.startsWith('\n')) after = after.slice(1);
  if (after === '' && before.endsWith('\n\n')) before = before.slice(0, -1);
  return before + after;
}

export function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) o[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--') && ['language', 'prefix', 'settings', 'node', 'aih', 'statusline-cmd'].includes(k)) o[k] = argv[++i];
      else o[k] = true;
    } else o._.push(a);
  }
  return o;
}
