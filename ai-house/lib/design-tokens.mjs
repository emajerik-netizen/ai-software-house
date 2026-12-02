// AI Software House - design tokens (Extension 5, slice E1-1): deterministic, no model, no network.
//   parse a tokens file (CSS custom properties with light/dark blocks, or JSON) -> { base, light, dark }
//   WCAG 2.x contrast for DECLARED pairs (same formula and channel rounding as docs/internal/extension-5-6/prototypes/contrast.mjs)
//   scanner for hard-coded colour literals outside the token files (consistency) and for var(--x) names nobody defines
// Everything except walkSources() is pure (text in, data out).
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, extname } from 'node:path';

export const TEXT_MIN = 4.5; // WCAG 1.4.3
export const LARGE_MIN = 3; // WCAG 1.4.3 large text, 1.4.11 UI boundaries
export const KIND_MIN = { text: TEXT_MIN, large: LARGE_MIN, ui: LARGE_MIN };

// ---------------------------------------------------------------- colour maths
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
// CSS named colours (CR-7); `transparent` is rgba(0,0,0,0)
const NAMED = Object.fromEntries('aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'.split(' ').map((x) => x.split(':')));
// -> { r, g, b, a } (0-255, alpha 0-1) or null. Supports #rgb #rgba #rrggbb #rrggbbaa, rgb()/rgba() (comma or space syntax), hsl()/hsla(), named colours.
export function parseColor(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (Object.hasOwn(NAMED, s)) return parseColor('#' + NAMED[s]);
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    let h = m[1]; if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1 };
  }
  m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(s);
  if (!m) return null;
  const parts = m[2].replace(/\s*\/\s*/g, ' / ').split(/[\s,]+/).filter((x) => x && x !== '/');
  if (parts.length < 3 || parts.length > 4) return null;
  const pct = (x) => (x.endsWith('%') ? parseFloat(x) / 100 : null);
  const num = (x) => { const f = Number(x.replace('%', '')); return Number.isFinite(f) ? f : NaN; };
  let a = 1;
  if (parts[3] !== undefined) { const p = pct(parts[3]); a = p !== null ? p : num(parts[3]); if (!Number.isFinite(a)) return null; }
  if (m[1].startsWith('rgb')) {
    const c = parts.slice(0, 3).map((x) => { const p = pct(x); return p !== null ? p * 255 : num(x); });
    if (c.some((x) => !Number.isFinite(x))) return null;
    return { r: clamp(Math.round(c[0]), 0, 255), g: clamp(Math.round(c[1]), 0, 255), b: clamp(Math.round(c[2]), 0, 255), a: clamp(a, 0, 1) };
  }
  const h = num(parts[0].replace('deg', '')); const sat = pct(parts[1]); const l = pct(parts[2]);
  if (!Number.isFinite(h) || sat === null || l === null) return null;
  const k = (n) => (n + h / 30) % 12; const aa = sat * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - aa * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return { r: f(0), g: f(8), b: f(4), a: clamp(a, 0, 1) };
}
export const toRgb = (c) => [c.r, c.g, c.b];
export const toHex = (c) => '#' + [c.r, c.g, c.b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
// alpha-blend a (possibly translucent) foreground over an opaque background; channels rounded exactly like the prototype report
export const blend = (fg, alpha, bg) => fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)));
export function luminance(rgb) {
  const [r, g, b] = rgb.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const l1 = luminance(a); const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------- CSS parsing (comments stripped, braces matched, @media kept as context)
const stripComments = (s) => String(s).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')); // keeps offsets and line numbers
function splitDecls(body) {
  const out = []; let depth = 0; let q = null; let cur = '';
  for (const ch of body) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ';' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
export function parseCss(text) {
  const s = stripComments(text); const rules = [];
  const walk = (start, end, media) => {
    let i = start;
    while (i < end) {
      const open = s.indexOf('{', i); if (open < 0 || open >= end) break;
      let depth = 1; let j = open + 1;
      while (j < end && depth) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++; }
      const raw = s.slice(i, open); const head = raw.slice(raw.lastIndexOf(';') + 1).trim();
      if (head.startsWith('@')) { if (/^@(media|supports|layer|container)\b/i.test(head)) walk(open + 1, j - 1, (media ? media + ' ' : '') + head); }
      else {
        const decls = {};
        for (const d of splitDecls(s.slice(open + 1, j - 1))) { const c = d.indexOf(':'); if (c > 0) decls[d.slice(0, c).trim()] = d.slice(c + 1).replace(/!important\s*$/i, '').trim(); }
        rules.push({ selectors: head.split(',').map((x) => x.trim()).filter(Boolean), media: media || '', decls });
      }
      i = j;
    }
  };
  walk(0, s.length, '');
  return rules;
}
const DARK_SEL = /\[data-(?:bs-)?theme\s*=\s*["']?dark["']?\]|\.dark(?![\w-])|\.theme-dark(?![\w-])/i;
const LIGHT_SEL = /\[data-(?:bs-)?theme\s*=\s*["']?light["']?\]|\.light(?![\w-])|\.theme-light(?![\w-])/i;
const ROOT_SEL = /(^|[\s>+~])(:root|html|body|\*)(?![\w-])/i;
// which theme scopes a rule feeds: 'base' (applies to every theme), 'light', 'dark'
// CR-7: an @media / @supports / @container that is NOT a colour-scheme query (a width breakpoint, print...) never feeds a theme; `:not([data-theme=dark])` is the LIGHT side, not the dark one
const NOT_RE = /:not\(([^()]*(?:\([^()]*\))?[^()]*)\)/gi;
function scopesOf(rule) {
  const out = new Set();
  const mDark = /prefers-color-scheme\s*:\s*dark/i.test(rule.media); const mLight = /prefers-color-scheme\s*:\s*light/i.test(rule.media);
  const conditional = /@(?:media|supports|container)\b/i.test(rule.media);
  if (conditional && !mDark && !mLight) return out;
  for (const sel0 of rule.selectors) {
    const nots = [...sel0.matchAll(NOT_RE)].map((m) => m[1]); const sel = sel0.replace(NOT_RE, '');
    if (DARK_SEL.test(sel) || mDark) out.add('dark');
    else if (LIGHT_SEL.test(sel) || mLight) out.add('light');
    else if (ROOT_SEL.test(sel)) out.add(nots.some((n) => DARK_SEL.test(n)) ? 'light' : nots.some((n) => LIGHT_SEL.test(n)) ? 'dark' : 'base');
  }
  return out;
}
// tokens CSS -> { base:{name:value}, light:{}, dark:{} } (names without the leading --)
export function extractCssTokens(text) {
  const t = { base: {}, light: {}, dark: {} };
  for (const rule of parseCss(text)) {
    const scopes = scopesOf(rule); if (!scopes.size) continue;
    for (const [k, v] of Object.entries(rule.decls)) { if (!k.startsWith('--')) continue; for (const sc of scopes) t[sc][k.slice(2)] = v; }
  }
  return t;
}
// every custom property name DECLARED anywhere in a CSS text (also component-local ones) and every var(--x) reference without a fallback
export const declaredNames = (text) => new Set([...stripComments(text).matchAll(/(?:^|[\s;{])--([A-Za-z0-9_-]+)\s*:/g)].map((m) => m[1]));
// opts.skip: a Set of known names – only references NOT in it are returned (the cap then counts unknown references only, so known
// references can never hide a later unknown one); opts.max: result cap (default 200 with skip, 5000 without)
export function varReferences(text, opts = {}) {
  const skip = opts.skip instanceof Set ? opts.skip : null; const max = opts.max || (skip ? 200 : 5000);
  const out = []; const s = stripComments(text); const starts = lineStarts(s);
  for (const m of s.matchAll(/var\(\s*--([A-Za-z0-9_-]+)\s*(,)?/g)) {
    if (m[2] || (skip && skip.has(m[1]))) continue;
    out.push({ name: m[1], line: lineAt(starts, m.index) }); if (out.length >= max) break; // incremental line numbers (no quadratic slicing)
  }
  return out;
}
// JSON tokens: { light:{..}, dark:{..}, ...flat } | { themes:{light,dark}, tokens:{..} } ; leaves may be strings, numbers or { $value | value }
export function extractJsonTokens(text) {
  let j; try { j = JSON.parse(text); } catch { return { base: {}, light: {}, dark: {}, error: 'invalid-json' }; }
  const t = { base: {}, light: {}, dark: {} };
  const flat = (o, prefix, into, depth = 0) => {
    if (!o || typeof o !== 'object' || Array.isArray(o) || depth > 6) return;
    for (const [k, v] of Object.entries(o)) {
      if (k.startsWith('$') && k !== '$value') continue;
      const name = prefix ? prefix + '-' + k : k;
      if (typeof v === 'string' || typeof v === 'number') { if (k !== '$value') into[name.replace(/^--/, '')] = String(v); }
      else if (v && typeof v === 'object') { const leaf = v.$value ?? v.value; if (typeof leaf === 'string' || typeof leaf === 'number') into[name.replace(/^--/, '')] = String(leaf); else flat(v, name, into, depth + 1); }
    }
  };
  const themes = j && typeof j.themes === 'object' ? j.themes : j;
  for (const th of ['light', 'dark']) if (themes && themes[th] && typeof themes[th] === 'object') flat(themes[th], '', t[th]);
  const rest = j && typeof j === 'object' && !Array.isArray(j) ? Object.fromEntries(Object.entries(j.tokens && typeof j.tokens === 'object' ? j.tokens : j).filter(([k]) => !['light', 'dark', 'themes', 'tokens'].includes(k))) : {};
  flat(rest, '', t.base);
  return t;
}
export const extractTokens = (text, file = '') => (/\.json$/i.test(file) ? extractJsonTokens(text) : extractCssTokens(text));
export const mergeTokens = (list) => { const o = { base: {}, light: {}, dark: {} }; for (const t of list) for (const sc of ['base', 'light', 'dark']) Object.assign(o[sc], t[sc]); return o; };
export const tokenNames = (t) => new Set([...Object.keys(t.base), ...Object.keys(t.light), ...Object.keys(t.dark)]);
export const hasThemes = (t) => Object.keys(t.light).length > 0 || Object.keys(t.dark).length > 0;
export const themeMap = (t, theme) => (theme === 'light' || theme === 'dark' ? { ...t.base, ...t[theme] } : { ...t.base });
// resolve var(--x[, fallback]) chains (max depth 8, cycles -> null). Fallbacks may nest: var(--a, var(--b, #fff)) (balanced parentheses, CR-7).
// SEC-L4: results are memoised per name and the whole expansion stops after MAX_EXPANSIONS (a "billion laughs" token file cannot stall the check).
export const MAX_EXPANSIONS = 10000;
function splitVar(str, from) { // str[from..] starts right after "var(" -> { inner, end } with the balanced closing paren
  let depth = 1; let i = from;
  for (; i < str.length && depth; i++) { if (str[i] === '(') depth++; else if (str[i] === ')') depth--; }
  return depth ? null : { inner: str.slice(from, i - 1), end: i };
}
export function resolveValue(value, map, depth = 0, ctx = { n: 0, memo: new Map() }) {
  if (depth > 8 || value == null) return null;
  const str = String(value); let out = ''; let i = 0;
  while (i < str.length) {
    const m = /var\(/ig; m.lastIndex = i; const hit = m.exec(str);
    if (!hit) { out += str.slice(i); break; }
    out += str.slice(i, hit.index);
    const sv = splitVar(str, hit.index + hit[0].length); if (!sv) return null;
    if (++ctx.n > MAX_EXPANSIONS) return null;
    const c = sv.inner.indexOf(','); const nameRaw = (c < 0 ? sv.inner : sv.inner.slice(0, c)).trim(); const fb = c < 0 ? undefined : sv.inner.slice(c + 1);
    const nm = /^--([A-Za-z0-9_-]+)$/.exec(nameRaw); if (!nm) return null;
    const name = nm[1]; let v = null;
    if (Object.hasOwn(map, name)) { if (ctx.memo.has(name)) v = ctx.memo.get(name); else { v = resolveValue(map[name], map, depth + 1, ctx); if (v != null) ctx.memo.set(name, v); } }
    if (v == null && fb !== undefined) v = resolveValue(fb, map, depth + 1, ctx);
    if (v == null) return null;
    out += v; i = sv.end;
  }
  return out.trim();
}

// ---------------------------------------------------------------- declared contrast pairs
// pair = { fg: 'text', bg: 'surface', kind?: 'text'|'large'|'ui', over?: 'bg' (opaque base for a translucent bg or fg), themes?: ['light','dark'], note? }
const stripName = (n) => String(n).replace(/^--/, '');
export function validatePairs(list) {
  if (!Array.isArray(list)) return { ok: false, error: 'pairs must be an array' };
  const pairs = [];
  for (const p of list.slice(0, 500)) {
    if (!p || typeof p.fg !== 'string' || typeof p.bg !== 'string') return { ok: false, error: 'every pair needs fg and bg token names' };
    const kind = p.kind || 'text'; if (!KIND_MIN[kind]) return { ok: false, error: 'pair kind must be text, large or ui' };
    pairs.push({ fg: stripName(p.fg), bg: stripName(p.bg), kind, ...(p.over ? { over: stripName(p.over) } : {}), ...(Array.isArray(p.themes) ? { themes: p.themes.filter((x) => ['light', 'dark', 'base'].includes(x)) } : {}), ...(p.note ? { note: String(p.note).slice(0, 80) } : {}) });
  }
  return { ok: true, pairs };
}
export function availableThemes(t) { return hasThemes(t) ? ['light', 'dark'].filter((th) => Object.keys(t[th]).length || Object.keys(t.base).length) : ['base']; }
// -> rows [{ theme, fg, bg, kind, min, ratio (2 decimals, number), ok, fgHex, bgHex, reason? }]  - an unresolvable token is a FAIL (reason 'unresolved-token'), never a silent skip
// the opaque page background of a theme: a token named bg / background (CR-7: a translucent bg is blended over THIS by default, not over white)
const PAGE_BG = ['bg', 'background', 'color-bg', 'color-background', 'page-bg', 'body-bg', 'canvas'];
function themeBase(map, col, exclude) {
  const names = [...PAGE_BG, ...Object.keys(map).filter((k) => /(^|-)(bg|background)$/.test(k)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1))];
  for (const n of names) { if (n === exclude || !Object.hasOwn(map, n)) continue; const c = col(n); if (c && c.a === 1) return { rgb: toRgb(c), name: n }; }
  return null;
}
export function checkPairs(tokens, pairs) {
  const rows = []; const ctxs = new Map();
  for (const p of pairs) {
    for (const th of p.themes && p.themes.length ? p.themes : availableThemes(tokens)) {
      const map = themeMap(tokens, th); const min = KIND_MIN[p.kind];
      if (!ctxs.has(th)) ctxs.set(th, { n: 0, memo: new Map() }); const rctx = ctxs.get(th);
      const col = (name) => { const v = Object.hasOwn(map, name) ? resolveValue(map[name], map, 0, rctx) : null; return v ? parseColor(v) : null; };
      const fg = col(p.fg); const bg = col(p.bg); const over = p.over ? col(p.over) : null;
      const row = { theme: th, fg: p.fg, bg: p.bg, kind: p.kind, min };
      if (!fg || !bg || (p.over && !over)) { rows.push({ ...row, ratio: null, ok: false, reason: 'unresolved-token', ...(p.note ? { note: p.note } : {}) }); continue; }
      let base = over ? toRgb(over) : null; let assumed = null; // `over` is the opaque base under a translucent colour; its own alpha is ignored
      if (!base && bg.a < 1) { const tb = themeBase(map, col, p.bg); base = tb ? tb.rgb : [255, 255, 255]; assumed = tb ? tb.name : 'white'; }
      const bgRgb = bg.a < 1 ? blend(toRgb(bg), bg.a, base) : toRgb(bg);
      const fgRgb = fg.a < 1 ? blend(toRgb(fg), fg.a, bgRgb) : toRgb(fg);
      const ratio = Math.round(contrastRatio(fgRgb, bgRgb) * 100) / 100;
      rows.push({ ...row, ratio, ok: contrastRatio(fgRgb, bgRgb) >= min, fgHex: toHex({ r: fgRgb[0], g: fgRgb[1], b: fgRgb[2] }), bgHex: toHex({ r: bgRgb[0], g: bgRgb[1], b: bgRgb[2] }), ...(assumed ? { baseToken: assumed } : {}), ...(p.note ? { note: p.note } : {}) });
    }
  }
  return rows;
}

// ---------------------------------------------------------------- hard-coded colour literals (consistency check)
export const CSS_EXT = new Set(['.css', '.scss', '.sass', '.less']);
export const CODE_EXT = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.vue', '.svelte', '.html', '.htm', '.xaml', '.swift', '.kt', '.xml']);
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const FUNC = /\b(?:rgba?|hsla?)\(\s*[\d.]/gi;
export const MAX_LITERALS = 500;
// SEC-L3: the text is split ONCE; line numbers come from a precomputed table of line starts (binary search), not from a rescan per hit; the scan stops at MAX_LITERALS hits.
const lineStarts = (s) => { const a = [0]; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) a.push(i + 1); return a; };
const lineAt = (starts, idx) => { let lo = 0; let hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; } return lo + 1; };
// -> [{ line, literal }]. CSS: only inside declaration values (so id selectors like #bad are not colours). Code: quoted/inline hex, minus href/id/url fragments.
export function scanLiterals(text, file = '') {
  const ext = extname(String(file)).toLowerCase(); const s = stripComments(text); const out = [];
  const starts = lineStarts(s);
  const allowLine = new Set(); if (text.includes('aih-allow-literal')) text.split('\n').forEach((l, i) => { if (/aih-allow-literal/.test(l)) allowLine.add(i + 1); });
  const full = () => out.length >= MAX_LITERALS;
  const push = (index, literal) => { if (full()) return; const line = lineAt(starts, index); if (!allowLine.has(line)) out.push({ line, literal: literal.slice(0, 40) }); };
  if (CSS_EXT.has(ext) || /<style[\s>]/i.test(s) || /style\s*=/.test(s)) {
    let i = 0; const parts = s.split(/([;{}])/); // declaration segments
    for (const part of parts) {
      if (full()) break;
      const c = part.indexOf(':');
      if (c > 0 && !/^[;{}]$/.test(part) && (CSS_EXT.has(ext) || /[a-z-]+\s*:/i.test(part))) {
        const value = part.slice(c + 1); const base = i + c + 1;
        for (const m of value.matchAll(HEX)) push(base + m.index, m[0]);
        for (const m of value.matchAll(FUNC)) push(base + m.index, m[0].trim());
      }
      i += part.length;
    }
    if (CSS_EXT.has(ext)) return out;
  }
  if (!CSS_EXT.has(ext)) {
    const seen = new Set(out.map((o) => o.line + o.literal));
    for (const m of s.matchAll(HEX)) {
      if (full()) break;
      const before = s.slice(Math.max(0, m.index - 12), m.index);
      if (/(?:href|to|id|for|data-[\w-]+|xlink:href)\s*=\s*["']?$/i.test(before) || /url\(\s*["']?$/i.test(before)) continue;
      if (!/["'`:\s(,=]$/.test(before) && before.length) continue;
      const line = lineAt(starts, m.index); if (seen.has(line + m[0])) continue; seen.add(line + m[0]); push(m.index, m[0]);
    }
    const funcLines = new Set(out.map((o) => o.line + '|' + o.literal.slice(0, 3)));
    for (const m of s.matchAll(FUNC)) { if (full()) break; const line = lineAt(starts, m.index); const k = line + '|' + m[0].slice(0, 3); if (funcLines.has(k)) continue; funcLines.add(k); push(m.index, m[0].trim()); }
  }
  return out.sort((a, b) => a.line - b.line);
}

// ---------------------------------------------------------------- project walk (the only impure part): read-only, bounded, symlinks skipped
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.ai-house', 'vendor', 'graphify-out', '.venv', 'target', 'bin', 'obj', 'Pods', '.gradle', 'design']);
export const MAX_FILES = 3000; export const MAX_FILE_BYTES = 512 * 1024; const MAX_DEPTH = 10;
// -> { files: [{ rel, text }], truncated: bool }  (rel = forward slashes, relative to base)
export function walkSources(base, { exts = new Set([...CSS_EXT, ...CODE_EXT]), skip = new Set() } = {}) {
  const files = []; let truncated = false;
  const walk = (dir, rel, depth) => {
    if (depth > MAX_DEPTH || truncated) return;
    let names; try { names = readdirSync(dir).sort(); } catch { return; }
    for (const name of names) {
      const full = join(dir, name); const r = rel ? rel + '/' + name : name; let st; try { st = lstatSync(full); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { if (!SKIP_DIRS.has(name) && !name.startsWith('.')) walk(full, r, depth + 1); continue; }
      if (!st.isFile() || st.size > MAX_FILE_BYTES || !exts.has(extname(name).toLowerCase()) || /\.min\./i.test(name) || skip.has(r)) continue;
      if (files.length >= MAX_FILES) { truncated = true; return; }
      try { files.push({ rel: r, text: readFileSync(full, 'utf8') }); } catch { /* unreadable: skipped */ }
    }
  };
  walk(base, '', 0);
  return { files, truncated };
}

// Pure core of `design check tokens`: sources = [{ rel, text }] outside the token files; tokenFiles = [{ rel, text }].
// -> { tokens, names, literals:[{file,line,literal}], unknown:[{name,file,line}], files, tokenFiles }
export function analyseSources(tokenFiles, sources) {
  const tokens = mergeTokens(tokenFiles.map((f) => extractTokens(f.text, f.rel))); const names = tokenNames(tokens);
  const defined = new Set(names); for (const f of tokenFiles) for (const n of declaredNames(f.text)) defined.add(n);
  for (const f of sources) if (CSS_EXT.has(extname(f.rel).toLowerCase()) || /<style[\s>]|style\s*=/.test(f.text)) for (const n of declaredNames(f.text)) defined.add(n);
  const literals = []; const unknown = [];
  for (const f of sources) {
    for (const l of scanLiterals(f.text, f.rel)) if (literals.length < 500) literals.push({ file: f.rel, ...l });
    if (unknown.length < 200) for (const r of varReferences(f.text, { skip: defined, max: 200 - unknown.length })) unknown.push({ name: r.name, file: f.rel, line: r.line });
  }
  return { tokens, names: [...names].sort(), literals, unknown, files: sources.length, tokenFiles: tokenFiles.map((f) => f.rel) };
}
