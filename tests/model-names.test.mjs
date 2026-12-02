// Model-name allow-list (Extension 4, slice P1a): shipped prose must not hard-code tier/model words (opus|sonnet|haiku|fable), because the
// product also runs on single-model gateways. Scope P1a: agents/ skills/ claude-md/ ai-house/factory/ (dashboard/ is added in P1d).
// Allowed: a frontmatter `model:` line, {{ADVISOR_MODEL}}, and `fable` only as an exact back-compat identifier (command/kind context).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO } from './helpers.mjs';

export const SCOPE = ['agents', 'skills', 'claude-md', 'ai-house/factory'];
const WORD = /(opus|sonnet|haiku|fable)/i;
// exact identifiers (kept for back-compat): outcome command, agent name, stats field, approval kind `fable`
const IDENT = [/fable-outcome/g, /expert-fable/g, /fableStats/g, /\b(?:kind|approval request) fable\b/g, /\bapproval kind `fable`/g, /`fable` is still accepted/g, /\{\{ADVISOR_MODEL\}\}/g];
// the `report fable` CLI kind: a real house.mjs report kind, exempt ONLY as the kind list of the sh-report skill (by file + exact context)
const REPORT_KIND_LIST = { file: 'skills/sh-report/SKILL.md', re: /`tokens\|cost\|efficiency\|agents\|fable\|time`/g };

// pure: text of one file -> [{ line, word, text }]; relPath is posix-style
export function scanModelNames(text, relPath) {
  const out = []; const lines = String(text).split(/\r?\n/);
  let fm = lines[0] === '---' ? 'open' : 'none'; // frontmatter state: only its `model:` line is exempt
  lines.forEach((ln, i) => {
    if (fm === 'open' && i > 0 && ln === '---') { fm = 'closed'; return; }
    if (fm === 'open' && /^model:/.test(ln)) return;
    let s = ln;
    for (const re of IDENT) s = s.replace(re, ' ');
    if (relPath === REPORT_KIND_LIST.file) s = s.replace(REPORT_KIND_LIST.re, ' ');
    const m = WORD.exec(s);
    if (m) out.push({ line: i + 1, word: m[1], text: ln.trim().slice(0, 120) });
  });
  return out;
}

function files(dir) {
  const res = [];
  for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) res.push(...files(p)); else res.push(p); }
  return res;
}

test('no tier/model words in agents/ skills/ claude-md/ ai-house/factory/ (except the allow-list); failures print file:line', () => {
  const bad = [];
  for (const d of SCOPE) for (const f of files(join(REPO, d))) {
    if (/\.(png|jpg|ico|zip)$/i.test(f)) continue;
    const rel = relative(REPO, f).split('\\').join('/');
    for (const v of scanModelNames(readFileSync(f, 'utf8'), rel)) bad.push(`${rel}:${v.line}: "${v.word}" in: ${v.text}`);
  }
  assert.deepEqual(bad, [], 'model/tier words outside the allow-list:\n' + bad.join('\n'));
});

test('scanner self-check: a stray "use opus" line is reported with its line number; allowed shapes are not', () => {
  const stray = '---\nname: x\nmodel: sonnet\n---\n# X\nPlease use opus for this.\n';
  assert.deepEqual(scanModelNames(stray, 'agents/x.md').map((v) => [v.line, v.word.toLowerCase()]), [[6, 'opus']]);
  assert.equal(scanModelNames('Use SONNET here', 'skills/a/SKILL.md').length, 1);
  // allowed shapes
  assert.deepEqual(scanModelNames('---\nname: x\nmodel: haiku\n---\nbody', 'agents/x.md'), []);
  assert.deepEqual(scanModelNames('advisor: {{ADVISOR_MODEL}}', 'claude-md/block.md'), []);
  assert.deepEqual(scanModelNames('run `house.mjs fable-outcome T success`, agent expert-fable, fableStats', 'skills/a/SKILL.md'), []);
  assert.deepEqual(scanModelNames('`house.mjs approval request fable "x"`; kind fable; the `fable` is still accepted', 'skills/a/SKILL.md'), []);
  // `model:` is exempt only inside frontmatter
  assert.equal(scanModelNames('# T\nmodel: opus', 'agents/x.md').length, 1);
  // a bare `fable` word is NOT free, and the report-kind exemption is limited to the sh-report skill
  assert.equal(scanModelNames('ask fable about it', 'skills/a/SKILL.md').length, 1);
  const kinds = '- **Input:** `tokens|cost|efficiency|agents|fable|time` + period';
  assert.deepEqual(scanModelNames(kinds, 'skills/sh-report/SKILL.md'), []);
  assert.equal(scanModelNames(kinds, 'skills/other/SKILL.md').length, 1);
  assert.equal(scanModelNames(kinds + ' use opus', 'skills/sh-report/SKILL.md').length, 1);
});

test('proof on a string copy of a shipped file: appending "use opus" makes the scan fail with file:line (no repo file is modified)', () => {
  const rel = 'skills/ceo/SKILL.md'; const text = readFileSync(join(REPO, rel), 'utf8');
  assert.deepEqual(scanModelNames(text, rel), []);
  const lines = text.split('\n').length;
  const hits = scanModelNames(text + '\nuse opus\n', rel);
  assert.equal(hits.length, 1); assert.equal(hits[0].line, lines + 1);
});
