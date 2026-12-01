#!/usr/bin/env node
// aih launcher logic in Node - used by aih.cmd and aih.ps1 on Windows (the POSIX `aih` is a small shell script with the same rules).
//   aih dashboard [--stop|--status|--foreground|--port N|--no-open|--demo]   Control Center (default: background + open browser)
//   aih status | agents | report <kind> | progress ... | item ... | approval ... | mode ...   same as house.mjs
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../lib/i18n.mjs';

// true when this file is the entry point (realpath on both sides: temp dirs are often symlinked, e.g. /var -> /private/var)
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };

export const USAGE = `aih - AI Software House launcher

  aih dashboard            open the Control Center (starts it in the background if needed)
  aih dashboard --stop     stop the background Control Center
  aih dashboard --status   show whether it runs
  aih dashboard --foreground   run it in this terminal (Ctrl+C stops it)
  aih status               short status (mode, activity log, running agents)
  aih agents               running agents and their last progress report
  aih report <tokens|cost|agents|time|score|improve> [--days N]
  aih models               role tiers -> models (aih models set <tier>=<id> | reset | detect [--gateway])
  aih help                 this text

Every other command is passed to house.mjs (item, approval, mode, progress, baseline, ...).
`;

// args -> { help: true } | { args: [...house.mjs arguments] }
export function plan(argv) {
  const [first = 'help', ...rest] = argv;
  if (['help', '-h', '--help'].includes(first)) return { help: true };
  if (first === 'dashboard') {
    const raw = rest.some((x) => ['--foreground', '--stop', '--status', '--background', '--demo'].includes(x));
    return { args: raw ? ['dashboard', ...rest] : ['dashboard', '--background', ...rest] };
  }
  return { args: [first, ...rest] };
}

if (isMain()) {
  const p = plan(process.argv.slice(2));
  if (p.help) { const m = t('cli.aih.usage'); process.stdout.write(m === 'cli.aih.usage' ? USAGE : m); process.exit(0); } // localized (config.language); USAGE = English fallback
  const house = join(dirname(fileURLToPath(import.meta.url)), 'house.mjs');
  const r = spawnSync(process.execPath, [house, ...p.args], { stdio: 'inherit', windowsHide: true });
  process.exit(r.status ?? 1);
}
