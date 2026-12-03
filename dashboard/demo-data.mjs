// Synthetic demo data for `house.mjs dashboard --demo`. Everything here is invented: fake projects, fake numbers.
// buildDemo(dir) writes a complete, throw-away AI_HOUSE_ROOT (events, config, org, pricing, manual data, fake agents and
// fake Graphify graphs) into `dir`. It never reads any real data.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
// ---- demo app previews (Extension 4 / P1b): served read-only from memory by dashboard/agents-api.mjs, never written to a store ----
const SK_DEMO = process.env.AIH_DEMO_LANG === 'sk';
const dtx = (en, sk) => (SK_DEMO ? sk : en);
function mockHtml({ title, lead, rows, cta, accent }) {
  const li = rows.map((r) => `<li><span class="dot"></span><span><b>${r[0]}</b><br><small>${r[1]}</small></span></li>`).join('');
  return `<!doctype html><html lang="${SK_DEMO ? 'sk' : 'en'}"><head><title>${title}</title><style>
body{margin:0;font-family:system-ui,sans-serif;background:#f5f6fa;color:#1c2030}
[data-theme=dark] body{background:#141722;color:#eceef6}
.bar{background:${accent};color:#fff;padding:18px 20px;font-size:18px;font-weight:700}
.card{margin:16px;padding:18px;background:#fff;border-radius:14px;box-shadow:0 1px 4px rgba(0,0,0,.12)}
[data-theme=dark] .card{background:#1f2335;box-shadow:none}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 12px;color:#586079}[data-theme=dark] p{color:#a6adc4}
ul{list-style:none;margin:0 0 14px;padding:0}li{display:flex;gap:10px;padding:9px 0;border-bottom:1px solid #e3e6ef}
[data-theme=dark] li{border-color:#2d3350}small{color:#6b7391}[data-theme=dark] small{color:#9199b3}
.dot{width:10px;height:10px;border-radius:50%;background:${accent};margin-top:5px;flex:none}
button{background:${accent};color:#fff;border:0;border-radius:10px;padding:12px 18px;font-size:15px;font-weight:600;width:100%}
</style></head><body><div class="bar">${title}</div><div class="card"><h1>${lead}</h1><p>${dtx('Synthetic demo data only.', 'Len vymyslené ukážkové údaje.')}</p><ul>${li}</ul><button type="button">${cta}</button></div></body></html>`;
}
export const DEMO_PRODUCTS = [
  { id: 'prd-de000001', name: dtx('Customer portal (demo)', 'Zákaznícky portál (ukážka)') },
  { id: 'prd-de000002', name: dtx('Notes app (demo)', 'Appka poznámok (ukážka)') },
];
const dm = (id, product, screen, iteration, title, status, ago, html, extra = {}) => ({ manifest: { id, product, title, screen, iteration, supersedes: null, version: 1, kind: 'mockup-html', file: 'preview.html', bytes: Buffer.byteLength(html), claimedBy: 'ui-designer', ts: new Date(Date.now() - ago * 3600e3).toISOString(), status, note: '', themes: ['light', 'dark'], frames: ['phone', 'tablet', 'desktop'], approvalId: null, ...extra }, html });
export function demoPreviews() {
  const L = [dtx('Sign in', 'Prihlásenie'), dtx('Orders', 'Objednávky'), dtx('Notes', 'Poznámky')];
  return [
    dm('p-001', 'prd-de000001', 'login', 1, dtx('Sign-in screen', 'Prihlasovacia obrazovka'), 'changes-requested', 30, mockHtml({ title: L[0], lead: dtx('Welcome back', 'Vitajte späť'), rows: [[dtx('E-mail', 'E-mail'), 'name@example.com'], [dtx('Password', 'Heslo'), '••••••']], cta: dtx('Sign in', 'Prihlásiť sa'), accent: '#5b5bd6' }),
      { review: { verdict: 'changes', comment: dtx('Make the button bigger and add a "forgot password" line.', 'Tlačidlo nech je väčšie a pridajte riadok „zabudnuté heslo“.'), at: new Date(Date.now() - 26 * 3600e3).toISOString(), via: 'gui' } }),
    dm('p-002', 'prd-de000001', 'login', 2, dtx('Sign-in screen', 'Prihlasovacia obrazovka'), 'in-review', 5, mockHtml({ title: L[0], lead: dtx('Welcome back', 'Vitajte späť'), rows: [[dtx('E-mail', 'E-mail'), 'name@example.com'], [dtx('Password', 'Heslo'), '••••••'], [dtx('Forgot password?', 'Zabudnuté heslo?'), dtx('We send you a link', 'Pošleme vám odkaz')]], cta: dtx('Sign in', 'Prihlásiť sa'), accent: '#5b5bd6' }), { supersedes: 'p-001' }),
    dm('p-003', 'prd-de000001', 'orders', 1, dtx('Order list', 'Zoznam objednávok'), 'approved', 20, mockHtml({ title: L[1], lead: dtx('Your orders', 'Vaše objednávky'), rows: [['#1042', dtx('Shipped', 'Odoslané')], ['#1041', dtx('Packing', 'Balí sa')], ['#1040', dtx('Delivered', 'Doručené')]], cta: dtx('New order', 'Nová objednávka'), accent: '#0f9d8a' }), { review: { verdict: 'approve', comment: null, at: new Date(Date.now() - 19 * 3600e3).toISOString(), via: 'gui' } }),
    dm('p-001', 'prd-de000002', 'list', 1, dtx('Note list', 'Zoznam poznámok'), 'draft', 2, mockHtml({ title: L[2], lead: dtx('Today', 'Dnes'), rows: [[dtx('Buy milk', 'Kúpiť mlieko'), '08:00'], [dtx('Call the plumber', 'Zavolať inštalatérovi'), '10:30']], cta: dtx('Add note', 'Pridať poznámku'), accent: '#d9822b' })),
  ];
}
// what the Approvals tab shows for the demo plan / design approvals (the real dashboard reads it from the factory store)
export const demoApprovalDetails = () => ({
  'A-demo-0004': { kind: 'plan', productId: 'prd-de000001', product: DEMO_PRODUCTS[0].name, level: 'L3', ui: true, authDataPii: true, targets: ['web'], matches: true,
    commands: [{ gate: 'tests', line: dtx('Run the automated tests', 'Spustí automatické testy'), argv: ['npm', 'test'], standard: true }, { gate: 'build', line: dtx('Build the web app', 'Zostaví webovú appku'), argv: ['npm', 'run', 'build'], standard: true }] },
  'A-demo-0005': { kind: 'design', productId: 'prd-de000001', product: DEMO_PRODUCTS[0].name, previewId: 'p-002' },
  'A-demo-0006': { kind: 'design', productId: 'prd-de000001', previewId: 'p-105', stage: 'baseline', sha: demoCompare().bufs.get('p-105').sha256, screen: 'orders', theme: 'dark', width: 1280 },
});


// ---- demo Comparison workspace (Extension 5 / phase V): SYNTHETIC pictures drawn here (rectangles + the word DEMO burned into every image), never a real screenshot. The shape is the raw
// manifest / approval shape of the store, so the SAME builder (design-api.mjs buildCompare) and the SAME image route (compareImage) run for demo and for real data. Never written to a store.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function encPng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const GLYPH = { D: ['1110', '1001', '1001', '1001', '1001', '1001', '1110'], E: ['1111', '1000', '1110', '1000', '1000', '1000', '1111'], M: ['10001', '11011', '10101', '10001', '10001', '10001', '10001'], O: ['0110', '1001', '1001', '1001', '1001', '1001', '0110'] };
const hex = (v) => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
// kind: 'mock' (the design) | 'real' (the synthetic "screenshot": rows are lower, cards 8 px lower, the button is grey) ; theme light|dark ; w 1280 or 390
function drawScreen(w, h, theme, kind) {
  const px = new Uint8Array(w * h * 4); const dark = theme === 'dark';
  const C = dark ? { bg: 0x12141c, sf: 0x1c2030, bd: 0x2d3350, bar: 0x3a4060, ac: 0x6f8cff, on: 0x0b0e1a, grey: 0x4a5070 } : { bg: 0xf5f6fa, sf: 0xffffff, bd: 0xd9dce8, bar: 0xc6cad9, ac: 0x2f5bd8, on: 0xffffff, grey: 0xaab0c4 };
  const rect = (x, y, rw, rh, col) => { const [r, g, b] = hex(col); for (let yy = Math.max(0, y); yy < Math.min(h, y + rh); yy++) for (let xx = Math.max(0, x); xx < Math.min(w, x + rw); xx++) { const o = (yy * w + xx) * 4; px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255; } };
  const box = (x, y, rw, rh) => { rect(x, y, rw, rh, C.bd); rect(x + 1, y + 1, rw - 2, rh - 2, C.sf); };
  const wide = w > 600; const real = kind === 'real';
  rect(0, 0, w, h, C.bg);
  const left = wide ? 220 : 0; const top = 56;
  if (wide) { rect(0, 0, left, h, C.sf); rect(left - 1, 0, 1, h, C.bd); for (let i = 0; i < 5; i++) rect(24, 80 + i * 36, 120 - (i % 3) * 18, 10, C.bar); }
  rect(left, 0, w - left, top, C.sf); rect(left, top - 1, w - left, 1, C.bd); rect(left + 20, 22, 140, 12, C.bar);
  rect(w - 150, 14, 130, 28, real ? C.grey : C.ac); rect(w - 130, 25, 90, 6, real ? C.sf : C.on);
  const cy = (wide ? 84 : 76) + (real ? 8 : 0);
  if (wide) for (let i = 0; i < 3; i++) { box(left + 30 + i * 300, cy, 280, 100); rect(left + 46 + i * 300, cy + 18, 110, 8, C.bar); rect(left + 46 + i * 300, cy + 46, 70 + i * 14, 24, C.ac); }
  else for (let i = 0; i < 3; i++) { box(16, cy + i * 96, w - 32, 84); rect(32, cy + i * 96 + 16, 110, 8, C.bar); rect(32, cy + i * 96 + 40, 70 + i * 14, 22, C.ac); }
  const rowH = real ? 40 : 48; const ty = wide ? 210 : cy + 3 * 96 + 8; const tx = wide ? left + 30 : 16; const tw = wide ? w - left - 60 : w - 32;
  box(tx, ty, tw, 5 * rowH + 8);
  for (let r = 0; r < 5; r++) { rect(tx + 1, ty + 4 + r * rowH, tw - 2, 1, C.bd); rect(tx + 16, ty + 4 + r * rowH + rowH / 2 - 5, Math.round(tw * (0.22 + (r % 3) * 0.06)), 10, C.bar); rect(tx + tw - 90, ty + 4 + r * rowH + rowH / 2 - 5, 60, 10, C.bar); }
  // the word DEMO, burned in (scale 6), bottom right: no one can take this picture for a real one
  const sc = 6; let gx = w - 24 - (4 * 5 + 3) * sc - 6; const gy = h - 7 * sc - 18; rect(gx - 8, gy - 8, 4 * 5 * sc + 3 * sc + 16, 7 * sc + 16, C.ac);
  for (const ch of 'DEMO') { const g = GLYPH[ch]; const gw = g[0].length; for (let y = 0; y < 7; y++) for (let x = 0; x < gw; x++) if (g[y][x] === '1') rect(gx + x * sc, gy + y * sc, sc, sc, C.on); gx += (gw + 1) * sc; }
  return px;
}
function diffOf(a, b, w, h) {
  const out = new Uint8Array(w * h * 4); let n = 0; const cell = 32; const cw = Math.ceil(w / cell); const cells = new Uint32Array(cw * Math.ceil(h / cell));
  for (let i = 0; i < w * h; i++) { const o = i * 4; const d = Math.max(Math.abs(a[o] - b[o]), Math.abs(a[o + 1] - b[o + 1]), Math.abs(a[o + 2] - b[o + 2]));
    if (d > 0) { n++; out[o] = 255; out[o + 3] = 255; cells[((((i / w) | 0) / cell) | 0) * cw + (((i % w) / cell) | 0)]++; } else { const g = 255 - (((255 - ((a[o] * 30 + a[o + 1] * 59 + a[o + 2] * 11) / 100)) * 0.35) | 0); out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = 255; } }
  const seen = new Uint8Array(cells.length); const regions = [];
  for (let c = 0; c < cells.length; c++) { if (!cells[c] || seen[c]) continue; const st = [c]; seen[c] = 1; let x0 = cw; let y0 = 1e9; let x1 = -1; let y1 = -1; let cnt = 0;
    while (st.length) { const k = st.pop(); const cx = k % cw; const cyy = (k / cw) | 0; cnt += cells[k]; x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cyy); y1 = Math.max(y1, cyy);
      for (const [nx, ny] of [[cx - 1, cyy], [cx + 1, cyy], [cx, cyy - 1], [cx, cyy + 1]]) { if (nx < 0 || ny < 0 || nx >= cw) continue; const nk = ny * cw + nx; if (nk < cells.length && cells[nk] && !seen[nk]) { seen[nk] = 1; st.push(nk); } } }
    regions.push({ x: x0 * cell, y: y0 * cell, w: Math.min(w, (x1 + 1) * cell) - x0 * cell, h: Math.min(h, (y1 + 1) * cell) - y0 * cell, count: cnt }); }
  regions.sort((p, q) => q.count - p.count);
  return { png: encPng(w, h, out), mismatched: n, ratioPct: Math.round((n / (w * h)) * 1e6) / 1e4, regions: regions.slice(0, 8) };
}
let COMPARE = null;
export function demoCompare() {
  if (COMPARE) return COMPARE;
  const pid = DEMO_PRODUCTS[0].id; const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const bufs = new Map(); const previews = [];
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const put = (id, buf) => { bufs.set(id, { buf, sha256: sha(buf) }); return bufs.get(id).sha256; };
  const base = { product: pid, version: '0.8.2-rc1', claimedBy: 'ui-designer', approvalId: null };
  const cap = (id, theme, width, kind, h, extra = {}, hrs = 3) => { const H = width > 600 ? 800 : 844; const px = drawScreen(width, H, theme, kind); const buf = encPng(width, H, px); const s = put(id, buf);
    previews.push({ ...base, id, title: `orders ${theme} ${width}px`, screen: 'orders', iteration: extra.iteration || 1, supersedes: extra.supersedes || null, supersededBy: extra.supersededBy || null, kind: 'screenshot', file: 'preview.png', sha256: s, bytes: buf.length, ts: ago(hrs), status: 'draft', artifact: 'screenshot',
      themes: [theme], frames: [width > 600 ? 'desktop' : 'phone'], capture: { tool: 'house.mjs visual capture', engine: 'demo-synthetic', toolVersion: '0.0-demo', browser: 'demo renderer (not a browser)', url: 'http://127.0.0.1:0/demo', viewport: { width, height: H }, dpr: 1, theme, locale: 'sk-SK', state: 'default', fixture: 'demo-fixture (synthetic)', capturedAt: ago(hrs), env: { os: 'demo', browserMajor: 0 }, mode: 'demo' } });
    return { px, W: width, H }; };
  const mock = (id, title, theme, width, hrs) => { const H = width > 600 ? 800 : 844; const buf = encPng(width, H, drawScreen(width, H, theme, 'mock')); const s = put(id, buf);
    previews.push({ ...base, id, title, screen: 'orders', iteration: 1, supersedes: null, kind: 'mockup-image', file: 'preview.png', sha256: s, bytes: buf.length, ts: ago(hrs), status: 'approved', artifact: 'mockup', themes: [theme], frames: [width > 600 ? 'desktop' : 'phone'] }); };
  mock('p-101', dtx('Order list (desktop, light)', 'Zoznam objednávok (počítač, svetlý)'), 'light', 1280, 70); mock('p-102', dtx('Order list (phone, light)', 'Zoznam objednávok (telefón, svetlý)'), 'light', 390, 70); mock('p-103', dtx('Order list (desktop, dark)', 'Zoznam objednávok (počítač, tmavý)'), 'dark', 1280, 69);
  const a = cap('p-104', 'light', 1280, 'mock', 0, { supersededBy: 'p-110' }, 30); cap('p-105', 'dark', 1280, 'mock', 0, {}, 28); const c = cap('p-106', 'light', 390, 'mock', 0, { supersededBy: 'p-111' }, 30); cap('p-107', 'dark', 390, 'mock', 0, {}, 28);
  const b = cap('p-110', 'light', 1280, 'real', 0, { iteration: 2, supersedes: 'p-104' }, 3); const d = cap('p-111', 'light', 390, 'real', 0, { iteration: 2, supersedes: 'p-106' }, 3);
  const dif = (id, A, B, bl, cn, width) => { const r = diffOf(A.px, B.px, A.W, A.H); const s = put(id, r.png);
    previews.push({ ...base, id, title: `diff orders light ${width}px ${bl} vs ${cn}`, screen: 'orders', iteration: 1, supersedes: null, kind: 'mockup-image', file: 'preview.png', sha256: s, bytes: r.png.length, ts: ago(3), status: 'draft', artifact: 'diff', capture: { tool: 'house.mjs visual diff', theme: 'light', viewport: { width, height: A.H }, state: 'default' },
      diffOf: { baseline: bl, candidate: cn, mismatched: r.mismatched, ratioPct: r.ratioPct, thresholdPct: 0.1, tolerance: 0, regions: r.regions } }); };
  dif('p-112', a, b, 'p-104', 'p-110', 1280); dif('p-113', c, d, 'p-106', 'p-111', 390);
  previews.push({ ...base, id: 'p-003', title: dtx('Order list', 'Zoznam objednávok'), screen: 'orders', iteration: 1, supersedes: null, kind: 'mockup-html', file: 'preview.html', sha256: 'a'.repeat(64), bytes: 2000, ts: ago(20), status: 'approved', artifact: 'mockup', themes: ['light', 'dark'], frames: ['phone', 'tablet', 'desktop'] },
    { ...base, id: 'p-002', title: dtx('Sign-in screen', 'Prihlasovacia obrazovka'), screen: 'login', iteration: 2, supersedes: null, kind: 'mockup-html', file: 'preview.html', sha256: 'b'.repeat(64), bytes: 2000, ts: ago(5), status: 'in-review', artifact: 'mockup', themes: ['light', 'dark'], frames: ['phone', 'tablet', 'desktop'] });
  const ap = (id, status, previewId, hrs) => ({ id, kind: 'design', title: `Baseline ${previewId}`, status, created: ago(hrs), decidedAt: status === 'PENDING' ? null : ago(hrs - 1), decidedVia: status === 'PENDING' ? null : 'gui', subject: { productId: pid, previewId, rev: bufs.get(previewId).sha256, stage: 'baseline' } });
  const approvals = [ap('A-demo-0006', 'PENDING', 'p-105', 27), ap('A-demo-0007', 'APPROVED', 'p-104', 29), ap('A-demo-0008', 'APPROVED', 'p-106', 29)];
  const F = (id, severity, status, category, text, previewId, region) => ({ id, severity, status, category, screen: 'orders', text, evidence: { previewId }, region });
  const findings = [
    F('F-0002', 'major', 'open', 'visual', dtx('Table rows are lower than in the design (32 px instead of 40 px).', 'Riadky tabuľky sú nižšie ako v návrhu (32 px namiesto 40 px).'), 'p-110', { x: 19, y: 26, w: 78, h: 28 }),
    F('F-0003', 'minor', 'unverified', 'visual', dtx('The indicator cards sit 8 px lower than in the design.', 'Karty ukazovateľov sú posunuté o 8 px nižšie ako v návrhu.'), 'p-110', { x: 19, y: 10, w: 78, h: 14 }),
    F('F-0005', 'minor', 'open', 'usability', dtx('The main button is grey instead of the accent colour.', 'Hlavné tlačidlo je sivé namiesto akcentovej farby.'), 'p-110', null)];
  COMPARE = { byProduct: { [pid]: { previews, approvals, approvedIds: ['p-104', 'p-106'], findings } }, bufs, approvals, image: (p, id) => (p === pid ? bufs.get(id) || null : null), baselineApproval: approvals[0], previews };
  return COMPARE;
}

// ---- demo Factory tab (Extension 4 / P1d): two invented products in the shape of dashboard/factory-api.mjs (the real tab derives it from the store).
// One has "kód overený" (code verified, not yet ready for handover), one is blocked. Never written to a store.
export function demoFactory() {
  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const G = (gate, group, state, status, extra = {}) => ({ gate, group, state, status, weight: 1, reason: null, text: null, via: null, evidenceType: null, writer: null, attested: null, missing: null, warnings: null, ...extra });
  const rec = (gate, ts, o = {}) => ({ recId: 'R-demo-' + gate, gate, verdict: 'PASS', ts, evidenceType: 'local-build', writer: 'exec-runner', exitCode: 0, durationMs: 41000, testCount: null, reason: null, host: 'darwin', claimedBy: 'qa-tester', argv: [], logTail: null, ...o });
  const TXT = {
    noAcc: dtx('you have not confirmed the real app yet', 'skutočnú appku si ešte nepotvrdil'), noRel: dtx('you have not approved the release yet', 'zatiaľ nemáš schválenie vydania'),
    tool: dtx('the tool for this gate does not exist yet (a later stage)', 'nástroj pre túto bránu zatiaľ neexistuje (neskoršia etapa)'), exit: dtx('the command failed (non-zero exit code)', 'príkaz zlyhal (nenulový návratový kód)'),
    stale: dtx('out of date: the files changed after this result', 'zastarané: súbory sa po tomto výsledku zmenili'), att: dtx('the hook did not confirm which agent ran it', 'hook nepotvrdil, že ho spustil daný agent'),
    a11y: dtx('the browser accessibility checks (focus, keyboard, touch targets, motion) have not been run yet', 'kontroly prístupnosti v prehliadači (fokus, klávesnica, veľkosť tlačidiel, pohyb) sa ešte nespustili'),
    dq: dtx('the accessibility checks are not complete or failed, so the design quality cannot be confirmed', 'kontroly prístupnosti nie sú dokončené alebo zlyhali, preto sa kvalita dizajnu nedá potvrdiť'),
    phaseV: dtx('Run: house.mjs design check a11y | responsive | interaction --url http://127.0.0.1:<port>', 'Spustite: house.mjs design check a11y | responsive | interaction --url http://127.0.0.1:<port>'),
    prev: dtx('an approved preview is not the check of the real app', 'schválený náhľad nenahradí kontrolu skutočnej appky'),
  };
  const notes = { text: dtx('Open issues are not tracked yet, so "no serious open issue" is not checked.', 'Otvorené problémy sa zatiaľ nesledujú, preto sa "žiadny vážny otvorený problém" nekontroluje.') };
  // ---- Notes app: code verified, not ready for handover (visual check + release approval missing)
  const nGates = [G('requirements', 'CODE', 'mandatory', 'PASS', { evidenceType: 'declared', writer: 'gate-set' }), G('architecture', 'CODE', 'mandatory', 'PASS', { evidenceType: 'declared', writer: 'gate-set' }), G('environment', 'CODE', 'mandatory', 'PASS', { evidenceType: 'env-probe', writer: 'env-probe' }),
    G('build', 'CODE', 'mandatory', 'PASS', { weight: 3, evidenceType: 'local-build', writer: 'exec-runner' }), G('unit-tests', 'CODE', 'mandatory', 'PASS', { weight: 3, evidenceType: 'local-build', writer: 'exec-runner' }),
    G('code-review', 'CODE', 'mandatory', 'PASS', { weight: 2, evidenceType: 'agent-review', writer: 'gate-set', attested: { agentType: 'code-reviewer', shadowed: false } }), G('docs', 'CODE', 'mandatory', 'PASS', { evidenceType: 'declared', writer: 'gate-set' }),
    G('security', 'CODE', 'mandatory', 'PASS', { weight: 2, evidenceType: 'agent-review', writer: 'gate-set', attested: { agentType: 'security-reviewer', shadowed: false } }), G('visual-qa', 'CODE', 'mandatory', 'PASS', { weight: 2, via: 'owner' }), G('design-review', 'CODE', 'na', 'NA', { reason: 'not-ui' }),
    G('package', 'DELIVERY', 'mandatory', 'PASS', { weight: 2, evidenceType: 'local-build', writer: 'exec-runner' }), G('checksums', 'DELIVERY', 'mandatory', 'PASS', { evidenceType: 'local-build', writer: 'exec-runner' }),
    G('design-direction', 'DELIVERY', 'mandatory', 'PASS', { via: 'director-note' }),
    G('accessibility', 'DELIVERY', 'mandatory', 'BLOCKED', { weight: 2, reason: 'a11y-browser-checks-not-run', text: TXT.a11y, hint: TXT.phaseV }),
    G('design-quality', 'DELIVERY', 'mandatory', 'BLOCKED', { weight: 2, reason: 'a11y-measured', text: TXT.dq, hint: TXT.phaseV }),
    G('release', 'DELIVERY', 'mandatory', 'MISSING', { weight: 2, reason: 'no-release-approval', text: TXT.noRel })];
  // the owner confirmed the real app (visual-qa) in this demo; the release approval is what is missing
  const nBlock = [{ gate: 'accessibility', status: 'BLOCKED', reason: 'a11y-browser-checks-not-run', text: TXT.a11y, hint: TXT.phaseV }, { gate: 'design-quality', status: 'BLOCKED', reason: 'a11y-measured', text: TXT.dq, hint: TXT.phaseV }, { gate: 'release', status: 'MISSING', reason: 'no-release-approval', text: TXT.noRel }];
  const notes1 = [{ id: 'issues-not-tracked', text: notes.text }];
  const notesApp = { id: DEMO_PRODUCTS[1].id, name: DEMO_PRODUCTS[1].name, targets: ['android'], version: '1.4.0', phase: 'verification', status: 'active', level: 'L2', ui: true, state: 'code', codeVerified: true, deliveryReady: false, score: 92, blockers: nBlock, blockerCount: nBlock.length, notes: notes1, integrity: { status: 'ok' },
    gates: [{ gate: 'build', status: 'PASS' }, { gate: 'unit-tests', status: 'PASS' }, { gate: 'security', status: 'PASS' }, { gate: 'visual-qa', status: 'PASS' }], pending: [], previewCount: 1, tokens: { quality: 'MEASURED', basis: 'repository-folder', days: 90, shared: 0, value: null }, checkedAt: ago(2), planLocked: true, updatedAt: ago(2) };
  const notesDetail = { allBlockers: nBlock, gates: nGates, team: ['android-developer', 'qa-tester', 'code-reviewer', 'security-reviewer', 'tech-writer'].map((a, i) => ({ agent: a, planned: true, attestedOn: i === 2 ? ['code-review'] : i === 3 ? ['security'] : [] })),
    approvals: [{ id: 'A-demo-0011', kind: 'acceptance', title: dtx('Real app checked on a phone', 'Skutočná appka skontrolovaná na telefóne'), status: 'APPROVED', created: ago(5), decidedAt: ago(4), decidedVia: 'gui' }],
    artifacts: [{ gate: 'package', kind: 'package', path: 'app/build/outputs/apk/release/notes-1.4.0.apk', bytes: 8423412, sha256: 'a41c6e0d5b8e2f93d7c1a06b4e5f7a82c9d3e1f0b6a45c78d2e9f301a5b6c7d8', status: 'PASS' }, { gate: 'unit-tests', kind: 'report', path: 'app/build/reports/tests/index.html', bytes: 214310, sha256: '41ad9c3e7b2f5a60c8d1e4f7a9b3c5d2e6f80a1b4c7d9e2f3a5b6c8d0e1f2a3b', status: 'PASS' }],
    history: [rec('checksums', ago(2.1), { durationMs: 2100 }), rec('package', ago(2.4), { durationMs: 96000, argv: ['./gradlew', 'assembleRelease'], logTail: 'BUILD SUCCESSFUL in 1m 36s\n42 actionable tasks: 8 executed, 34 up-to-date' }), rec('unit-tests', ago(3), { durationMs: 58000, testCount: 142, argv: ['./gradlew', 'testDebugUnitTest'], logTail: '142 tests completed, 0 failed\nBUILD SUCCESSFUL in 58s' }), rec('build', ago(3.2), { durationMs: 74000, argv: ['./gradlew', 'assembleDebug'], logTail: 'BUILD SUCCESSFUL in 1m 14s' })],
    env: { host: 'darwin', ok: true, results: [{ id: 'jdk', found: true, version: '17.0.9', required: true }, { id: 'android-sdk', found: true, version: '34', required: true }, { id: 'gradle', found: true, version: '8.5', required: true }], missing: [] }, hasRev: true };
  // ---- Customer portal: blocked (build failed, tests out of date, the review was not attested, two approvals wait)
  const pGates = [G('requirements', 'CODE', 'mandatory', 'PASS', { evidenceType: 'declared', writer: 'gate-set' }), G('architecture', 'CODE', 'mandatory', 'PASS', { evidenceType: 'declared', writer: 'gate-set' }), G('environment', 'CODE', 'mandatory', 'PASS', { evidenceType: 'env-probe', writer: 'env-probe' }),
    G('build', 'CODE', 'mandatory', 'FAIL', { weight: 3, reason: 'exit-code', text: TXT.exit, evidenceType: 'local-build', writer: 'exec-runner' }), G('unit-tests', 'CODE', 'mandatory', 'STALE', { weight: 3, reason: 'stale', text: TXT.stale, evidenceType: 'local-build', writer: 'exec-runner' }),
    G('code-review', 'CODE', 'mandatory', 'MISSING', { weight: 2, reason: 'no-record', text: dtx('no result recorded yet', 'zatiaľ nie je zapísaný výsledok') }), G('docs', 'CODE', 'mandatory', 'MISSING', { reason: 'no-record', text: dtx('no result recorded yet', 'zatiaľ nie je zapísaný výsledok') }),
    G('security', 'CODE', 'mandatory', 'UNVERIFIED', { weight: 2, reason: 'not-attested', text: TXT.att, evidenceType: 'agent-review', writer: 'gate-set' }), G('visual-qa', 'CODE', 'mandatory', 'MISSING', { weight: 2, reason: 'preview-approval-is-not-acceptance', text: TXT.prev }),
    G('design-review', 'CODE', 'mandatory', 'MISSING', { reason: 'no-record', text: dtx('no result recorded yet', 'zatiaľ nie je zapísaný výsledok') }),
    G('package', 'DELIVERY', 'mandatory', 'MISSING', { weight: 2, reason: 'no-record', text: dtx('no result recorded yet', 'zatiaľ nie je zapísaný výsledok') }), G('checksums', 'DELIVERY', 'mandatory', 'MISSING', { reason: 'no-record', text: dtx('no result recorded yet', 'zatiaľ nie je zapísaný výsledok') }),
    G('release', 'DELIVERY', 'mandatory', 'MISSING', { weight: 2, reason: 'no-release-approval', text: TXT.noRel }),
    ...['sbom', 'licences', 'rollback', 'handover'].map((g) => G(g, 'DELIVERY', 'mandatory', 'BLOCKED', { reason: 'tool-not-yet-available', text: TXT.tool }))];
  const pBlock = pGates.filter((g) => g.state === 'mandatory' && g.status !== 'PASS').map((g) => ({ gate: g.gate, status: g.status, reason: g.reason, text: g.text }));
  const pending = [{ id: 'A-demo-0004', kind: 'plan', title: dtx('Plan for Customer portal (demo)', 'Plán pre Zákaznícky portál (ukážka)'), created: ago(3) }, { id: 'A-demo-0005', kind: 'design', title: dtx('Preview p-002: Sign-in screen', 'Náhľad p-002: Prihlasovacia obrazovka'), created: ago(5) }];
  const portal = { id: DEMO_PRODUCTS[0].id, name: DEMO_PRODUCTS[0].name, targets: ['web'], version: '0.8.2-rc1', phase: 'verification', status: 'active', level: 'L3', ui: true, state: 'none', codeVerified: false, deliveryReady: false, score: 31, blockers: pBlock.filter((b) => ['FAIL', 'BLOCKED'].includes(b.status)).concat(pBlock.filter((b) => !['FAIL', 'BLOCKED'].includes(b.status))).slice(0, 3), blockerCount: pBlock.length, notes: [{ id: 'plan-not-locked', text: dtx('The plan is not locked yet: the level and the commands are not approved.', 'Plán ešte nie je uzamknutý - úroveň a príkazy nie sú schválené.') }], integrity: { status: 'ok' },
    gates: [{ gate: 'build', status: 'FAIL' }, { gate: 'unit-tests', status: 'STALE' }, { gate: 'security', status: 'UNVERIFIED' }, { gate: 'design-review', status: 'MISSING' }], pending, previewCount: 3, tokens: { quality: 'MEASURED', basis: 'repository-folder', days: 90, shared: 1, value: 212000 }, checkedAt: ago(1), planLocked: false, updatedAt: ago(1) };
  const portalDetail = { allBlockers: pBlock, gates: pGates, team: ['backend-developer', 'ui-designer', 'qa-tester', 'security-reviewer'].map((a) => ({ agent: a, planned: true, attestedOn: [] })),
    approvals: pending.map((a) => ({ ...a, status: 'PENDING', decidedAt: null, decidedVia: null })),
    artifacts: [{ gate: 'build', kind: 'artifact', path: 'dist/portal-0.8.2-rc1.zip', bytes: 3942010, sha256: '9c1e5f7a3b2d4c6e8f0a1b3d5e7f9a2c4e6b8d0f1a3c5e7b9d2f4a6c8e0b07a1', status: 'FAIL' }],
    history: [rec('build', ago(1.2), { verdict: 'FAIL', exitCode: 1, reason: 'exit-code', durationMs: 18000, argv: ['npm', 'run', 'build'], logTail: 'error TS2322: Type string is not assignable to type number.\nsrc/orders/list.ts(42,7)\nnpm ERR! code 1' }), rec('unit-tests', ago(6), { durationMs: 33000, testCount: 87, argv: ['npm', 'test'], logTail: '# tests 87\n# pass 87\n# fail 0' })],
    env: { host: 'darwin', ok: true, results: [{ id: 'node', found: true, version: '22.14.0', required: true }, { id: 'npm', found: true, version: '10.9.2', required: true }], missing: [] }, hasRev: true };
  return { products: [{ card: portal, detail: portalDetail }, { card: notesApp, detail: notesDetail }] };
}

// ---- demo Design Studio (Extension 5 / E3): two invented design projects in the shape of dashboard/design-api.mjs (the real tab derives it from the store + design.mjs).
// The Customer portal shows a product with a critical open finding (gate FAILED), measured vs AI-assessed parts and an unfinished Design DoD; the Notes app is just starting.
// Numbers of the portal DQS are the output of the real computeDqs() for these inputs (a11y 3/3 and consistency 1/2 measured, six AI ratings). Never written to a store.
export function demoDesign() {
  const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const W = { usability: 25, visual: 20, consistency: 15, a11y: 15, platform: 10, responsive: 10, interaction: 5 };
  const cat = (id, m, a, score, extra = {}) => ({ id, weight: W[id], measured: { value: m ? m[0] : null, passed: m ? m[1] : 0, failed: m ? m[2] : 0 }, assessed: { value: a ? a[0] : null, rating: a ? a[1] : null, reason: null }, score, ...extra });
  const dqsPortal = { profile: 'default', threshold: 75, measured: { value: 75, coverage: 30 }, assessed: { value: 68.1, coverage: 90 }, blended: { value: 70.1, rawValue: 70.1, coverage: 90, complete: true, minCoverage: 60 }, meetsThreshold: false,
    categories: [cat('usability', null, [75, 4], 75), cat('visual', null, [75, 4], 75), cat('consistency', [50, 1, 1], [75, 4], 62.5), cat('a11y', [100, 3, 0], [50, 3], 75), cat('platform', null, [50, 3], 50), cat('responsive', null, null, null), cat('interaction', null, [75, 4], 75)] };
  const dqsNotes = { profile: 'default', threshold: 75, measured: { value: 100, coverage: 15 }, assessed: { value: null, coverage: 0 }, blended: { value: null, rawValue: 100, coverage: 15, complete: false, minCoverage: 60 }, meetsThreshold: null,
    categories: [cat('usability', null, null, null), cat('visual', null, null, null), cat('consistency', [100, 2, 0], null, 100), cat('a11y', null, null, null), cat('platform', null, null, null), cat('responsive', null, null, null), cat('interaction', null, null, null)] };
  const T = {
    a11y: dtx('the browser accessibility checks (focus, keyboard, touch targets, motion) have not been run yet', 'kontroly prístupnosti v prehliadači (fokus, klávesnica, veľkosť tlačidiel, pohyb) sa ešte nespustili'),
    crit: dtx('an open critical design defect (F-0001) must be fixed first', 'najprv sa musí opraviť otvorená kritická chyba dizajnu (F-0001)'),
    noNote: dtx('no design direction has been recorded yet (a design director\'s note with the decision and its reason is needed)', 'zatiaľ nie je zapísaný smer dizajnu (treba poznámku riaditeľa dizajnu s rozhodnutím a dôvodom)'),
    v: dtx('Run: house.mjs design check a11y | responsive | interaction --url http://127.0.0.1:<port>', 'Spustite: house.mjs design check a11y | responsive | interaction --url http://127.0.0.1:<port>'),
  };
  const G = (gate, status, extra = {}) => ({ gate, state: 'mandatory', status, reason: null, text: null, hint: null, via: null, ...extra });
  const D = (id, n, status, reason = null, detail = null) => ({ id, n, status, reason, detail });
  const chk = (id, category, status, detail = null, hint = null) => ({ id, category, status, detail, hint });
  const notRunV = [chk('focus-visible', 'a11y', 'notrun', null, 'phase-v'), chk('keyboard-reach', 'a11y', 'notrun', null, 'phase-v'), chk('touch-targets', 'a11y', 'notrun', null, 'phase-v'), chk('reduced-motion', 'a11y', 'notrun', null, 'phase-v'),
    chk(null, 'responsive', 'notrun', null, 'phase-v'), chk(null, 'visual', 'notrun', null, 'phase-v'), chk(null, 'interaction', 'notrun', null, 'phase-v')];
  const portalDod = [D('direction', 1, 'PASS'), D('inventory', 2, 'PASS', null, '6 screens'), D('designs', 3, 'PASS'), D('system', 4, 'PASS'), D('assets', 5, 'N/A', 'no-brand-assets'), D('scenarios', 6, 'PASS'), D('implemented', 7, 'FAIL', 'states-missing', 'orders:error'),
    D('sizes', 8, 'BLOCKED', 'not-run', 'house.mjs design check responsive | design visual capture'), D('a11y', 9, 'BLOCKED', 'a11y-browser-checks-not-run'), D('screenshots', 10, 'BLOCKED', 'no-real-screenshots', 'house.mjs design check responsive | design visual capture'), D('review', 11, 'PASS', null, 'design-director'), D('critical', 12, 'FAIL', 'open-critical-findings', 'F-0001'),
    D('limits', 13, 'PASS'), D('handoff', 14, 'FAIL', 'screens-without-handoff', 'orders'), D('statement', 15, 'FAIL', 'no-director-statement')];
  const notesDod = [D('direction', 1, 'FAIL', 'no-direction-note'), D('inventory', 2, 'FAIL', 'no-screens-file'), D('designs', 3, 'FAIL', 'no-wireframes-or-mockups'), D('system', 4, 'PASS'), D('assets', 5, 'N/A', 'no-brand-assets'), D('scenarios', 6, 'FAIL', 'no-screens'), D('implemented', 7, 'FAIL', 'no-screens'),
    D('sizes', 8, 'BLOCKED', 'not-run', 'house.mjs design check responsive | design visual capture'), D('a11y', 9, 'BLOCKED', 'a11y-browser-checks-not-run'), D('screenshots', 10, 'BLOCKED', 'no-real-screenshots', 'house.mjs design check responsive | design visual capture'), D('review', 11, 'FAIL', 'no-attested-review'), D('critical', 12, 'PASS'),
    D('limits', 13, 'FAIL', 'no-design-md'), D('handoff', 14, 'FAIL', 'no-handoff'), D('statement', 15, 'FAIL', 'no-director-statement')];
  const sum = (dod) => ({ pass: dod.filter((x) => x.status === 'PASS').length, fail: dod.filter((x) => x.status === 'FAIL').length, blocked: dod.filter((x) => x.status === 'BLOCKED').length, na: dod.filter((x) => x.status === 'N/A').length });
  const lite = (gates) => gates.map((g) => ({ gate: g.gate, state: g.state, status: g.status }));
  const pq = DEMO_PRODUCTS[0], nq = DEMO_PRODUCTS[1];
  const portalGates = [G('design-direction', 'PASS', { via: 'owner' }), G('accessibility', 'BLOCKED', { reason: 'a11y-browser-checks-not-run', text: T.a11y, hint: T.v }), G('design-quality', 'FAIL', { reason: 'no-critical-finding', text: T.crit })];
  const notesGates = [G('design-direction', 'MISSING', { reason: 'no-direction-note', text: T.noNote }), G('accessibility', 'BLOCKED', { reason: 'a11y-browser-checks-not-run', text: T.a11y, hint: T.v }), G('design-quality', 'BLOCKED', { reason: 'a11y-measured', text: T.a11y, hint: T.v })];
  const pend = [{ id: 'A-demo-0005', kind: 'design', stage: 'preview', previewId: 'p-002', title: dtx('Preview p-002: Sign-in screen', 'Náhľad p-002: Prihlasovacia obrazovka'), created: ago(5) }, { id: 'A-demo-0006', kind: 'design', stage: 'baseline', previewId: 'p-105', title: dtx('Baseline orders dark 1280px (p-105)', 'Základná snímka orders tmavý 1280px (p-105)'), created: ago(27) }];
  const team = (list) => list.map(([agent, planned, attested]) => ({ agent, planned, attested }));
  const portalFind = { open: 3, openCritical: 1, openMajor: 1, openMinor: 1, openUnverified: 1, resolved: 1, total: 4 };
  const F = (id, kind, severity, category, screen, text, evidence, status, by, h, rh = null) => ({ id, kind, severity, category, screen, text, evidence, status, by, at: ago(h), resolvedAt: rh == null ? null : ago(rh) });
  const portal = { id: pq.id, name: pq.name, targets: ['web'], version: '0.8.2-rc1', level: 'L3', designPhase: 'review', profile: 'default', threshold: 75,
    dqs: { measured: dqsPortal.measured, assessed: dqsPortal.assessed, blended: { value: 70.1, complete: true, coverage: 90 }, meetsThreshold: false }, gates: lite(portalGates), findings: portalFind, dodSummary: sum(portalDod), pending: pend, previewCount: 7,
    team: team([['ui-designer', true, false], ['design-director', true, true], ['pristupnost', true, true], ['qa-tester', true, false]]), updatedAt: ago(1) };
  const portalDetail = { platforms: ['web'], gates: portalGates, dqsFull: dqsPortal, dod: portalDod, notes: ['finding-not-attested'], integrity: { status: 'OK' }, facts: { designMd: true, knownLimits: true, screens: 6 },
    checks: [chk('inventory-complete', 'usability', 'pass', '6 screens'), chk('contrast-pairs', 'a11y', 'pass'), chk('img-alt', 'a11y', 'pass'), chk('input-labels', 'a11y', 'pass'), ...notRunV.slice(0, 4),
      chk('hardcoded-literals', 'consistency', 'fail', '3 literals, first src/orders/list.css:42'), chk('unknown-tokens', 'consistency', 'pass'), ...notRunV.slice(4)],
    findingList: [
      F('F-0001', 'a11y', 'critical', 'a11y', dtx('Sign in', 'Prihlásenie'), dtx('The main button has a contrast of 2.4 : 1 (at least 4.5 : 1 is needed).', 'Hlavné tlačidlo má kontrast 2,4 : 1 (treba aspoň 4,5 : 1).'), { previewId: 'p-002' }, 'open', 'pristupnost', 4),
      F('F-0002', 'visual', 'major', 'visual', dtx('Orders', 'Objednávky'), dtx('Table rows are lower than in the design (32 px instead of 40 px).', 'Riadky tabuľky sú nižšie ako v návrhu (32 px namiesto 40 px).'), { file: 'src/orders/list.css:42' }, 'open', 'qa-tester', 3),
      F('F-0003', 'consistency', 'minor', 'consistency', dtx('Orders', 'Objednávky'), dtx('Two different icon styles are used on the same screen.', 'Na tej istej obrazovke sa používajú dva rôzne štýly ikon.'), { recId: 'R-demo-chk1' }, 'unverified', 'qa-tester', 2),
      F('F-0004', 'ux', 'major', 'usability', dtx('Sign in', 'Prihlásenie'), dtx('The "forgot password" line is missing.', 'Chýba riadok „zabudnuté heslo“.'), { previewId: 'p-002' }, 'resolved', 'design-director', 26, 5)],
    previews: { total: 7, kinds: { concept: 3, mockup: 3, tokens: 1 },
      concepts: [{ id: null, title: dtx('Sign-in: platform-native', 'Prihlásenie: natívny vzhľad'), screen: 'login', status: 'draft', direction: 'platform-native', ts: ago(60) }, { id: null, title: dtx('Sign-in: modern premium', 'Prihlásenie: moderný prémiový'), screen: 'login', status: 'approved', direction: 'modern-premium', ts: ago(60) }, { id: null, title: dtx('Sign-in: minimal professional', 'Prihlásenie: minimalistický profesionálny'), screen: 'login', status: 'draft', direction: 'minimal-professional', ts: ago(61) }],
      mockups: [{ id: 'p-003', title: dtx('Order list', 'Zoznam objednávok'), screen: 'orders', status: 'approved', direction: null, ts: ago(20) }, { id: 'p-002', title: dtx('Sign-in screen', 'Prihlasovacia obrazovka'), screen: 'login', status: 'in-review', direction: null, ts: ago(5) }, { id: 'p-001', title: dtx('Sign-in screen', 'Prihlasovacia obrazovka'), screen: 'login', status: 'changes-requested', direction: null, ts: ago(30) }] } };
  const notes = { id: nq.id, name: nq.name, targets: ['android'], version: '1.4.0', level: 'L2', designPhase: 'discovery', profile: 'mobile', threshold: 75,
    dqs: { measured: dqsNotes.measured, assessed: dqsNotes.assessed, blended: { value: null, complete: false, coverage: 15 }, meetsThreshold: null }, gates: lite(notesGates), findings: { open: 0, openCritical: 0, openMajor: 0, openMinor: 0, openUnverified: 0, resolved: 0, total: 0 }, dodSummary: sum(notesDod), pending: [], previewCount: 1,
    team: team([['ui-designer', true, false]]), updatedAt: ago(2) };
  const notesDetail = { platforms: ['android'], gates: notesGates, dqsFull: { ...dqsNotes, profile: 'mobile' }, dod: notesDod, notes: ['dqs-incomplete'], integrity: { status: 'OK' }, facts: { designMd: false, knownLimits: false, screens: null },
    checks: [chk('hardcoded-literals', 'consistency', 'pass'), chk('unknown-tokens', 'consistency', 'pass'), chk('contrast-pairs', 'a11y', 'notrun', null, null), chk('img-alt', 'a11y', 'notrun'), chk('input-labels', 'a11y', 'notrun'), ...notRunV.slice(0, 4), ...notRunV.slice(4)],
    findingList: [], previews: { total: 1, kinds: { mockup: 1 }, concepts: [], mockups: [{ id: 'p-001', title: dtx('Note list', 'Zoznam poznámok'), screen: 'list', status: 'draft', direction: null, ts: ago(2) }] } };
  return { products: [{ card: portal, detail: portalDetail }, { card: notes, detail: notesDetail }], compare: demoCompare() };
}

const AGENTS = [
  ['solution-architect', 'opus', 'Read, Grep, Glob, Bash, Write, Edit', 'Designs the solution and the plan before implementation.'],
  ['business-analyst', 'opus', 'Read, Grep, Glob, Write, Edit', 'Turns requests into requirements and acceptance criteria.'],
  ['m365-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'Implements SharePoint / SPFx features.'],
  ['power-automate-specialist', 'sonnet', 'Read, Grep, Glob, Write', 'Designs flows and approval processes.'],
  ['backend-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'API and database logic.'],
  ['git-manager', 'sonnet', 'Read, Grep, Glob, Bash', 'Commits, branches and pull requests; secret check before every commit.'],
  ['windows-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'Windows desktop apps.'],
  ['android-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'Android apps.'],
  ['ios-developer', 'sonnet', 'Read, Grep, Glob, Bash, Edit, Write', 'iOS and macOS apps.'],
  ['qa-tester', 'sonnet', 'Read, Grep, Glob, Bash', 'Runs tests and reports evidence.'],
  ['code-reviewer', 'opus', 'Read, Grep, Glob, Bash', 'Independent code review.'],
  ['security-reviewer', 'opus', 'Read, Grep, Glob, Bash', 'Security review.'],
  ['accessibility-checker', 'sonnet', 'Read, Grep, Glob', 'Checks screens against WCAG and reports accessibility problems. Custom agent, not listed in org.json - placed automatically.'],
  ['tech-writer', 'haiku', 'Read, Grep, Glob, Write, Edit', 'Documentation and handover.'],
  ['graphify-knowledge-manager', 'haiku', 'Read, Grep, Glob, Bash', 'Code graph and impact analysis.'],
  ['cto-advisor', 'opus', 'Read, Grep, Glob, Bash', 'Expert advisor for hard cases (approval needed).'],
];
const MODEL_ID = { opus: 'claude-opus-4-8', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// AIH_DEMO_SET=concept -> the dataset of Mission Control v2 concept C (see the WP-E block in buildDemo); anything else = the classic demo
const CONCEPT = () => process.env.AIH_DEMO_SET === 'concept';
export function buildDemo(dir) {
  const CONCEPT_ON = CONCEPT();
  const dayStart0 = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime(); // concept set: history is anchored to midnight, so none of it ever lands in "today"
  const rnd = rng(20261201); const ri = (a, b) => Math.floor(a + rnd() * (b - a + 1));
  const now = Date.now(); const min = 60e3;
  const iso = (ms) => new Date(ms).toISOString();
  const projects = ['demo/acme-portal', 'demo/demo-app', 'demo/mobile-notes'];
  const events = []; let seq = 0;
  const add = (e) => events.push({ v: 1, id: 'demo-' + (++seq), ...e });
  const baselines = {}; const ratings = {}; const outcomes = {};

  const usageOf = (model, scale) => { const input = ri(8, 60) * 1000 * scale; const output = ri(2, 14) * 1000 * scale; return { input, output, cache_read: ri(40, 400) * 1000 * scale, cache_creation: ri(5, 40) * 1000 * scale, thinking: 0, requests: ri(2, 9), total: 0 }; };
  const fin = (u) => ({ ...u, total: u.input + u.output + u.cache_read + u.cache_creation });
  const PLAN = [ // [agent, typical minutes]
    ['solution-architect', 6], ['business-analyst', 5], ['m365-developer', 9], ['backend-developer', 8], ['qa-tester', 5], ['code-reviewer', 4],
    ['security-reviewer', 5], ['tech-writer', 3], ['power-automate-specialist', 7], ['graphify-knowledge-manager', 2], ['git-manager', 2],
  ];
  let runN = 0;
  // history: 6 days back, 2-3 sessions per day
  for (let d = 6; d >= 1; d--) {
    for (let k = 0; k < ri(2, 3); k++) {
      const sid = `demo-sess-${d}-${k}`; const project = projects[ri(0, 2)]; let t = (CONCEPT_ON ? dayStart0 : now) - d * 24 * 60 * min + ri(CONCEPT_ON ? 6 : 8, CONCEPT_ON ? 12 : 15) * 60 * min + k * 3 * 60 * min;
      add({ type: 'session.started', ts: iso(t), session_id: sid, project, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
      for (let p = 0; p < ri(2, 3); p++) {
        t += ri(2, 6) * min; const pts = iso(t);
        add({ type: 'prompt.submitted', ts: pts, session_id: sid, project, meta: { chars: ri(60, 400) } });
        const nAg = ri(0, 3);
        for (let a = 0; a < nAg; a++) {
          const [ag, typ] = PLAN[ri(0, PLAN.length - 1)]; const dur = Math.round(typ * (0.6 + rnd() * 0.9) * min); const aid = 'demo-run-' + (++runN); const tid = 'demo-tool-' + runN;
          add({ type: 'task.assigned', ts: iso(t), session_id: sid, project, task_id: tid, tool_use_id: tid, agent_type: undefined, meta: { subagent: ag, description: 'Demo task for ' + ag } });
          add({ type: 'agent.started', ts: iso(t), session_id: sid, project, agent_id: aid, agent_type: ag, status: 'RUNNING' });
          t += dur;
          const model = MODEL_ID[AGENTS.find((x) => x[0] === ag)[1]];
          add({ type: 'agent.completed', ts: iso(t), session_id: sid, project, agent_id: aid, agent_type: ag, status: 'COMPLETED', duration_ms: dur, task_id: tid, tool_use_id: tid, model, meta: { description: 'Demo task for ' + ag, reads: ri(3, 40) } });
          add({ type: 'model.usage', ts: iso(t), session_id: sid, project, scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: fin(usageOf(model, 1)) });
          add({ type: 'task.completed', ts: iso(t), session_id: sid, project, task_id: tid, tool_use_id: tid, duration_ms: dur });
          if (rnd() < 0.5) ratings[aid] = { score: ri(3, 5), note: 'demo', at: iso(t), quality: 'MANUAL' };
        }
        add({ type: 'model.usage', ts: iso(t + 1000), session_id: sid, project, scope: 'main', model: MODEL_ID.opus, usage: fin(usageOf('opus', 1)) });
        if (rnd() < 0.5) add({ type: 'graph.query', ts: iso(t), session_id: sid, project, status: 'ok', duration_ms: ri(200, 900), meta: { command: 'query' } });
        if (rnd() < 0.4) add({ type: 'test.completed', ts: iso(t), session_id: sid, project, status: rnd() < 0.85 ? 'passed' : 'failed', meta: { runner: 'npm test' } });
        if (rnd() < 0.3) add({ type: 'skill.invoked', ts: iso(t), session_id: sid, project, meta: { skill: ['sh-fix', 'sh-review', 'sh-test', 'sh-report'][ri(0, 3)] } });
        t += 30e3; add({ type: 'turn.completed', ts: iso(t), session_id: sid, project });
        if (nAg >= 1 && rnd() < 0.7) baselines[`auto:${sid.slice(0, 8)}:${pts}`] = { minutes: ri(30, 240), reviewMin: ri(5, 25), source: 'MANUAL', note: 'demo', at: iso(t), quality: 'MANUAL' };
      }
      add({ type: 'session.completed', ts: iso(t + 2 * min), session_id: sid, project, status: 'COMPLETED', meta: { reason: 'other' } });
    }
  }
  // an advisor escalation (opus) with outcome
  const eSid = 'demo-sess-esc'; let et = now - 26 * 60 * min;
  add({ type: 'session.started', ts: iso(et), session_id: eSid, project: projects[0], model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'MAX' } });
  add({ type: 'prompt.submitted', ts: iso(et + min), session_id: eSid, project: projects[0], meta: { chars: 310 } });
  add({ type: 'task.assigned', ts: iso(et + 2 * min), session_id: eSid, project: projects[0], task_id: 'demo-tool-esc', tool_use_id: 'demo-tool-esc', meta: { subagent: 'cto-advisor', description: 'Review the permission model' } });
  add({ type: 'escalation.requested', ts: iso(et + 2 * min), session_id: eSid, project: projects[0], task_id: 'demo-tool-esc', tool_use_id: 'demo-tool-esc', model: 'opus', meta: { description: 'Review the permission model' } });
  add({ type: 'agent.started', ts: iso(et + 2 * min), session_id: eSid, project: projects[0], agent_id: 'demo-run-esc', agent_type: 'cto-advisor', status: 'RUNNING' });
  add({ type: 'agent.completed', ts: iso(et + 9 * min), session_id: eSid, project: projects[0], agent_id: 'demo-run-esc', agent_type: 'cto-advisor', status: 'COMPLETED', duration_ms: 7 * min, task_id: 'demo-tool-esc', tool_use_id: 'demo-tool-esc', model: MODEL_ID.opus, meta: {} });
  add({ type: 'model.usage', ts: iso(et + 9 * min), session_id: eSid, project: projects[0], scope: 'agent', agent_id: 'demo-run-esc', agent_type: 'cto-advisor', task_id: 'demo-tool-esc', model: MODEL_ID.opus, usage: fin(usageOf('opus', 2)) });
  add({ type: 'turn.completed', ts: iso(et + 10 * min), session_id: eSid, project: projects[0] });
  add({ type: 'session.completed', ts: iso(et + 11 * min), session_id: eSid, project: projects[0], status: 'COMPLETED', meta: { reason: 'other' } });
  outcomes['demo-tool-esc'] = { result: 'success', note: 'demo outcome', at: iso(et + 12 * min), quality: 'MANUAL' };

  const live = 'demo-sess-live'; const lp = projects[0]; let lt = now - 38 * min;
  if (!CONCEPT_ON) {
  // today: a live session with running agents (ETA needs >= 3 completed runs of the same agent type - history above provides them)
  add({ type: 'session.started', ts: iso(lt), session_id: live, project: lp, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
  add({ type: 'prompt.submitted', ts: iso(lt + 2 * min), session_id: live, project: lp, meta: { chars: 220 } });
  const finishedAgents = [['solution-architect', 6], ['business-analyst', 4]];
  let c = lt + 3 * min;
  for (const [ag, dm] of finishedAgents) {
    const aid = 'demo-live-' + ag; const tid = 't-' + aid; const model = MODEL_ID[AGENTS.find((x) => x[0] === ag)[1]];
    add({ type: 'task.assigned', ts: iso(c), session_id: live, project: lp, task_id: tid, tool_use_id: tid, meta: { subagent: ag, description: 'Plan the customer portal change' } });
    add({ type: 'agent.started', ts: iso(c), session_id: live, project: lp, agent_id: aid, agent_type: ag, status: 'RUNNING' }); c += dm * min;
    add({ type: 'agent.completed', ts: iso(c), session_id: live, project: lp, agent_id: aid, agent_type: ag, status: 'COMPLETED', duration_ms: dm * min, task_id: tid, tool_use_id: tid, model, meta: {} });
    add({ type: 'model.usage', ts: iso(c), session_id: live, project: lp, scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: fin(usageOf('opus', 1)) });
  }
  add({ type: 'prompt.submitted', ts: iso(now - 12 * min), session_id: live, project: lp, meta: { chars: 140 } });
  // each running agent has its own short task label (the delegation brief); the dashboard links it to the agent.started that follows (DERIVED)
  const LIVE_TASK = { 'm365-developer': 'Build the filter web part', 'qa-tester': 'Test the filter on 3 browsers', 'backend-developer': 'Add the filter API endpoint', 'git-manager': 'Commit and open the pull request', 'accessibility-checker': 'Check the filter for keyboard and screen reader use' };
  for (const [ag, ago] of [['m365-developer', 7], ['qa-tester', 2], ['backend-developer', 14], ['git-manager', 1], ['accessibility-checker', 3]]) {
    const tid = 't-live-' + ag;
    add({ type: 'task.assigned', ts: iso(now - ago * min), session_id: live, project: lp, task_id: tid, tool_use_id: tid, meta: { subagent: ag, description: LIVE_TASK[ag], background: true } });
    add({ type: 'agent.started', ts: iso(now - ago * min), session_id: live, project: lp, agent_id: 'demo-live-run-' + ag, agent_type: ag, status: 'RUNNING' });
    add({ type: 'model.usage', ts: iso(now - 1 * min), session_id: live, project: lp, scope: 'agent', agent_id: 'demo-live-run-' + ag, agent_type: ag, task_id: tid, model: MODEL_ID.sonnet, usage: fin(usageOf('sonnet', 1)) });
  }
  // internal Claude Code helper runs (not delegations): the overview feed hides them behind "+N internal sessions"
  for (const [i, ago] of [[1, 20], [2, 16], [3, 11]]) {
    const aid = 'demo-internal-' + i;
    add({ type: 'agent.started', ts: iso(now - ago * min), session_id: live, project: lp, agent_id: aid, agent_type: 'internal-compact', status: 'RUNNING' });
    add({ type: 'agent.completed', ts: iso(now - (ago - 1) * min), session_id: live, project: lp, agent_id: aid, agent_type: 'internal-compact', status: 'COMPLETED', duration_ms: 40e3, meta: {} });
  }
  // parallel instances: the same agent type works in two more chats / projects at the same time (3 concurrent runs of backend-developer)
  for (const [i, [pj, task, ago]] of [[projects[1], 'Add the offline sync endpoint', 9], [projects[2], 'Write the note-sharing migration', 4]].entries()) {
    const sid = 'demo-sess-par-' + (i + 1), tid = 't-par-' + (i + 1);
    add({ type: 'session.started', ts: iso(now - (ago + 5) * min), session_id: sid, project: pj, model: MODEL_ID.sonnet, status: 'RUNNING', meta: { mode: 'BALANCED' } });
    add({ type: 'prompt.submitted', ts: iso(now - (ago + 3) * min), session_id: sid, project: pj, meta: { chars: 180 } });
    add({ type: 'task.assigned', ts: iso(now - ago * min), session_id: sid, project: pj, task_id: tid, tool_use_id: tid, meta: { subagent: 'backend-developer', description: task, background: true } });
    add({ type: 'agent.started', ts: iso(now - ago * min), session_id: sid, project: pj, agent_id: 'demo-live-par-' + (i + 1), agent_type: 'backend-developer', status: 'RUNNING' });
    add({ type: 'model.usage', ts: iso(now - 1 * min), session_id: sid, project: pj, scope: 'agent', agent_id: 'demo-live-par-' + (i + 1), agent_type: 'backend-developer', task_id: tid, model: MODEL_ID.sonnet, usage: fin(usageOf('sonnet', 1)) });
    add({ type: 'agent.progress', ts: iso(now - 1.5 * min), session_id: sid, project: pj, agent_type: 'backend-developer', source: 'agent-report', quality: 'ESTIMATED', meta: { done: i + 1, total: 4, text: i ? 'migration drafted, adding the RLS policy' : 'endpoint stubbed, writing the conflict handling' } });
  }
  // self-reported progress of the running agents (house.mjs progress); git-manager has not reported yet
  const rp = (ag, ago, done, total, text) => add({ type: 'agent.progress', ts: iso(now - ago * min), session_id: live, project: lp, agent_type: ag, source: 'agent-report', quality: 'ESTIMATED', meta: { done, total, text } });
  rp('m365-developer', 6, 1, 5, 'plan agreed, reading the list web part'); rp('m365-developer', 4, 2, 5, 'filter component written'); rp('m365-developer', 1.5, 3, 5, 'wiring the filter to the list query');
  rp('qa-tester', 1, 1, 3, 'writing test cases for the filter');
  rp('backend-developer', 12, 1, 4, 'schema change drafted'); rp('backend-developer', 11, 2, 4, 'writing the migration and the index');
  add({ type: 'model.usage', ts: iso(now - 30e3), session_id: live, project: lp, scope: 'main', model: MODEL_ID.opus, usage: fin(usageOf('opus', 2)) });
  add({ type: 'approval.requested', ts: iso(now - 5 * min), session_id: live, project: lp, source: 'hook:guard', meta: { tool: 'Bash', reason: 'Deployment / publishing to production - requires owner approval.' } });
  // failed tasks: one still needs a look ("Waiting for you"); one was retried successfully with the same description (hidden there, still in Tasks)
  add({ type: 'task.assigned', ts: iso(now - 26 * min), session_id: live, project: lp, task_id: 't-fail-sec', tool_use_id: 't-fail-sec', meta: { subagent: 'security-reviewer', description: 'Review the upload endpoint for injection risks' } });
  add({ type: 'task.failed', ts: iso(now - 24 * min), session_id: live, project: lp, task_id: 't-fail-sec', tool_use_id: 't-fail-sec' });
  add({ type: 'task.assigned', ts: iso(now - 33 * min), session_id: live, project: lp, task_id: 't-fail-mig', tool_use_id: 't-fail-mig', meta: { subagent: 'backend-developer', description: 'Write the index migration' } });
  add({ type: 'task.failed', ts: iso(now - 31 * min), session_id: live, project: lp, task_id: 't-fail-mig', tool_use_id: 't-fail-mig' });
  add({ type: 'task.assigned', ts: iso(now - 29 * min), session_id: live, project: lp, task_id: 't-retry-mig', tool_use_id: 't-retry-mig', meta: { subagent: 'backend-developer', description: 'Write the index migration' } });
  add({ type: 'agent.started', ts: iso(now - 29 * min), session_id: live, project: lp, agent_id: 'demo-retry-mig', agent_type: 'backend-developer', status: 'RUNNING' });
  add({ type: 'agent.completed', ts: iso(now - 27 * min), session_id: live, project: lp, agent_id: 'demo-retry-mig', agent_type: 'backend-developer', status: 'COMPLETED', duration_ms: 2 * min, task_id: 't-retry-mig', tool_use_id: 't-retry-mig', model: MODEL_ID.sonnet, meta: {} });
  }
  add({ type: 'subscription.snapshot', ts: iso(now - 90e3), session_id: live, project: lp, source: 'statusline', quality: 'MEASURED', meta: { five_hour_pct: 37, five_hour_resets: Math.floor((now + 2 * 3600e3) / 1000), seven_day_pct: 18, seven_day_resets: Math.floor((now + 4 * 864e5) / 1000) } });

  // a second, idle session today
  const s2 = 'demo-sess-idle'; let t2 = now - 5 * 60 * min;
  add({ type: 'session.started', ts: iso(t2), session_id: s2, project: projects[1], model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'ECO' } });
  add({ type: 'prompt.submitted', ts: iso(t2 + min), session_id: s2, project: projects[1], meta: { chars: 90 } });
  add({ type: 'model.usage', ts: iso(t2 + 3 * min), session_id: s2, project: projects[1], scope: 'main', model: MODEL_ID.haiku, usage: fin(usageOf('haiku', 1)) });
  add({ type: 'turn.completed', ts: iso(t2 + 4 * min), session_id: s2, project: projects[1] });
  add({ type: 'session.completed', ts: iso(t2 + 6 * min), session_id: s2, project: projects[1], status: 'COMPLETED', meta: { reason: 'other' } });

  // design team activity (Extension 5 / E3): fixed numbers (no rng), so the rest of the demo stays as it was. Feeds "agent utilisation" and the design event counts of the Design Studio.
  const dsid = 'demo-sess-design'; const dsp = projects[0]; const dpid = DEMO_PRODUCTS[0].id; let dt = now - 3 * 60 * min;
  add({ type: 'session.started', ts: iso(dt), session_id: dsid, project: dsp, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
  add({ type: 'prompt.submitted', ts: iso(dt + min), session_id: dsid, project: dsp, meta: { chars: 180 } });
  for (const [ag, mins, tok] of CONCEPT_ON ? [] : [['ui-designer', 7, 52000], ['ui-designer', 9, 64000], ['ui-designer', 5, 38000], ['design-director', 6, 71000], ['design-director', 4, 45000], ['pristupnost', 3, 22000], ['pristupnost', 4, 27000]]) {
    const aid = 'demo-design-' + (++runN); const tid = 'demo-dtool-' + runN; const model = ag === 'design-director' ? MODEL_ID.opus : MODEL_ID.sonnet; const dur = mins * min;
    add({ type: 'task.assigned', ts: iso(dt), session_id: dsid, project: dsp, task_id: tid, tool_use_id: tid, meta: { subagent: ag, description: 'Demo design task for ' + ag } });
    add({ type: 'agent.started', ts: iso(dt), session_id: dsid, project: dsp, agent_id: aid, agent_type: ag, status: 'RUNNING' }); dt += dur;
    add({ type: 'agent.completed', ts: iso(dt), session_id: dsid, project: dsp, agent_id: aid, agent_type: ag, status: 'COMPLETED', duration_ms: dur, task_id: tid, tool_use_id: tid, model, meta: { description: 'Demo design task for ' + ag } });
    add({ type: 'model.usage', ts: iso(dt), session_id: dsid, project: dsp, scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: { input: Math.round(tok * 0.5), output: Math.round(tok * 0.1), cache_read: Math.round(tok * 0.35), cache_creation: Math.round(tok * 0.05), thinking: 0, requests: 4, total: tok } });
    add({ type: 'task.completed', ts: iso(dt), session_id: dsid, project: dsp, task_id: tid, tool_use_id: tid, duration_ms: dur });
    dt += 20e3;
  }
  const dEv = (type, ago, meta) => add({ type, ts: iso(now - ago * min), session_id: dsid, project: dsp, llm: false, meta: { product: dpid, ...meta } });
  dEv('design.started', 170, {}); for (const k of [0, 1, 2]) dEv('preview.added', 160 - k, { artifact: 'concept' }); dEv('preview.added', 120, { artifact: 'tokens' });
  dEv('design.review.completed', 90, {}); dEv('design.review.completed', 40, {}); dEv('accessibility.test.completed', 35, { passed: 3, failed: 0, notRun: 4 });
  for (const k of [0, 1, 2, 3]) dEv('visual.finding.created', 60 - k * 5, { severity: 'major' }); dEv('visual.finding.resolved', 20, {});
  add({ type: 'turn.completed', ts: iso(dt), session_id: dsid, project: dsp }); add({ type: 'session.completed', ts: iso(dt + min), session_id: dsid, project: dsp, status: 'COMPLETED', meta: { reason: 'other' } });

  // telemetry corrections (Mission Control v2, WP-C): fixed numbers, no rng. (1) one agent stopped three times with growing cumulative snapshots (counted once by the reader),
  // (2) an old session that ended today and flushed its whole history in one event (BACKFILL: not in "today"), (3) an agent whose recorded model is the parent's pick.
  const csid = 'demo-sess-corr'; const cp = projects[1]; const ct = now - 100 * min;
  add({ type: 'session.started', ts: iso(ct), session_id: csid, project: cp, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
  add({ type: 'prompt.submitted', ts: iso(ct + min), session_id: csid, project: cp, meta: { chars: 120 } });
  add({ type: 'task.assigned', ts: iso(ct + 2 * min), session_id: csid, project: cp, task_id: 'demo-tool-corr', tool_use_id: 'demo-tool-corr', meta: { subagent: 'code-reviewer', description: 'Demo review with repeated stops' } });
  add({ type: 'agent.started', ts: iso(ct + 2 * min), session_id: csid, project: cp, agent_id: 'demo-run-corr', agent_type: 'code-reviewer', status: 'RUNNING' });
  [[1400000, 26], [2600000, 41], [4100000, 58]].forEach(([tot, rq], i) => add({ type: 'model.usage', ts: iso(ct + (4 + 3 * i) * min), session_id: csid, project: cp, scope: 'agent', agent_id: 'demo-run-corr', agent_type: 'code-reviewer', task_id: 'demo-tool-corr', model: MODEL_ID.sonnet,
    usage: { input: Math.round(tot * 0.00005), output: Math.round(tot * 0.005), cache_creation: Math.round(tot * 0.02), cache_read: tot - Math.round(tot * 0.00005) - Math.round(tot * 0.005) - Math.round(tot * 0.02), thinking: 0, requests: rq, total: tot }, offset_from: 0, offset_to: 100000 * (i + 1) }));
  add({ type: 'agent.completed', ts: iso(ct + 13 * min), session_id: csid, project: cp, agent_id: 'demo-run-corr', agent_type: 'code-reviewer', status: 'COMPLETED', duration_ms: 11 * min, task_id: 'demo-tool-corr', tool_use_id: 'demo-tool-corr', model: MODEL_ID.opus, model_picked: MODEL_ID.opus, meta: { description: 'Demo review with repeated stops', reads: 12 } });
  add({ type: 'model.usage', ts: iso(now - 45 * min), session_id: 'demo-sess-old', project: cp, scope: 'main', model: MODEL_ID.opus, usage: { input: 30000, output: 2800000, cache_creation: 11000000, cache_read: 330000000, thinking: 0, requests: 2100, total: 343830000 }, offset_from: 0, offset_to: 9000000 });
  add({ type: 'session.completed', ts: iso(now - 45 * min), session_id: 'demo-sess-old', project: cp, status: 'COMPLETED', meta: { reason: 'other' } });

  // ---- Mission Control v2 / WP-E: the dataset of concept C (prototypes/README.md "Jedna sada demo dat"). Only with AIH_DEMO_SET=concept (the default demo and tests/demo.test.mjs stay as they were).
  // Deterministic (no rng, fixed offsets). Uses the live event contract: model.usage with patch-006 fields (usage_mode / offset_* / usage_day / first_ts / last_ts), a STALE run (patch-007: session idle > 60 min).
  // Real model limits (documented in the QA report): there is no BLOCKED run status (the blocked reviewer is a RUNNING run with a pending guard approval) and no FAILED run status (a failed agent = task.failed).
  if (CONCEPT_ON) {
    const dayStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime();
    // every event lies in "today" and never in the future, at ANY time of day: the 'ago' offsets (max 300 min) are scaled down proportionally when less of the day has passed
    // (so the order and the spacing survive at 00:30 or 02:00 instead of collapsing onto one minute); the tick keeps the call order. Deterministic: depends only on `now`.
    const room = Math.max(now - 1000 - (dayStart + 1000), 0); const scale = Math.min(1, room / (300 * min));
    let tick = 0; const tc = (ago) => iso(Math.min(Math.max(now - 1000 - ago * min * scale, dayStart + 1000) + (tick++), now - 1));
    const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const PJ = { sp: 'demo/acme-portal', ex: 'demo/northwind-shop', rb: 'demo/contoso-booking', sc: 'demo/fabrikam-approvals', pr: 'demo/demo-app' };
    const mkU = (fresh, reqs) => { const input = Math.round(fresh * 0.1), output = Math.round(fresh * 0.2), cache_creation = fresh - input - output, cache_read = fresh * 8; return { input, output, cache_creation, cache_read, thinking: 0, requests: reqs, total: input + output + cache_creation + cache_read }; };
    const sess = {}; const openSession = (k, ago, mode = 'BALANCED') => { const sid = 'demo-c-' + k; sess[k] = sid; add({ type: 'session.started', ts: tc(ago), session_id: sid, project: PJ[k], model: MODEL_ID.opus, status: 'RUNNING', meta: { mode } }); add({ type: 'prompt.submitted', ts: tc(ago - 1), session_id: sid, project: PJ[k], meta: { chars: 200 } }); return sid; };
    for (const [k, ago] of [['sp', 150], ['ex', 140], ['rb', 130], ['sc', 120]]) openSession(k, ago);
    // one CEO delegation (task.assigned without agent_type = parent CEO) + optional run
    let n = 0;
    const task = (k, ag, ago, desc, o = {}) => { const tid = 't-c-' + (++n); const parent = o.parent ? { agent_type: o.parent } : {}; add({ type: 'task.assigned', ts: tc(ago), session_id: sess[k], project: PJ[k], task_id: tid, tool_use_id: tid, ...parent, meta: { subagent: ag, description: desc, background: !!o.bg } }); return tid; };
    const modelOf = (ag) => MODEL_ID[AGENTS.find((x) => x[0] === ag)?.[1] || 'sonnet'];
    const runDone = (k, ag, ago, dur, desc, fresh) => { const tid = task(k, ag, ago, desc); const aid = 'demo-c-run-' + tid; const model = modelOf(ag);
      add({ type: 'agent.started', ts: tc(ago), session_id: sess[k], project: PJ[k], agent_id: aid, agent_type: ag, status: 'RUNNING' });
      add({ type: 'agent.completed', ts: tc(ago - dur), session_id: sess[k], project: PJ[k], agent_id: aid, agent_type: ag, status: 'COMPLETED', duration_ms: dur * min, task_id: tid, tool_use_id: tid, model, meta: { description: desc } });
      add({ type: 'model.usage', ts: tc(ago - dur), session_id: sess[k], project: PJ[k], scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: mkU(fresh, 24), usage_mode: 'cumulative', offset_from: 0, offset_to: 6000, usage_day: dayOf(now), first_ts: tc(ago), last_ts: tc(ago - dur) });
      add({ type: 'task.completed', ts: tc(ago - dur), session_id: sess[k], project: PJ[k], task_id: tid, tool_use_id: tid, duration_ms: dur * min }); return aid; };
    // running run: cumulative snapshot + a later delta (patch-006), optional second model (the mismatch)
    const runLive = (k, ag, ago, desc, fresh, extra = {}) => { const tid = task(k, ag, ago, desc, { bg: true }); const aid = 'demo-c-live-' + (extra.id || ag);
      add({ type: 'agent.started', ts: tc(ago), session_id: sess[k], project: PJ[k], agent_id: aid, agent_type: ag, status: 'RUNNING' });
      const model = extra.model || modelOf(ag);
      if (extra.model2) add({ type: 'model.usage', ts: tc(1), session_id: sess[k], project: PJ[k], scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: mkU(fresh, 30), usage_mode: 'cumulative', offset_from: 0, offset_to: 9000, usage_day: dayOf(now), first_ts: tc(ago), last_ts: tc(1) });
      else {
      add({ type: 'model.usage', ts: tc(ago / 2), session_id: sess[k], project: PJ[k], scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: mkU(Math.round(fresh * 0.6), 18), usage_mode: 'cumulative', offset_from: 0, offset_to: 5000, usage_day: dayOf(now), first_ts: tc(ago), last_ts: tc(ago / 2) });
      add({ type: 'model.usage', ts: tc(1), session_id: sess[k], project: PJ[k], scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model, usage: mkU(Math.round(fresh * 0.4), 12), usage_mode: 'delta', offset_from: 5000, offset_to: 9000, usage_day: dayOf(now), first_ts: tc(ago / 2), last_ts: tc(1) });
      }
      if (extra.model2) add({ type: 'model.usage', ts: tc(1), session_id: sess[k], project: PJ[k], scope: 'agent', agent_id: aid, agent_type: ag, task_id: tid, model: extra.model2, usage: mkU(4000, 2), usage_mode: 'cumulative', offset_from: 0, offset_to: 9000, usage_day: dayOf(now), first_ts: tc(ago / 2), last_ts: tc(1) });
      if (extra.progress) add({ type: 'agent.progress', ts: tc(1.5), session_id: sess[k], project: PJ[k], agent_type: ag, source: 'agent-report', quality: 'ESTIMATED', meta: extra.progress });
      return aid; };
    // --- completed CEO delegations today (13 + the corrected demo run from WP-C = 14) ---
    [['solution-architect', 'sp', 118, 6], ['solution-architect', 'ex', 104, 5], ['solution-architect', 'rb', 96, 6]].forEach(([ag, k, a, d], i) => runDone(k, ag, a, d, dtx('Plan the next change #' + (i + 1), 'Plán ďalšej zmeny #' + (i + 1)), 90000 + i * 7000));
    [['sp', 112], ['sp', 90], ['ex', 84], ['sc', 70]].forEach(([k, a], i) => runDone(k, 'backend-developer', a, 9, dtx('Backend step #' + (i + 1), 'Backend krok #' + (i + 1)), 150000 + i * 11000));
    [['rb', 100], ['sc', 88]].forEach(([k, a], i) => runDone(k, 'm365-developer', a, 8, dtx('SPFx step #' + (i + 1), 'SPFx krok #' + (i + 1)), 120000 + i * 9000));
    [['sc', 80], ['sp', 60]].forEach(([k, a], i) => runDone(k, 'qa-tester', a, 5, dtx('Test run #' + (i + 1), 'Testovací beh #' + (i + 1)), 60000 + i * 5000));
    [['ex', 74], ['rb', 66]].forEach(([k, a], i) => runDone(k, 'tech-writer', a, 3, dtx('Handover note #' + (i + 1), 'Odovzdávacia správa #' + (i + 1)), 30000 + i * 3000));
    // --- running now (6) ---
    runLive('sp', 'solution-architect', 19, dtx('Plan the invitation filter', 'Plán filtra pozvánok'), 210000, { id: 'sa', progress: { done: 2, total: 4, text: dtx('options compared, drafting the plan', 'možnosti porovnané, píšem plán') } });
    runLive('sp', 'backend-developer', 12, dtx('Invitation filter API + migration 0042', 'API filtra pozvánok + migrácia 0042'), 420000, { id: 'be1', model2: MODEL_ID.opus, progress: { done: 2, total: 4, text: dtx('migration drafted, writing the endpoint', 'migrácia hotová, píšem endpoint') } });
    runLive('ex', 'backend-developer', 8, dtx('Attachment check endpoint', 'Endpoint kontroly príloh'), 260000, { id: 'be2', progress: { done: 1, total: 4, text: dtx('reading the attachment model', 'čítam model príloh') } });
    runLive('rb', 'm365-developer', 7, dtx('Booking calendar web part', 'Web part kalendára rezervácií'), 180000, { id: 'm365', progress: { done: 3, total: 5, text: dtx('wiring the calendar to the list', 'napájam kalendár na zoznam') } });
    runLive('sc', 'qa-tester', 3, dtx('Test the approval flow (3 of 9 tests)', 'Test schvaľovacieho flowu (3 z 9 testov)'), 70000, { id: 'qa', progress: { done: 3, total: 9, text: dtx('3 of 9 tests done', '3 z 9 testov hotové') } });
    runLive('sp', 'git-manager', 1, dtx('Commit and open the pull request', 'Commit a pull request'), 20000, { id: 'git' });
    // blocked reviewer: a RUNNING run with a pending guard approval (the real model has no BLOCKED run status)
    runLive('rb', 'code-reviewer', 4, dtx('Review the holiday rules', 'Revízia pravidiel sviatkov'), 90000, { id: 'cr' });
    add({ type: 'approval.requested', ts: tc(4), session_id: sess.rb, project: PJ.rb, agent_type: 'code-reviewer', source: 'hook:guard', meta: { tool: 'Bash', reason: dtx('Waiting for the owner to approve the SK/CZ holiday plan.', 'Čaká na schválenie plánu sviatkov SK/CZ.') } });
    // failed reviewer: two attempts of the same brief, both failed (the UI shows one failure for one brief)
    const f1 = task('ex', 'security-reviewer', 46, dtx('Attachment check', 'Kontrola príloh')); add({ type: 'task.failed', ts: tc(44), session_id: sess.ex, project: PJ.ex, task_id: f1, tool_use_id: f1 });
    const f2 = task('ex', 'security-reviewer', 28, dtx('Attachment check (attempt 2)', 'Kontrola príloh · 2. pokus')); add({ type: 'task.failed', ts: tc(26), session_id: sess.ex, project: PJ.ex, task_id: f2, tool_use_id: f2 });
    // second CEO delegation to a reviewer today is the WP-C corrected run (demo-sess-corr); one more brief (git-manager earlier) stays completed
    // --- 8 delegations between agents (parent = agent_type of the task.assigned): 1 + 3 + 2 + 2 ---
    const between = (parent, ag, k, ago, desc) => { const tid = task(k, ag, ago, desc, { parent }); add({ type: 'task.completed', ts: tc(ago - 1), session_id: sess[k], project: PJ[k], task_id: tid, tool_use_id: tid, duration_ms: 40e3 }); };
    between('solution-architect', 'backend-developer', 'sp', 55, dtx('Spec of the filter endpoint', 'Špecifikácia endpointu filtra'));
    [['sp', 52], ['ex', 50], ['sc', 47]].forEach(([k, a], i) => between('backend-developer', 'qa-tester', k, a, dtx('Test the endpoint #' + (i + 1), 'Test endpointu #' + (i + 1))));
    [['rb', 42], ['sc', 38]].forEach(([k, a], i) => between('qa-tester', 'code-reviewer', k, a, dtx('Review the tests #' + (i + 1), 'Revízia testov #' + (i + 1))));
    [['rb', 34], ['ex', 31]].forEach(([k, a], i) => between('code-reviewer', 'security-reviewer', k, a, dtx('Security check #' + (i + 1), 'Bezpečnostná kontrola #' + (i + 1))));
    // --- project 5 (Demo App): no running agent; an old session with a STALE run (patch-007) and an unassigned brief ---
    const stale = 'demo-c-stale'; add({ type: 'session.started', ts: tc(300), session_id: stale, project: PJ.pr, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } });
    add({ type: 'prompt.submitted', ts: tc(299), session_id: stale, project: PJ.pr, meta: { chars: 160 } });
    const st = 't-c-stale'; add({ type: 'task.assigned', ts: tc(298), session_id: stale, project: PJ.pr, task_id: st, tool_use_id: st, meta: { subagent: 'power-automate-specialist', description: dtx('Draft the overview flow', 'Návrh flowu prehľadu'), background: true } });
    add({ type: 'agent.started', ts: tc(298), session_id: stale, project: PJ.pr, agent_id: 'demo-c-live-stale', agent_type: 'power-automate-specialist', status: 'RUNNING' });
    const st2 = 't-c-stale-2'; add({ type: 'task.assigned', ts: tc(297), session_id: stale, project: PJ.pr, task_id: st2, tool_use_id: st2, meta: { subagent: 'business-analyst', description: dtx('Collect requirements for the overview', 'Požiadavky na prehľad') } });
    // --- token calibration so that today / the week match the concept (3.4 M / 23.9 M FRESH). Own sessions, patch-006 fields (usage_day) so they are never BACKFILL. ---
    const FRESH_TODAY = 3.4e6, FRESH_WEEK = 23.9e6; const fresh = (e) => (e.usage.input || 0) + (e.usage.output || 0) + (e.usage.cache_creation || 0);
    const countable = (e) => e.type === 'model.usage' && e.session_id !== 'demo-sess-old' && e.session_id !== 'demo-sess-corr' && e.session_id !== 'demo-sess-idle'; // the reader drops / re-classifies these (superseded snapshots, BACKFILL heuristic); their ~0.1 M is added below
    const dOf = (e) => (e.usage_day || dayOf(Date.parse(e.ts))); const today = dayOf(now);
    const sumFresh = (from) => events.filter(countable).filter((e) => dOf(e) >= from && dOf(e) <= today).reduce((a, e) => a + fresh(e), 0);
    const weekFrom = dayOf(now - 6 * 864e5);
    const needToday = Math.max(0, FRESH_TODAY - sumFresh(today) - 103320 - 34000);
    const calib = (key, ago, day, f) => { const at = (a) => (key === 'today' ? tc(a) : iso(now - a * min)); const sid = 'demo-c-calib-' + key; add({ type: 'session.started', ts: at(ago), session_id: sid, project: PJ.pr, model: MODEL_ID.opus, status: 'RUNNING', meta: { mode: 'BALANCED' } }); add({ type: 'prompt.submitted', ts: at((ago - 1)), session_id: sid, project: PJ.pr, meta: { chars: 90 } });
      add({ type: 'model.usage', ts: iso(now - (ago - 2) * min), session_id: sid, project: PJ.pr, scope: 'main', model: MODEL_ID.opus, usage: mkU(Math.round(f), 40), usage_mode: 'cumulative', offset_from: 0, offset_to: 12000, usage_day: day, first_ts: iso(now - ago * min), last_ts: iso(now - (ago - 2) * min) });
      add({ type: 'session.completed', ts: iso(now - (ago - 3) * min), session_id: sid, project: PJ.pr, status: 'COMPLETED', meta: { reason: 'other' } }); };
    calib('today', 11, today, needToday);
    const needWeek = Math.max(0, FRESH_WEEK - sumFresh(weekFrom) - 103320 - 34000); calib('week', 3 * 24 * 60, dayOf(now - 3 * 864e5), needWeek);
  }

  // ---- write the demo root ----
  mkdirSync(join(dir, 'events'), { recursive: true });
  const byMonth = {};
  for (const e of events.sort((a, b) => (a.ts < b.ts ? -1 : 1))) (byMonth[e.ts.slice(0, 7)] ||= []).push(JSON.stringify(e));
  for (const [mo, lines] of Object.entries(byMonth)) writeFileSync(join(dir, 'events', mo + '.jsonl'), lines.join('\n') + '\n');

  const orgCandidates = [join(here, '..', 'ai-house', 'defaults', 'org.json'), join(here, '..', 'org.json')];
  const pricingCandidates = [join(here, '..', 'ai-house', 'defaults', 'pricing.json'), join(here, '..', 'pricing.json')];
  const pick = (l) => l.find((p) => existsSync(p));
  writeFileSync(join(dir, 'org.json'), readFileSync(pick(orgCandidates), 'utf8'));
  writeFileSync(join(dir, 'pricing.json'), readFileSync(pick(pricingCandidates), 'utf8'));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ language: process.env.AIH_DEMO_LANG === 'sk' ? 'sk' : 'en', mode: 'BALANCED', orchestration: true, activityLog: true, graphify: true, advisorModel: 'opus', maxParallelAgents: 3, retentionDays: 90, disabledProjects: [], projectRoots: [{ path: join(dir, 'projects'), group: 'demo' }], dashboard: { port: 4520, openBrowser: true } }, null, 2));
  mkdirSync(join(dir, 'state'), { recursive: true }); writeFileSync(join(dir, 'state', 'telemetry.heartbeat'), iso(now));

  mkdirSync(join(dir, 'agents'), { recursive: true });
  // concept C counts 24 agents (the classic demo 17): seven more house specialists, files only (they are placed in the org automatically)
  const EXTRA = CONCEPT_ON ? ['design-director', 'ui-designer', 'pristupnost', 'minimalna-zmena', 'stavba-kodu', 'preklady', 'spfx-build', 'upratovac'].filter((x) => !AGENTS.some((a) => a[0] === x)).map((x) => [x, x === 'design-director' ? 'opus' : 'sonnet', 'Read, Grep, Glob, Bash', 'Synthetic demo specialist.']) : [];
  for (const [name, model, tools, desc] of [...AGENTS, ...EXTRA]) writeFileSync(join(dir, 'agents', name + '.md'), `---\nname: ${name}\ndescription: ${desc}\ntools: ${tools}\nmodel: ${model}\n---\nSynthetic demo agent. Graphify-first.\n<!-- ai-house:protocol v2 -->\n`);
  for (const [i, [name, nodes]] of [['acme-portal', 1840], ['demo-app', 920], ['mobile-notes', 410]].entries()) {
    const gd = join(dir, 'projects', name, 'graphify-out'); mkdirSync(gd, { recursive: true });
    const ns = Array.from({ length: nodes }, (_, k) => ({ id: 'n' + k, source_file: `src/file${k % (60 + i * 20)}.ts` }));
    writeFileSync(join(gd, 'graph.json'), JSON.stringify({ nodes: ns, links: Array.from({ length: Math.round(nodes * 1.6) }, (_, k) => ({ source: 'n' + (k % nodes), target: 'n' + ((k * 7) % nodes) })) }));
  }
  const stamp = (ms) => iso(now - ms);
  writeFileSync(join(dir, 'manual.json'), JSON.stringify({
    baselines, outcomes, ratings, benchmarks: [], tasks: [],
    items: [
      { id: 'W-demo-0001', title: 'Customer portal: add filter and export', level: 'L2', project: projects[0], started: stamp(5 * 3600e3), finished: stamp(4 * 3600e3), result: 'success', attempts: 1, escalation: null, baseline: { minutes: 240, source: 'ESTIMATED', note: 'AI estimate of the effort without AI' }, humanMin: { minutes: 35, source: 'MANUAL' }, quality: { score: 4, source: 'MANUAL' } },
      { id: 'W-demo-0002', title: 'Fix login redirect loop', level: 'L1', project: projects[1], started: stamp(30 * 3600e3), finished: stamp(29 * 3600e3), result: 'success', attempts: 2, escalation: null, baseline: { minutes: 90, source: 'MANUAL', note: 'owner estimate' } },
      { id: 'W-demo-0003', title: 'New approval flow (draft)', level: 'L3', project: projects[0], started: stamp(50 * 60e3), finished: null, result: null, attempts: 1, escalation: null, baseline: { minutes: 480, source: 'ESTIMATED', note: 'AI estimate of the effort without AI' } },
    ],
    approvals: [
      { id: 'A-demo-0001', kind: 'production', title: CONCEPT_ON ? dtx('Deploy Fabrikam Approvals 2.1', 'Nasadenie Fabrikam Approvals 2.1') : 'Deploy portal v1.4 to production', reason: 'Release candidate passed all tests', benefit: 'Customers get the new filter', risks: 'Brief downtime during the switch', scope: 'demo/acme-portal', alternatives: 'Deploy next week', requestedBy: 'ceo', project: projects[0], created: stamp(20 * 60e3), status: 'PENDING', decidedAt: null, decisionNote: null },
      { id: 'A-demo-0002', kind: 'migration', title: CONCEPT_ON ? dtx('Migration 0042: index for the invitation filter', 'Migrácia 0042: index pre filter pozvánok') : 'Run the database migration 0042', reason: 'Adds an index for the new filter', benefit: 'Faster queries', risks: 'Table lock for about 2 seconds', scope: 'demo/acme-portal', alternatives: 'Run it at night', requestedBy: 'ceo', project: projects[0], created: stamp(15 * 60e3), status: 'PENDING', decidedAt: null, decisionNote: null },
      { id: 'A-demo-0003', kind: 'fable', title: 'Ask the advisor about the permission model', reason: 'Two failed attempts with evidence', benefit: 'A tested design', risks: 'Higher token cost', scope: 'demo/acme-portal', alternatives: 'Continue alone', requestedBy: 'ceo', project: projects[0], created: stamp(27 * 3600e3), status: 'APPROVED', decidedAt: stamp(26.9 * 3600e3), decisionNote: 'ok, demo', decidedBy: 'owner' },
      { id: 'A-demo-0004', kind: 'plan', title: 'Plan for Customer portal (demo)', reason: 'Approve the plan and the test commands before the build starts', benefit: 'The team can start building', risks: 'The listed commands may run on your computer', scope: 'demo/acme-portal', alternatives: 'Change the plan first', requestedBy: 'ceo', project: projects[0], created: stamp(3 * 3600e3), status: 'PENDING', decidedAt: null, decisionNote: null, subject: { productId: 'prd-de000001' } },
      { id: 'A-demo-0006', kind: 'design', title: 'Baseline orders dark 1280px (p-105)', reason: 'The owner confirms that orders (dark, 1280 px) looks right; later captures are compared with it.', benefit: 'Later captures of this screen are compared pixel by pixel with this approved look.', risks: 'The approved picture becomes the reference: a wrong baseline hides real regressions.', scope: 'demo/acme-portal', alternatives: 'Capture again', requestedBy: 'visual-baseline', project: projects[0], created: stamp(27 * 3600e3), status: 'PENDING', decidedAt: null, decisionNote: null, subject: demoCompare().approvals[0].subject },
      { id: 'A-demo-0005', kind: 'design', title: 'Preview p-002: Sign-in screen', reason: 'Owner review of the app preview', benefit: 'The design is confirmed before coding', risks: 'It is a mockup, not the real app', scope: 'demo/acme-portal', alternatives: 'Ask for changes', requestedBy: 'ui-designer', project: projects[0], created: stamp(5 * 3600e3), status: 'PENDING', decidedAt: null, decisionNote: null, subject: { productId: 'prd-de000001', previewId: 'p-002' } },
    ],
  }, null, 2));
  mkdirSync(join(dir, 'backups'), { recursive: true });
  return { events: events.length };
}
