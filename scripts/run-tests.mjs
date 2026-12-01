#!/usr/bin/env node
// Runs every tests/*.test.mjs with the node test runner. A tiny wrapper because Node 18 on Windows does not expand globs itself
// (neither cmd.exe nor PowerShell do), so `node --test tests/*.test.mjs` fails there.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => join('tests', f));
const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
