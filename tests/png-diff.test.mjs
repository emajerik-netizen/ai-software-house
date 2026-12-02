// lib/png-diff.mjs: pure PNG decoder / encoder / pixel diff (Extension 5, phase V). Golden fixtures in tests/fixtures/visual/ were made by an independent encoder (python zlib).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { REPO } from './helpers.mjs';
import * as PNG from '../ai-house/lib/png-diff.mjs';

const fx = (n) => readFileSync(join(REPO, 'tests', 'fixtures', 'visual', n));
const solid = (w, h, [r, g, b, a = 255]) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([r, g, b, a], i * 4); return { width: w, height: h, data }; };
const setPx = (img, x, y, rgba) => img.data.set(rgba, (y * img.width + x) * 4);

test('decoder: golden RGB fixture with filters 0-4, one per row', () => {
  const img = PNG.decodePng(fx('rgb-filters.png'));
  assert.equal(img.width, 4); assert.equal(img.height, 5);
  const want = [[0, 0, 9, 50, 5, 9, 100, 10, 9, 150, 15, 9], [7, 60, 9, 57, 65, 29, 107, 70, 49, 157, 75, 69], [14, 120, 9, 64, 125, 49, 114, 130, 89, 164, 135, 129], [21, 180, 9, 71, 185, 69, 121, 190, 129, 171, 195, 189], [28, 240, 9, 78, 245, 89, 128, 250, 169, 178, 255, 249]];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 4; x++) assert.deepEqual([...img.data.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)], [want[y][x * 3], want[y][x * 3 + 1], want[y][x * 3 + 2], 255], `px ${x},${y}`);
});
test('decoder: RGBA (filters 3 and 4) and grayscale golden fixtures', () => {
  const a = PNG.decodePng(fx('rgba-filters.png'));
  assert.deepEqual([...a.data], [10, 20, 30, 255, 200, 100, 50, 128, 0, 0, 0, 0, 255, 255, 255, 255, 1, 2, 3, 4, 90, 80, 70, 60]);
  const g = PNG.decodePng(fx('gray.png'));
  assert.deepEqual([...g.data], [0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255, 64, 64, 64, 255, 32, 32, 32, 255, 16, 16, 16, 255]);
});
test('decoder refuses 16-bit, interlaced and palette files with PNG_UNSUPPORTED (never a silent pass)', () => {
  for (const f of ['rgb16.png', 'interlaced.png', 'palette.png']) assert.throws(() => PNG.decodePng(fx(f)), (e) => e instanceof PNG.PngError && e.code === 'PNG_UNSUPPORTED', f);
  const r = PNG.comparePng(fx('rgb16.png'), fx('rgb16.png'));
  assert.equal(r.verdict, 'na'); assert.equal(r.reason, 'unsupported-format'); assert.equal(r.diffPng, null);
});
test('decoder refuses garbage, bad checksums, truncated files and oversized pictures', () => {
  assert.throws(() => PNG.decodePng(Buffer.from('not a png at all, definitely not a png file')), (e) => e.code === 'PNG_INVALID');
  const good = Buffer.from(fx('gray.png')); const bad = Buffer.from(good); bad[bad.length - 20] ^= 0xff; // inside IDAT
  assert.throws(() => PNG.decodePng(bad), (e) => e.code === 'PNG_INVALID');
  assert.throws(() => PNG.decodePng(good.subarray(0, good.length - 12)), (e) => e.code === 'PNG_INVALID'); // no IEND
  const png = PNG.encodePng(solid(10, 10, [1, 2, 3])); assert.throws(() => PNG.decodePng(png, { maxPixels: 50 }), (e) => e.code === 'PNG_TOO_LARGE');
  assert.throws(() => PNG.decodePng(png, { maxBytes: 20 }), (e) => e.code === 'PNG_TOO_LARGE');
  assert.throws(() => PNG.encodePng({ width: 100000, height: 1, data: new Uint8Array(4) }), (e) => e.code === 'PNG_TOO_LARGE');
});
test('encoder -> decoder round trip, and the encoder is deterministic', () => {
  const img = solid(7, 5, [10, 20, 30]); setPx(img, 3, 2, [255, 0, 0, 200]); setPx(img, 6, 4, [1, 2, 3, 0]);
  const a = PNG.encodePng(img); const b = PNG.encodePng(img);
  assert.ok(a.equals(b)); assert.equal(createHash('sha256').update(a).digest('hex'), createHash('sha256').update(b).digest('hex'));
  const back = PNG.decodePng(a); assert.deepEqual([...back.data], [...img.data]); assert.equal(back.width, 7);
  assert.equal(PNG.readHeader(a).colorType, 6);
});
test('diff: identical images pass with ratio 0 and no diff picture; one pixel is counted exactly', () => {
  const a = solid(10, 10, [200, 200, 200]); const b = solid(10, 10, [200, 200, 200]);
  let r = PNG.diffImages(a, b); assert.equal(r.verdict, 'pass'); assert.equal(r.mismatched, 0); assert.equal(r.ratio, 0); assert.equal(r.bbox, null);
  setPx(b, 4, 5, [0, 0, 0, 255]);
  r = PNG.diffImages(a, b, { thresholdPct: 0 }); assert.equal(r.verdict, 'fail'); assert.equal(r.mismatched, 1); assert.equal(r.ratioPct, 1); assert.deepEqual(r.bbox, { x: 4, y: 5, w: 1, h: 1 });
  assert.deepEqual([...r.diff.data.slice((5 * 10 + 4) * 4, (5 * 10 + 4) * 4 + 4)], [255, 0, 0, 255]); // red mark
});
test('diff: threshold (percent of compared pixels) and per-channel tolerance', () => {
  const a = solid(10, 10, [100, 100, 100]); const b = solid(10, 10, [100, 100, 100]);
  for (let x = 0; x < 3; x++) setPx(b, x, 0, [110, 100, 100, 255]); // 3 of 100 px differ by 10 in one channel
  assert.equal(PNG.diffImages(a, b, { thresholdPct: 3 }).verdict, 'pass'); // 3 % <= 3 %
  assert.equal(PNG.diffImages(a, b, { thresholdPct: 2.9 }).verdict, 'fail');
  assert.equal(PNG.diffImages(a, b, { tolerance: 10, thresholdPct: 0 }).mismatched, 0); // delta 10 is not > 10
  assert.equal(PNG.diffImages(a, b, { tolerance: 9, thresholdPct: 0 }).mismatched, 3);
  const c = solid(10, 10, [100, 100, 100, 255]); setPx(c, 0, 0, [100, 100, 100, 100]); // alpha counts
  assert.equal(PNG.diffImages(a, c, { thresholdPct: 0 }).mismatched, 1);
  assert.throws(() => PNG.diffImages(a, b, { tolerance: 300 }), (e) => e.code === 'PNG_BAD_OPTION');
  assert.throws(() => PNG.diffImages(a, b, { thresholdPct: 101 }), (e) => e.code === 'PNG_BAD_OPTION');
});
test('diff: ignore regions are skipped (and clipped to the picture) and painted pale blue', () => {
  const a = solid(20, 20, [255, 255, 255]); const b = solid(20, 20, [255, 255, 255]);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) setPx(b, x, y, [0, 0, 0, 255]);
  setPx(b, 15, 15, [0, 0, 0, 255]);
  const ign = PNG.parseIgnore('0,0,5,5;18,18,50,50');
  let r = PNG.diffImages(a, b, { ignore: ign, thresholdPct: 0 });
  assert.equal(r.mismatched, 1); assert.equal(r.ignored, 25 + 4); assert.equal(r.compared, 400 - 29);
  assert.deepEqual([...r.diff.data.slice(0, 4)], [200, 210, 240, 255]);
  r = PNG.diffImages(a, b, { thresholdPct: 0 }); assert.equal(r.mismatched, 26);
  for (const bad of ['1,2,3', '1,2,3,0', 'a,b,c,d', '-1,0,5,5', '1,2,3,4,5']) assert.throws(() => PNG.parseIgnore(bad), (e) => e.code === 'PNG_BAD_IGNORE', bad);
  assert.deepEqual(PNG.parseIgnore(''), []); assert.deepEqual(PNG.parseIgnore([{ x: 1, y: 2, w: 3, h: 4 }]), [{ x: 1, y: 2, w: 3, h: 4 }]);
});
test('diff: regions merge neighbouring cells; different sizes fail with size-mismatch', () => {
  const a = solid(100, 100, [255, 255, 255]); const b = solid(100, 100, [255, 255, 255]);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) setPx(b, x, y, [0, 0, 0, 255]); // spans 2x2 cells of 32 px
  setPx(b, 90, 90, [0, 0, 0, 255]);
  const r = PNG.diffImages(a, b, { thresholdPct: 100 });
  assert.equal(r.regionsTotal, 2); assert.equal(r.regions[0].count, 1600); assert.deepEqual([r.regions[0].x, r.regions[0].y, r.regions[0].w, r.regions[0].h], [0, 0, 64, 64]);
  const s = PNG.diffImages(solid(10, 10, [0, 0, 0]), solid(10, 11, [0, 0, 0]));
  assert.equal(s.verdict, 'fail'); assert.equal(s.reason, 'size-mismatch'); assert.deepEqual(s.size, { a: [10, 10], b: [10, 11] });
});
test('comparePng: deterministic diff PNG, sha of both inputs, nothing stored when equal', () => {
  const a = solid(16, 16, [250, 250, 250]); const b = solid(16, 16, [250, 250, 250]); setPx(b, 2, 2, [10, 10, 10, 255]);
  const A = PNG.encodePng(a); const B = PNG.encodePng(b);
  const r1 = PNG.comparePng(A, B, { thresholdPct: 0 }); const r2 = PNG.comparePng(A, B, { thresholdPct: 0 });
  assert.equal(r1.verdict, 'fail'); assert.ok(r1.diffPng.equals(r2.diffPng)); assert.deepEqual({ ...r1, diffPng: null }, { ...r2, diffPng: null });
  assert.equal(r1.shaA, createHash('sha256').update(A).digest('hex'));
  assert.equal(PNG.decodePng(r1.diffPng).width, 16);
  const same = PNG.comparePng(A, A); assert.equal(same.verdict, 'pass'); assert.equal(same.diffPng, null);
});
test('isBlank: one colour is blank, two colours are not', () => {
  assert.equal(PNG.isBlank(solid(5, 5, [255, 255, 255])), true);
  const x = solid(5, 5, [255, 255, 255]); setPx(x, 1, 1, [254, 255, 255, 255]); assert.equal(PNG.isBlank(x), false);
});
test('a hand-made PNG with a huge claimed size is refused before inflating (decompression bomb)', () => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(30000, 0); ihdr.writeUInt32BE(30000, 4); ihdr[8] = 8; ihdr[9] = 2;
  const chunk = (t, b) => { const o = Buffer.alloc(12 + b.length); o.writeUInt32BE(b.length, 0); o.write(t, 4, 'latin1'); b.copy(o, 8); o.writeUInt32BE(PNG.crc32(o, 4, 8 + b.length), 8 + b.length); return o; };
  const bomb = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(1000))), chunk('IEND', Buffer.alloc(0))]);
  assert.throws(() => PNG.decodePng(bomb), (e) => e.code === 'PNG_TOO_LARGE');
});
