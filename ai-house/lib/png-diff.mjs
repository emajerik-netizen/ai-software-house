// AI Software House - pure Node PNG decoder / encoder and pixel diff (Extension 5, phase V; plan 3.7). Zero dependencies (node:zlib only), no network, deterministic.
// Decoder: 8-bit grayscale (0), RGB (2), gray+alpha (4), RGBA (6), non-interlaced, filters 0-4, every chunk CRC checked. Anything else (palette, 16-bit, Adam7)
// is refused with PngError code PNG_UNSUPPORTED - the caller records that as N/A, never as PASS. Size limits protect memory (bytes, pixels, inflated size).
// Diff: per pixel the maximum per-channel delta (RGBA) is compared with `tolerance`; ignore regions are skipped; the result carries the mismatch ratio, merged
// bounding boxes and a red-overlay diff PNG. Same inputs -> same output bytes (the encoder uses filter 0 and a fixed deflate level).
import { inflateSync, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

export const MAX_PNG_BYTES = 20 * 1024 * 1024;
export const MAX_PIXELS = 16 * 1024 * 1024; // 16 Mpx: the capture cap is 3840 x 4000 = 15.4 Mpx
export const MAX_DIMENSION = 30000;
const MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export class PngError extends Error {
  constructor(code, message, vars = {}) { super(message); this.name = 'PngError'; this.code = code; this.vars = vars; }
}
const perr = (code, message, vars) => new PngError(code, message, vars);

// ---------------------------------------------------------------- CRC32 (PNG chunk checksum)
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf, start = 0, end = buf.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------- header only (cheap): { width, height, bitDepth, colorType, interlace }
export function readHeader(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(MAGIC)) throw perr('PNG_INVALID', 'not a PNG file (magic bytes)');
  if (buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR') throw perr('PNG_INVALID', 'not a PNG file (IHDR chunk)');
  if (crc32(buf, 12, 29) !== buf.readUInt32BE(29)) throw perr('PNG_INVALID', 'the IHDR checksum is wrong');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25], compression: buf[26], filter: buf[27], interlace: buf[28] };
}
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

// ---------------------------------------------------------------- decoder -> { width, height, data: Uint8Array RGBA (length w*h*4) }
export function decodePng(input, { maxPixels = MAX_PIXELS, maxBytes = MAX_PNG_BYTES } = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length > maxBytes) throw perr('PNG_TOO_LARGE', 'the PNG file is too large', { max: maxBytes });
  const h = readHeader(buf);
  if (h.interlace !== 0) throw perr('PNG_UNSUPPORTED', 'interlaced (Adam7) PNG files are not supported', { what: 'interlaced' });
  if (h.bitDepth !== 8) throw perr('PNG_UNSUPPORTED', `only 8-bit PNG files are supported (this one is ${h.bitDepth}-bit)`, { what: h.bitDepth + '-bit' });
  if (!Object.hasOwn(CHANNELS, h.colorType)) throw perr('PNG_UNSUPPORTED', h.colorType === 3 ? 'palette PNG files are not supported' : 'unsupported PNG colour type', { what: 'colorType ' + h.colorType });
  if (h.compression !== 0 || h.filter !== 0) throw perr('PNG_INVALID', 'unknown compression or filter method');
  if (!h.width || !h.height || h.width > MAX_DIMENSION || h.height > MAX_DIMENSION || h.width * h.height > maxPixels) throw perr('PNG_TOO_LARGE', 'the picture has too many pixels', { width: h.width, height: h.height, max: maxPixels });
  const ch = CHANNELS[h.colorType]; const stride = h.width * ch; const rawSize = (stride + 1) * h.height;
  // chunks
  const idat = []; let pos = 33; let sawEnd = false;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos); const type = buf.toString('latin1', pos + 4, pos + 8);
    const end = pos + 8 + len;
    if (len > buf.length || end + 4 > buf.length) throw perr('PNG_INVALID', 'truncated chunk');
    if (crc32(buf, pos + 4, end) !== buf.readUInt32BE(end)) throw perr('PNG_INVALID', 'a chunk checksum is wrong', { chunk: type });
    if (type === 'IDAT') idat.push(buf.subarray(pos + 8, end));
    else if (type === 'IEND') { sawEnd = true; break; }
    pos = end + 4;
  }
  if (!sawEnd) throw perr('PNG_INVALID', 'the PNG has no IEND chunk');
  if (!idat.length) throw perr('PNG_INVALID', 'the PNG has no image data');
  let raw;
  try { raw = inflateSync(Buffer.concat(idat), { maxOutputLength: rawSize + 16 }); } catch (e) { throw perr('PNG_INVALID', 'the image data cannot be decompressed', { reason: String(e.code || e.message).slice(0, 40) }); }
  if (raw.length !== rawSize) throw perr('PNG_INVALID', 'the image data has the wrong size');
  // unfilter (in place into `px`, one row at a time)
  const px = new Uint8Array(stride * h.height);
  for (let y = 0; y < h.height; y++) {
    const ft = raw[y * (stride + 1)]; const src = y * (stride + 1) + 1; const row = y * stride; const up = row - stride;
    if (ft > 4) throw perr('PNG_INVALID', 'unknown row filter', { filter: ft });
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x]; const a = x >= ch ? px[row + x - ch] : 0; const b = y > 0 ? px[up + x] : 0; const c = x >= ch && y > 0 ? px[up + x - ch] : 0;
      let r;
      if (ft === 0) r = v; else if (ft === 1) r = v + a; else if (ft === 2) r = v + b; else if (ft === 3) r = v + ((a + b) >> 1);
      else { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      px[row + x] = r & 0xff;
    }
  }
  // -> RGBA
  const data = new Uint8Array(h.width * h.height * 4); const n = h.width * h.height;
  if (h.colorType === 6) data.set(px);
  else for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (h.colorType === 2) { data[o] = px[i * 3]; data[o + 1] = px[i * 3 + 1]; data[o + 2] = px[i * 3 + 2]; data[o + 3] = 255; }
    else if (h.colorType === 0) { data[o] = data[o + 1] = data[o + 2] = px[i]; data[o + 3] = 255; }
    else { data[o] = data[o + 1] = data[o + 2] = px[i * 2]; data[o + 3] = px[i * 2 + 1]; }
  }
  return { width: h.width, height: h.height, data, colorType: h.colorType };
}

// ---------------------------------------------------------------- encoder (RGBA 8-bit, filter 0, fixed level -> deterministic) -> Buffer
const chunk = (type, body) => {
  const out = Buffer.alloc(12 + body.length); out.writeUInt32BE(body.length, 0); out.write(type, 4, 'latin1'); body.copy(out, 8);
  out.writeUInt32BE(crc32(out, 4, 8 + body.length), 8 + body.length); return out;
};
export function encodePng({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) throw perr('PNG_TOO_LARGE', 'invalid picture size', { width, height });
  if (!data || data.length !== width * height * 4) throw perr('PNG_INVALID', 'the pixel data has the wrong length');
  const stride = width * 4; const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (stride + 1)] = 0; Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([MAGIC, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- ignore regions: "x,y,w,h" separated by ";" or an array of {x,y,w,h}
export function parseIgnore(v) {
  if (v == null || v === '') return [];
  const list = Array.isArray(v) ? v : String(v).split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const p = s.split(',').map((x) => x.trim()); return { x: p[0], y: p[1], w: p[2], h: p[3], extra: p.length !== 4 }; });
  if (list.length > 50) throw perr('PNG_BAD_IGNORE', 'too many ignore regions (max 50)');
  return list.map((r) => {
    const o = { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
    if (r.extra || ![o.x, o.y, o.w, o.h].every((n) => Number.isInteger(n) && n >= 0 && n <= MAX_DIMENSION) || o.w < 1 || o.h < 1) throw perr('PNG_BAD_IGNORE', 'an ignore region looks like x,y,w,h (whole numbers, w and h at least 1)');
    return o;
  });
}

// ---------------------------------------------------------------- diff of two decoded images
// -> { verdict: 'pass'|'fail', reason?, width, height, compared, ignored, mismatched, ratio (0..1), ratioPct, tolerance, thresholdPct, regions: [{x,y,w,h,count}], bbox, diff: {width,height,data} | null }
export function diffImages(a, b, { tolerance = 0, ignore = [], thresholdPct = 0.1, cell = 32, maxRegions = 20 } = {}) {
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) throw perr('PNG_BAD_OPTION', 'tolerance must be a whole number from 0 to 255');
  if (!(typeof thresholdPct === 'number' && thresholdPct >= 0 && thresholdPct <= 100)) throw perr('PNG_BAD_OPTION', 'threshold must be a percentage from 0 to 100');
  if (a.width !== b.width || a.height !== b.height) return { verdict: 'fail', reason: 'size-mismatch', size: { a: [a.width, a.height], b: [b.width, b.height] }, width: a.width, height: a.height, compared: 0, ignored: 0, mismatched: 0, ratio: 1, ratioPct: 100, tolerance, thresholdPct, regions: [], bbox: null, diff: null };
  const { width: W, height: H } = a; const total = W * H;
  const skip = new Uint8Array(total); let ignored = 0;
  for (const r of ignore) for (let y = r.y; y < Math.min(H, r.y + r.h); y++) for (let x = r.x; x < Math.min(W, r.x + r.w); x++) { const i = y * W + x; if (!skip[i]) { skip[i] = 1; ignored++; } }
  if (total - ignored <= 0) return { verdict: 'na', reason: 'all-ignored', detail: 'the ignore regions cover the whole picture: nothing was compared', width: W, height: H, compared: 0, ignored, mismatched: 0, ratio: 0, ratioPct: 0, tolerance, thresholdPct, regions: [], bbox: null, diff: null };
  const out = new Uint8Array(total * 4); const cw = Math.ceil(W / cell); const ch = Math.ceil(H / cell); const cells = new Uint32Array(cw * ch);
  let mismatched = 0; let minX = W; let minY = H; let maxX = -1; let maxY = -1;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    // faded grey copy of the baseline (a quarter of the colour): the red marks stay readable
    const g = ((a.data[o] * 30 + a.data[o + 1] * 59 + a.data[o + 2] * 11) / 100) | 0; const faded = 255 - (((255 - g) * 0.35) | 0);
    if (skip[i]) { out[o] = 200; out[o + 1] = 210; out[o + 2] = 240; out[o + 3] = 255; continue; } // ignored: pale blue
    const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]), Math.abs(a.data[o + 3] - b.data[o + 3]));
    if (d > tolerance) {
      mismatched++; out[o] = 255; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 255;
      const x = i % W; const y = (i / W) | 0; cells[((y / cell) | 0) * cw + ((x / cell) | 0)]++;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    } else { out[o] = out[o + 1] = out[o + 2] = faded; out[o + 3] = 255; }
  }
  const compared = total - ignored; const ratio = compared > 0 ? mismatched / compared : 0;
  // merge 4-connected flagged cells into regions (bounding box of the pixels they hold is approximated by the cells)
  const seen = new Uint8Array(cw * ch); const regions = [];
  for (let c = 0; c < cells.length; c++) {
    if (!cells[c] || seen[c]) continue;
    const stack = [c]; seen[c] = 1; let x0 = cw; let y0 = ch; let x1 = -1; let y1 = -1; let count = 0;
    while (stack.length) {
      const k = stack.pop(); const cx = k % cw; const cy = (k / cw) | 0; count += cells[k];
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) { if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue; const nk = ny * cw + nx; if (cells[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); } }
    }
    regions.push({ x: x0 * cell, y: y0 * cell, w: Math.min(W, (x1 + 1) * cell) - x0 * cell, h: Math.min(H, (y1 + 1) * cell) - y0 * cell, count });
  }
  regions.sort((p, q) => q.count - p.count || p.y - q.y || p.x - q.x);
  const ratioPct = Math.round(ratio * 1e6) / 1e4; // percent with 4 decimals
  const verdict = ratio * 100 <= thresholdPct ? 'pass' : 'fail';
  return { verdict, ...(verdict === 'fail' ? { reason: 'over-threshold' } : {}), width: W, height: H, compared, ignored, mismatched, ratio, ratioPct, tolerance, thresholdPct,
    regions: regions.slice(0, maxRegions), regionsTotal: regions.length, bbox: mismatched ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null, diff: { width: W, height: H, data: out } };
}

// ---------------------------------------------------------------- one call on two PNG buffers
// -> the diffImages result + { diffPng: Buffer|null, shaA, shaB } ; { verdict: 'na', reason: 'unsupported-format'|'invalid-png', detail } when a file cannot be decoded (NEVER pass)
export function comparePng(bufA, bufB, opts = {}) {
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  let A; let B;
  try { A = decodePng(bufA, opts); B = decodePng(bufB, opts); }
  catch (e) {
    if (!(e instanceof PngError)) throw e;
    return { verdict: 'na', reason: e.code === 'PNG_UNSUPPORTED' ? 'unsupported-format' : e.code === 'PNG_TOO_LARGE' ? 'too-large' : 'invalid-png', detail: e.message, diffPng: null, shaA: sha(bufA), shaB: sha(bufB) };
  }
  const r = diffImages(A, B, opts);
  const diffPng = r.diff && r.mismatched > 0 ? encodePng(r.diff) : null;
  const { diff, ...rest } = r;
  return { ...rest, diffPng, shaA: sha(bufA), shaB: sha(bufB) };
}

// blank-capture detection: true when every pixel has the same colour (an empty page), or the picture is fully transparent
export function isBlank(img, { minDistinct = 2 } = {}) {
  const d = img.data; if (!d.length) return true;
  const seen = new Set();
  for (let i = 0; i < d.length; i += 4) { seen.add((d[i] << 24 | d[i + 1] << 16 | d[i + 2] << 8 | d[i + 3]) >>> 0); if (seen.size >= minDistinct) return false; }
  return true;
}
