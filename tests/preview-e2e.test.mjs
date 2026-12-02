// App previews (Extension 4, slice P1b, task B4): CLI end to end in a temporary HOME / AI_HOUSE_ROOT, every step is a spawned `house.mjs` process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, tempHome, run } from './helpers.mjs';

const HOME = tempHome('aih-prev-e2e-');
const AIH = join(HOME, '.claude', 'ai-house'); mkdirSync(AIH, { recursive: true });
writeFileSync(join(AIH, 'config.json'), JSON.stringify({ language: 'en' }));
const HOUSE = join(REPO, 'ai-house', 'bin', 'house.mjs');
after(() => rmSync(HOME, { recursive: true, force: true }));
const house = (...args) => run(HOUSE, args, { home: HOME, env: { AI_HOUSE_ROOT: AIH } });
const W = join(HOME, 'work'); mkdirSync(W, { recursive: true });
const file = (name, body) => { const p = join(W, name); writeFileSync(p, body); return p; };

const STYLED = `<!doctype html>
<html lang="en"><head><title>Dashboard</title><style>
body{margin:0;font-family:sans-serif;background:#ffffff;color:#112233}
.hero{background:#0a7d4f;color:#fff;padding:16px}
[data-theme=dark] body{background:#101820;color:#e8eef4}
[data-theme=dark] .hero{background:#14b87a;color:#001}
</style></head><body><div class="hero"><h1>Dashboard</h1></div><p>Synthetic data for jane@example.com</p><button type="button">Go</button></body></html>`;
const STYLED2 = STYLED.replace('Go</button>', 'Go on</button>');

let seq = 0; const initOut = () => { const proj = join(W, 'app' + ++seq); mkdirSync(proj, { recursive: true }); const r = house('product', 'init', proj, '--name', 'E2E app'); assert.equal(r.code, 0, r.err + r.out); return /prd-[0-9a-f]{8}/.exec(r.out)[0]; };
const approvals = (pid) => JSON.parse(readFileSync(join(AIH, 'manual.json'), 'utf8')).approvals.filter((a) => a.subject?.productId === pid && a.kind === 'design');

test('E2E: product init -> preview add (styled, dark theme) -> list / show -> supersedes opens a NEW design approval', () => {
  const pid = initOut();
  const f1 = file('d1.html', STYLED);
  const a1 = house('preview', 'add', f1, '--product', pid, '--screen', 'dashboard', '--title', 'Dashboard v1', '--theme', 'light,dark', '--review');
  assert.equal(a1.code, 0, a1.err + a1.out); assert.equal(a1.out.split('\n')[0], 'PREVIEW p-001'); assert.match(a1.out.trim().split('\n').at(-1), /^RECORD R-\d{8}-[a-f0-9]{8} [a-f0-9]{32}$/);
  assert.match(a1.out, /design approval A/);
  const ls = house('preview', 'list', '--product', pid, '--json'); assert.equal(ls.code, 0); const l = JSON.parse(ls.out); assert.equal(l.length, 1);
  assert.equal(l[0].status, 'in-review'); assert.deepEqual(l[0].themes, ['light', 'dark']); assert.equal(l[0].kind, 'mockup-html'); assert.equal(l[0].iteration, 1);
  const sh = JSON.parse(house('preview', 'show', 'p-001', '--product', pid, '--json').out); assert.match(sh.sha256, /^[a-f0-9]{64}$/); assert.ok(sh.approvalId);
  const first = approvals(pid); assert.equal(first.length, 1);
  const a2 = house('preview', 'add', file('d2.html', STYLED2), '--product', pid, '--screen', 'dashboard', '--title', 'Dashboard v2', '--supersedes', 'p-001', '--theme', 'light,dark');
  assert.equal(a2.code, 0, a2.err + a2.out); assert.equal(a2.out.split('\n')[0], 'PREVIEW p-002');
  const all = JSON.parse(house('preview', 'list', '--product', pid, '--json').out); assert.deepEqual(all.map((x) => x.id), ['p-002', 'p-001'], 'newest first');
  const v2 = all[0], v1 = all[1]; assert.equal(v2.iteration, 2); assert.equal(v2.supersedes, 'p-001'); assert.equal(v1.supersededBy, 'p-002'); assert.ok(v2.approvalId && v2.approvalId !== sh.approvalId, 'a NEW design approval for v2');
  assert.equal(approvals(pid).length, 2);
  assert.equal(house('preview', 'add', file('d3.html', STYLED2), '--product', pid, '--screen', 'dashboard', '--title', 'same again').code, 1, 'identical content for the same screen is refused');
  assert.equal(house('preview', 'add', file('d4.html', STYLED + '<!-- x -->'), '--product', pid, '--screen', 'other', '--title', 'wrong screen', '--supersedes', 'p-001').code, 1, 'supersedes on another screen is refused');
});

test('E2E: sanitiser refusal prints "line N: reason" and exits 1 for hostile files; nothing is stored', () => {
  const pid = initOut();
  const hostile = {
    script: ['<p>ok</p>\n<script>alert(1)</script>', /line 2:/],
    handler: ['<p>a</p>\n<p>b</p>\n<div onclick="x()">c</div>', /line 3:/],
    link: ['<p>a</p>\n<a href="https://evil.test">x</a>', /line 2: links/],
    remoteimg: ['<p>a</p>\n<img src="http://evil.test/p.png">', /line 2: URL not allowed/],
    cssimport: ['<style>\n@import url(https://evil.test/x.css);\n</style>', /line [12]: @import is not allowed/],
    iframe: ['<p>a</p>\n<iframe src="data:text/html,x"></iframe>', /line 2:/],
    jsurl: ['<p>a</p>\n<img src="javascript:alert(1)">', /line 2:/],
  };
  for (const [name, [body, re]] of Object.entries(hostile)) {
    const r = house('preview', 'add', file(name + '.html', body), '--product', pid, '--screen', 'x', '--title', name);
    assert.equal(r.code, 1, name + ': ' + r.err + r.out); assert.match(r.err, re, name); assert.ok(!/RECORD|PREVIEW p-/.test(r.out), name + ': no success output');
  }
  const svg = house('preview', 'add', file('bad.svg', '<svg xmlns="http://www.w3.org/2000/svg">\n<script>alert(1)</script></svg>'), '--product', pid, '--screen', 'x', '--title', 'svg');
  assert.equal(svg.code, 1, svg.err); assert.match(svg.err, /line 2:/);
  assert.deepEqual(JSON.parse(house('preview', 'list', '--product', pid, '--json').out), [], 'no refused file was stored');
  const dir = join(AIH, 'factory-state', pid, 'previews'); let stored = []; try { stored = readdirSync(dir); } catch {} assert.deepEqual(stored, []);
});

test('E2E: kind screenshot is impossible through the CLI (flag refused / ignored, never stored as screenshot)', () => {
  const pid = initOut();
  const r = house('preview', 'add', file('s.html', STYLED), '--product', pid, '--screen', 'x', '--title', 's', '--kind', 'screenshot');
  if (r.code === 0) { const l = JSON.parse(house('preview', 'list', '--product', pid, '--json').out); assert.ok(l.every((x) => x.kind !== 'screenshot'), 'the flag must not produce a screenshot'); }
  else assert.ok([1, 2].includes(r.code), r.err);
  const m = house('preview', 'add', file('s2.html', STYLED2), '--product', pid, '--screen', 'y', '--title', 'plain');
  assert.equal(m.code, 0, m.err); assert.equal(JSON.parse(house('preview', 'show', 'p-00' + (JSON.parse(house('preview', 'list', '--product', pid, '--json').out).length), '--product', pid, '--json').out).kind, 'mockup-html');
});
