import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO } from './helpers.mjs';

const SCAN = join(REPO, 'scripts', 'prepublish-scan.mjs');
const scan = (dir) => spawnSync(process.execPath, [SCAN, dir], { encoding: 'utf8', cwd: '/' });

test('scan: the repository is clean', () => {
  const r = spawnSync(process.execPath, [SCAN], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /clean/);
});

test('scan: a seeded fixture with personal data, secrets and runtime data fails with exit 1', () => {
  const d = mkdtempSync(join(tmpdir(), 'aih-scan-'));
  // built at runtime so that this test file itself stays clean
  const seeds = {
    'a.md': 'path ' + '/Us' + 'ers/jane/x', 'b.md': 'nvm ' + '~/.n' + 'vm/versions/node/v22/bin/node', 'c.md': 'mail ' + 'jane@' + 'corp.test', 'd.md': 'key ' + 'ghp' + '_abcdefghijklmnop',
    'e.md': 'nvm ' + '.nvm' + '/versions/node', 'f.md': 'key ' + 'sk-' + 'ant-abcdefghijklmnop', 'g.md': 'jwt ' + 'eyJ' + 'abcdefghijklmnopqrstuvwxyz',
  };
  for (const [f, c] of Object.entries(seeds)) writeFileSync(join(d, f), c + '\n');
  writeFileSync(join(d, '.env'), 'X=1'); writeFileSync(join(d, 'manual.json'), '{}'); mkdirSync(join(d, 'events')); writeFileSync(join(d, 'events', 'x.jsonl'), '');
  const r = scan(d);
  assert.equal(r.status, 1);
  for (const f of Object.keys(seeds)) assert.ok(r.stderr.includes(f), f + ' not reported');
  for (const f of ['.env', 'manual.json', 'events/']) assert.ok(r.stderr.includes(f), f);
});

test('scan: an example.org address and a clean tree pass', () => {
  const d = mkdtempSync(join(tmpdir(), 'aih-scan-'));
  writeFileSync(join(d, 'ok.md'), 'contact: someone@example.org\n');
  assert.equal(scan(d).status, 0);
});
