#!/usr/bin/env node
// AI Software House status line (Node, cross-platform; used on Windows and with `install --statusline-node`). Same behaviour as aih-statusline.sh:
// 1) feeds the status-line JSON to the local snapshot hook in the background (subscription usage, throttled inside the hook),
// 2) if the installer found a status line of yours, it is still called afterwards (command stored in config.statuslineChain),
// 3) otherwise prints a small default line. Never fails loudly, always exits 0.
// It lives in <ai-house>/statusline.mjs and finds everything relative to itself (no placeholders).
import { readFileSync, realpathSync, existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The installed copy sits in <ai-house>/ and the shared helpers in <ai-house>/lib/; in the repository they are in ../ai-house/lib/.
const here0 = dirname(fileURLToPath(import.meta.url));
const { gitBashCandidates, comSpec } = await import(pathToFileURL(existsSync(join(here0, 'lib', 'platform.mjs')) ? join(here0, 'lib', 'platform.mjs') : join(here0, '..', 'ai-house', 'lib', 'platform.mjs')).href);

// true when this file is the entry point (realpath on both sides: temp dirs are often symlinked, e.g. /var -> /private/var)
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.AI_HOUSE_ROOT || here;

export function defaultLine(input) {
  try {
    const j = JSON.parse(input);
    const m = (j.model && (j.model.display_name || j.model.id)) || '?';
    const p = j.context_window && j.context_window.used_percentage;
    return String(m).replace(/^Claude /, '') + (p != null ? ' | context ' + Math.round(p) + '%' : '');
  } catch { return '?'; }
}

export function chainCommand(configFile) {
  try { return JSON.parse(readFileSync(configFile, 'utf8')).statuslineChain || ''; } catch { return ''; }
}

async function readAll() { let s = ''; try { for await (const c of process.stdin) s += c; } catch { /* no stdin */ } return s; }

async function main() {
  const input = await readAll();
  try {
    const child = spawn(process.execPath, [join(root, 'hooks', 'statusline-snap.mjs')], { stdio: ['pipe', 'ignore', 'ignore'], detached: true, windowsHide: true });
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    await new Promise((res) => { child.stdin.end(input, res); setTimeout(res, 500).unref(); }); // let the pipe flush before we exit
    child.unref();
  } catch { /* snapshot is optional */ }
  const chain = chainCommand(join(root, 'config.json'));
  if (chain) {
    // Windows: your chained command is run with Git Bash located explicitly (CLAUDE_CODE_GIT_BASH_PATH or Program Files\Git\bin\bash.exe - never a bare `bash` from PATH),
    // else with %ComSpec% (cmd.exe by absolute path).
    let r = null;
    if (process.platform === 'win32') {
      const bash = gitBashCandidates().find((f) => existsSync(f));
      if (bash) r = spawnSync(bash, ['-c', chain], { input, encoding: 'utf8', windowsHide: true });
    }
    if (!r || r.error) r = spawnSync(chain, { input, encoding: 'utf8', shell: process.platform === 'win32' ? comSpec() : true, windowsHide: true });
    process.stdout.write(r.stdout || '');
    return;
  }
  process.stdout.write(defaultLine(input));
}

if (isMain()) main().then(() => process.exit(0), () => process.exit(0));
