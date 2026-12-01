#!/usr/bin/env node
// Prepublish scan: blocks a release when the repository contains personal data, owner-specific names, secrets,
// runtime data or .env files. Exit code 0 = clean, 1 = findings.
//   node scripts/prepublish-scan.mjs [dir]      (default: the repository root)
// Optional manual step before publishing: `gitleaks detect` (if installed).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv[2] ? resolve(process.cwd(), process.argv[2]) : join(here, '..');
const SELF = join(here, 'prepublish-scan.mjs');

const PATTERNS = [
  ['home directory path', /\/Users\/|\/home\/[a-z]/],
  ['nvm path', /\.nvm\/versions/],
  ['e-mail address', /[A-Za-z0-9._%+-]+@(?!example\.(com|org)\b|users\.noreply\.github\.com\b)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/],
  ['token / key', /ghp_[A-Za-z0-9]|github_pat_|sk-ant-|eyJ[A-Za-z0-9_-]{20,}/],
];
// Your own private names (surname, employer, private project/folder names) belong in a LOCAL, git-ignored file
// scripts/prepublish-scan.local.json: { "patterns": [["my company", "\\bAcme\\b"], ["my surname", "(?i)doe"]] }
// so they are never published themselves. Prefix "(?i)" = case-insensitive.
try {
  const local = JSON.parse(readFileSync(join(here, 'prepublish-scan.local.json'), 'utf8'));
  for (const [why, src] of local.patterns || []) {
    const ci = src.startsWith('(?i)'); PATTERNS.push([why + ' (local rule)', new RegExp(ci ? src.slice(4) : src, ci ? 'i' : '')]);
  }
} catch { /* no local rules */ }
const FORBIDDEN_NAMES = [/^\.env(\..+)?$/, /^manual\.json$/, /^audit\.jsonl$/];
const FORBIDDEN_DIRS = new Set(['events', 'state']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'graphify-out']);
const SKIP_REL = ['docs/internal'];

const findings = [];
function walk(dir) {
  let entries = []; try { entries = readdirSync(dir); } catch { return; }
  for (const e of entries.sort()) {
    const p = join(dir, e); const r = relative(ROOT, p).split(sep).join('/'); // report with '/' on every OS
    let st; try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(e) || SKIP_REL.includes(r)) continue;
      if (FORBIDDEN_DIRS.has(e)) findings.push({ file: r + '/', why: 'runtime data folder must not exist in the repository' });
      walk(p); continue;
    }
    if (FORBIDDEN_NAMES.some((re) => re.test(e))) findings.push({ file: r, why: 'forbidden file name (runtime data or secrets)' });
    for (const [why, re] of PATTERNS) if (re.test(r)) findings.push({ file: r, why: why + ' (in the file name)' });
    if (p === SELF || e === 'prepublish-scan.local.json') continue;
    let text; try { text = readFileSync(p, 'utf8'); } catch { continue; }
    if (text.includes('\u0000')) continue; // binary
    text.split('\n').forEach((line, i) => {
      for (const [why, re] of PATTERNS) if (re.test(line)) findings.push({ file: r, line: i + 1, why });
    });
  }
}
walk(ROOT);

if (findings.length) {
  console.error(`prepublish-scan: ${findings.length} finding(s) - release blocked`);
  for (const f of findings.slice(0, 200)) console.error(`  ${f.file}${f.line ? ':' + f.line : ''}  ${f.why}`);
  process.exit(1);
}
console.log('prepublish-scan: clean (0 findings)');
