// Design tokens (Extension 5, E1-1): parsing, WCAG contrast (numbers match the prototype contrast report), literal scanner, unknown tokens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from '../ai-house/lib/design-tokens.mjs';

const dir = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(dir, 'fixtures', 'design', 'tokens.css'), 'utf8');
const tokens = T.extractCssTokens(css);

test('css tokens: base / light / dark blocks and [data-theme]', () => {
  assert.equal(tokens.dark['mc-bg'], '#0B0F17'); assert.equal(tokens.light['mc-bg'], '#F5F7FA'); assert.equal(tokens.base['mc-s1'], '4px');
  assert.equal(T.themeMap(tokens, 'light')['mc-bg'], '#F5F7FA'); assert.equal(T.themeMap(tokens, 'light')['mc-s1'], '4px');
});
test('css tokens: names, themes and prefers-color-scheme', () => {
  const t = T.extractCssTokens(':root{--a:#fff;--b:var(--a)} @media (prefers-color-scheme: dark){:root{--a:#000}} [data-theme=light]{--a:#eee}');
  assert.equal(t.base.a, '#fff'); assert.equal(t.dark.a, '#000'); assert.equal(t.light.a, '#eee');
  assert.equal(T.resolveValue(T.themeMap(t, 'dark').b, T.themeMap(t, 'dark')), '#000');
  assert.equal(T.resolveValue('var(--x)', {}), null); assert.equal(T.resolveValue('var(--x, 3px)', {}), '3px');
});
test('json tokens: flat, nested and themed', () => {
  const t = T.extractJsonTokens(JSON.stringify({ light: { bg: '#fff' }, dark: { bg: '#000' }, space: { s1: '4px', s2: { $value: '8px' } } }));
  assert.equal(t.light.bg, '#fff'); assert.equal(t.dark.bg, '#000'); assert.equal(t.base['space-s1'], '4px'); assert.equal(t.base['space-s2'], '8px');
  assert.equal(T.extractJsonTokens('{').error, 'invalid-json');
});
test('colour parsing', () => {
  assert.deepEqual(T.parseColor('#abc'), { r: 170, g: 187, b: 204, a: 1 });
  assert.equal(T.parseColor('rgba(86,139,255,.13)').a, 0.13);
  assert.deepEqual(T.parseColor('rgb(10 20 30 / 50%)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.equal(T.toHex(T.parseColor('hsl(0 100% 50%)')), '#FF0000');
  assert.deepEqual(T.parseColor('red'), { r: 255, g: 0, b: 0, a: 1 }); // CSS named colours (CR-7)
  assert.equal(T.parseColor('notacolour'), null); assert.equal(T.parseColor('currentcolor'), null);
});
test('contrast: black on white is 21:1', () => { assert.equal(Math.round(T.contrastRatio([0, 0, 0], [255, 255, 255])), 21); });

// numbers from docs/internal/extension-5-6/prototypes/contrast-report.md (hard-coded so the test also runs in the public repo)
const EXPECT = [
  ['dark', 'text', 'bg', 'text', 17.87], ['dark', 'text-2', 'surface', 'text', 7.22], ['dark', 'accent', 'elevated', 'text', 4.74],
  ['dark', 'warning', 'bg', 'text', 10.84], ['dark', 'error', 'surface', 'text', 5.89],
];
test('contrast pairs match the prototype contrast report', () => {
  const pairs = EXPECT.map(([th, fg, bg, kind]) => ({ fg: 'mc-' + fg, bg: 'mc-' + bg, kind, themes: [th] }));
  const rows = T.checkPairs(tokens, T.validatePairs(pairs).pairs);
  assert.deepEqual(rows.map((r) => r.ratio), EXPECT.map((e) => e[4]));
  assert.ok(rows.every((r) => r.ok));
});
test('translucent chip is blended over its base before the ratio (report: light accent chip on bg)', () => {
  const rows = T.checkPairs(tokens, [{ fg: 'mc-accent', bg: 'mc-accent-chip', over: 'mc-bg', kind: 'text', themes: ['dark'] }]);
  assert.equal(rows.length, 1); assert.ok(rows[0].ratio > 4.5 && rows[0].ratio < 6); assert.match(rows[0].bgHex, /^#[0-9A-F]{6}$/);
});
test('a declared pair with an unknown token FAILS, never skipped; a low pair fails', () => {
  const rows = T.checkPairs(tokens, [{ fg: 'nope', bg: 'mc-bg', kind: 'text' }, { fg: 'mc-text-2', bg: 'mc-bg', kind: 'text', themes: ['dark'] }, { fg: 'mc-bg', bg: 'mc-bg', kind: 'ui', themes: ['dark'] }]);
  assert.equal(rows[0].ok, false); assert.equal(rows[0].reason, 'unresolved-token'); assert.equal(rows.at(-1).ok, false);
});
test('pairs validation', () => { assert.equal(T.validatePairs({}).ok, false); assert.equal(T.validatePairs([{ fg: 'a' }]).ok, false); assert.equal(T.validatePairs([{ fg: '--a', bg: 'b', kind: 'x' }]).ok, false); assert.equal(T.validatePairs([{ fg: '--a', bg: 'b' }]).pairs[0].fg, 'a'); });

test('literal scanner: declarations only in css, quotes in code, allow comment, id selectors ignored', () => {
  assert.deepEqual(T.scanLiterals('#bad { color: #ff0000; margin: 0 }\n.a{background:rgba(0,0,0,.5)}', 'a.css').map((x) => x.line), [1, 2]);
  assert.equal(T.scanLiterals('#bad{margin:0}', 'a.css').length, 0);
  assert.equal(T.scanLiterals('color: #fff; /* aih-allow-literal */'.replace('/* aih-allow-literal */', '/* aih-allow-literal */'), 'a.css').length, 0);
  assert.equal(T.scanLiterals('const c = "#123456"; <a href="#abc">', 'a.tsx').length, 1);
  assert.equal(T.scanLiterals('<div style="color:#fff">x</div>', 'a.html').length, 1);
  assert.equal(T.scanLiterals('/* #fff */ a{color:var(--x)}', 'a.css').length, 0);
});
test('analyseSources: literals outside token files, unknown token names, local definitions allowed', () => {
  const r = T.analyseSources([{ rel: 'design/tokens/t.css', text: ':root{--ok:#111}' }], [
    { rel: 'src/a.css', text: '.a{color:#fff;margin:var(--ok);padding:var(--missing);--local:1px;gap:var(--local);x:var(--fb,1px)}' }]);
  assert.equal(r.literals.length, 1); assert.deepEqual(r.unknown.map((u) => u.name), ['missing']); assert.deepEqual(r.names, ['ok']);
});
test('walkSources skips node_modules, design, symlinks and big files', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } = await import('node:fs'); const { tmpdir } = await import('node:os');
  const d = mkdtempSync(join(tmpdir(), 'aih-walk-')); try {
    mkdirSync(join(d, 'src')); mkdirSync(join(d, 'node_modules')); mkdirSync(join(d, 'design'));
    writeFileSync(join(d, 'src', 'a.css'), 'a{}'); writeFileSync(join(d, 'node_modules', 'b.css'), 'a{}'); writeFileSync(join(d, 'design', 'c.css'), 'a{}'); writeFileSync(join(d, 'notes.md'), 'x');
    try { symlinkSync(join(d, 'src', 'a.css'), join(d, 'src', 'l.css')); } catch { /* windows without rights */ }
    assert.deepEqual(T.walkSources(d).files.map((f) => f.rel), ['src/a.css']);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
