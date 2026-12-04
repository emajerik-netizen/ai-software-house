// AI Software House - app previews (Extension 4, slice P1b). A designer delivers a preliminary look of the app as a self-contained
// HTML / SVG / PNG mockup; the owner sees it in the Control Center. No model, vision or image generation is needed: any text model can write HTML.
//
// Layout: <factory-state>/<productId>/previews/<nnn>-<slug>/{manifest.json, preview.html|preview.svg|preview.png}   (nnn = 3+ digits, id = p-<nnn>)
//
// Security model (plan 6, review S5/S6):
//   - The sanitiser is an ALLOW-LIST that only REJECTS (it never rewrites). A small tokenizer follows the HTML tokenization rules for tags,
//     attributes, quoting and comments; entities and CSS escapes are decoded/refused BEFORE any check. Anything unknown is refused.
//   - The file is stored once. The theme (light/dark) is applied SERVER-SIDE in renderPreview(), after the sha256 check - the dashboard asks
//     for a new one-time ticket per theme, so the frame never needs script, allow-same-origin or postMessage.
//   - Tickets live in the MEMORY of the process that issues them (the dashboard server). A CLI process cannot redeem a ticket of another
//     process, and a server restart invalidates all tickets (TTL is 60 s anyway).
//   - Store writes reuse factory-store's lock (withProductLock), atomic write and hash chain; this module never opens its own lock.
//
// Write order of previewAdd (documented crash window): under the product lock the preview folder, the file, the optional design approval and
// the manifest are written; AFTER the lock is released the chain record `preview.added` is appended (appendRecord takes the same lock and
// is not reentrant). A crash in between leaves a preview without a chain record: it stays usable, only its attestation is missing.
import { readFileSync, readdirSync, mkdirSync, writeFileSync, lstatSync, openSync, closeSync, fstatSync, readSync, realpathSync, rmSync, constants as FS } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import * as S from './factory-store.mjs';
import * as M from './manage.mjs';
import { pathApi, isInside } from './platform.mjs';

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;
export const MAX_PREVIEWS = 200;
export const TICKET_TTL_MS = 60000;
const MAX_TICKETS = 200;
const MAX_ERRORS = 50;
export const KINDS = ['mockup-html', 'mockup-image', 'screenshot'];
// Extension 5: what a preview IS (design artifact). `screenshot` and `diff` are written only by the visual capture / diff of phase V, never by `preview add`.
export const ARTIFACTS = ['concept', 'wireframe', 'mockup', 'tokens', 'brand'];
export const CAPTURE_ONLY_ARTIFACTS = ['screenshot', 'diff'];
const DIRECTION_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SET_RE = /^[a-z0-9][a-z0-9-]{0,39}$/; // design set id (one design round / Claude session of an app)
// default set of a session: 's-' + first 8 alphanumerics of the session id (null without a usable session id)
export function defaultSetOf(session) { const a = String(session || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8); return a ? 's-' + a : null; }
export const STATUSES = ['draft', 'in-review', 'approved', 'changes-requested', 'rejected'];
export const THEMES = ['light', 'dark'];
export const FRAMES = ['phone', 'tablet', 'desktop'];
export const VERDICTS = ['approve', 'changes', 'reject'];
export const PREVIEW_ID_RE = /^p-\d{3,5}$/;
const DIR_RE = /^(\d{3,5})-([a-z0-9-]{1,40})$/;
const FILE_RE = /^preview\.(html|svg|png)$/;
const SHA_RE = /^[a-f0-9]{64}$/;
const SCREEN_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
// Headers B2 must send with every /preview-frame/<ticket> response (plan 6).
export const PREVIEW_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
export const previewHeaders = (contentType = 'text/html; charset=utf-8') => ({ 'Content-Type': contentType, 'Content-Security-Policy': PREVIEW_CSP, 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });

export class PreviewError extends Error {
  constructor(code, message, vars = {}, status = 400) { super(message); this.name = 'PreviewError'; this.code = code; this.vars = vars; this.status = status; }
}
const perr = (code, message, vars, status) => new PreviewError(code, message, vars, status);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const clean = (v, max) => (v == null ? '' : String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max));

// ---------------------------------------------------------------- allow-lists
const HTML_TAGS = new Set('html head body title style div span p h1 h2 h3 h4 h5 h6 header footer main nav section article aside ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col br hr strong em b i u s small sub sup code pre blockquote button input label select option fieldset legend figure figcaption abbr mark time address img svg'.split(' '));
const SVG_TAGS = new Set('svg g path rect circle ellipse line polyline polygon text tspan defs lineargradient radialgradient stop clippath mask pattern use symbol title desc image style'.split(' '));
const VOID = new Set(['br', 'hr', 'img', 'input', 'col']);
const PRES = new Set(['viewbox', 'preserveaspectratio', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'transform', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'stroke-miterlimit', 'opacity', 'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform', 'fx', 'fy', 'clip-path', 'clip-rule', 'mask', 'maskunits', 'maskcontentunits', 'patternunits', 'patterntransform', 'patterncontentunits', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'text-decoration', 'rotate', 'dx', 'dy', 'textlength', 'lengthadjust', 'display', 'visibility', 'overflow', 'vector-effect', 'color', 'spreadmethod', 'xml:space']);
const GLOBAL_ATTRS = new Set(['class', 'id', 'style', 'alt', 'title', 'width', 'height', 'role', 'lang', 'dir']);
const EXTRA_ATTRS = { input: ['type', 'value', 'placeholder', 'checked', 'disabled', 'readonly', 'name', 'min', 'max'], button: ['type', 'disabled', 'name', 'value'], label: ['for'], td: ['colspan', 'rowspan', 'scope'], th: ['colspan', 'rowspan', 'scope'], col: ['span'], colgroup: ['span'], select: ['name', 'disabled'], option: ['value', 'selected', 'disabled'], ol: ['start', 'reversed'], li: ['value'], time: ['datetime'], img: ['src'], image: ['href', 'xlink:href'], use: ['href', 'xlink:href'], svg: ['xmlns', 'xmlns:xlink', 'version'] };
const INPUT_TYPES = new Set(['text', 'checkbox', 'radio', 'number', 'email', 'search', 'tel', 'range', 'button', 'password', 'date', 'time']);
const BUTTON_TYPES = new Set(['button', 'submit', 'reset']);
const XMLNS_OK = { xmlns: 'http://www.w3.org/2000/svg', 'xmlns:xlink': 'http://www.w3.org/1999/xlink' };
const WS = /[\t\n\f\r ]/;

const REASONS = {
  nul: 'the file contains a NUL character', utf16: 'UTF-16 is not allowed, save the file as UTF-8', 'markup-decl': 'markup declarations (<!DOCTYPE other than html, <![CDATA[, ...) are not allowed',
  pi: 'processing instructions (<?...?>) are not allowed', 'comment-bad': 'this comment form is not allowed (<!-->, <!--->, --!> or a nested <!--)', unterminated: 'unterminated tag, quote or comment',
  'end-tag': 'malformed end tag', 'end-tag-attrs': 'an end tag must not have attributes', tag: 'element <{detail}> is not allowed', 'tag-a': 'links (<a>) are not allowed in a mockup',
  attr: 'attribute "{detail}" is not allowed here', 'attr-name': 'invalid attribute name', event: 'event handler attributes (on*) are not allowed ({detail})', srcset: 'srcset is not allowed',
  url: 'URL not allowed ({detail}): only data:image/png|svg+xml|webp or #id', 'url-entity': 'unknown HTML entity inside a URL or style value', 'attr-value': 'value of "{detail}" is not allowed',
  'css-escape': 'CSS backslash escapes are not allowed', 'css-import': '@import is not allowed', 'css-url': 'url() is only allowed with data:image/png|svg+xml|webp or #id', 'css-func': 'CSS function {detail}() is not allowed',
  'css-js': 'script-like content in CSS is not allowed', 'css-comment': 'unterminated CSS comment', 'style-lt': 'a < character inside <style> is not allowed', comment: 'HTML comments are not allowed in a mockup', 'title-lt': 'a < character inside <title> is not allowed', 'css-many': 'too many url() values in one stylesheet or style attribute', 'not-html': 'the file has no HTML or SVG element',
  'svg-root': 'an .svg file must start with an <svg> element', 'png-bad': 'not a valid PNG file (magic bytes or IHDR chunk)', 'too-large': 'the file is larger than {detail} bytes', empty: 'the file is empty', ext: 'unsupported file type (use .html, .htm, .svg or .png)',
};
const reasonText = (code, detail = '') => (REASONS[code] || code).replace('{detail}', detail);

// ---------------------------------------------------------------- entities (HTML character references, decoded ONCE like a browser)
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', sol: '/', bsol: '\\', lpar: '(', rpar: ')', semi: ';', comma: ',', period: '.', excl: '!', num: '#', percnt: '%', equals: '=', plus: '+', Tab: '\t', NewLine: '\n', nbsp: ' ', lbrace: '{', rbrace: '}', lbrack: '[', rbrack: ']', lowbar: '_', hyphen: '-', dash: '-', commat: '@', dollar: '$', ast: '*', quest: '?', grave: '`', vert: '|', circ: '^', tilde: '~' };
const LEGACY = new Set(['amp', 'lt', 'gt', 'quot', 'nbsp']); // allowed without the closing ;
export function decodeEntities(s) {
  return String(s).replace(/&(?:#([xX][0-9a-fA-F]+|[0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;)?)/g, (m, num, name, semi) => {
    if (num !== undefined) {
      const cp = num[0] === 'x' || num[0] === 'X' ? parseInt(num.slice(1), 16) : parseInt(num, 10);
      if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '�';
      return String.fromCodePoint(cp);
    }
    if (Object.hasOwn(NAMED, name) && (semi || LEGACY.has(name))) return NAMED[name];
    return m;
  });
}
const hasUnknownEntity = (decoded) => /&[A-Za-z][A-Za-z0-9]*;/.test(decoded);

// ---------------------------------------------------------------- URL and CSS checks
const HASH_URL = /^#[A-Za-z_][\w:.-]{0,80}$/;
const DATA_URL = /^data:image\/(?:png|svg\+xml|webp)(?:;[A-Za-z0-9=+.-]+)*,[A-Za-z0-9+/=%._~:;,!*#@&$-]*$/i;
export const isAllowedUrl = (v, { data = true, hash = true } = {}) => typeof v === 'string' && !/[\u0000- \u007f]/.test(v) && ((hash && HASH_URL.test(v)) || (data && DATA_URL.test(v)));
const urlLabel = (v) => (/^[a-z][a-z0-9+.-]*:/i.exec(String(v))?.[0] || String(v).slice(0, 12)).slice(0, 20).replace(/[^\w:.#/-]/g, '?');

// returns [] or [{code, detail}]
export function checkCss(raw) {
  const out = []; const texts = [String(raw)]; const dec = decodeEntities(raw); if (dec !== raw) texts.push(dec);
  for (const t0 of texts) {
    if (/\\/.test(t0)) { out.push({ code: 'css-escape' }); break; }
    let t = ''; let i = 0; let open = false;
    while (i < t0.length) { // comments become a space (a comment separates tokens in CSS)
      if (t0[i] === '/' && t0[i + 1] === '*') { const e = t0.indexOf('*/', i + 2); if (e < 0) { open = true; break; } t += ' '; i = e + 2; } else t += t0[i++];
    }
    if (open) { out.push({ code: 'css-comment' }); break; }
    if (/@\s*import/i.test(t)) out.push({ code: 'css-import' });
    if (/(expression\s*\(|-moz-binding|behavior\s*:|javascript\s*:|vbscript\s*:)/i.test(t)) out.push({ code: 'css-js' });
    const fn = /(?<![\w-])(-webkit-image-set|image-set|cross-fade|element|paint|image|src)\s*\(/i.exec(t); if (fn) out.push({ code: 'css-func', detail: fn[1].toLowerCase() });
    const all = (t.match(/url\s*\(/gi) || []).length; let ok = 0;
    if (all > 200) { out.push({ code: 'css-many' }); break; } // the url() regex below is not linear on hostile input
    for (const m of t.matchAll(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi)) { const u = m[1] ?? m[2] ?? m[3] ?? ''; if (isAllowedUrl(u)) ok++; else out.push({ code: 'css-url', detail: urlLabel(u) }); }
    if (all !== ok && !out.some((e) => e.code === 'css-url')) out.push({ code: 'css-url' });
    if (out.length) break;
  }
  return out;
}

// ---------------------------------------------------------------- tokenizer (HTML tokenization rules for tags / attributes / comments)
// scan(text) -> { tags: [{ name, closing, start, end, attrs: [{ name, value, start, end }] }], styles: [{ pos, css }], errors: [{ pos, code, detail }], doctypeEnd, xmlProlog }
export function scan(text) {
  const tags = []; const styles = []; const errors = []; const n = text.length;
  let i = 0; let doctypeEnd = null; let xmlProlog = false;
  const err = (pos, code, detail) => { if (errors.length < 1000) errors.push({ pos, code, detail }); };
  while (i < n) {
    const lt = text.indexOf('<', i); if (lt < 0) break;
    const c = text[lt + 1];
    if (text.startsWith('<!--', lt)) {
      err(lt, 'comment'); // every comment is refused (browsers and this tokenizer disagree on odd forms); the checks below only add detail
      const body0 = text.slice(lt + 4, lt + 6);
      if (body0.startsWith('>') || body0.startsWith('->')) { err(lt, 'comment-bad'); i = lt + 4; continue; }
      const e = text.indexOf('-->', lt + 4); if (e < 0) { err(lt, 'unterminated'); break; }
      const body = text.slice(lt + 4, e); if (body.includes('--!>') || body.includes('<!--')) err(lt, 'comment-bad');
      i = e + 3; continue;
    }
    if (c === '!') {
      const m = /^<!doctype[\t\n\f\r ]+html[\t\n\f\r ]*>/i.exec(text.slice(lt, lt + 40));
      if (m && tags.length === 0 && doctypeEnd === null) { doctypeEnd = lt + m[0].length; i = doctypeEnd; continue; }
      err(lt, 'markup-decl'); i = lt + 2; continue;
    }
    if (c === '?') {
      const m = /^<\?xml[\t\n\f\r ]+version="1\.0"(?:[\t\n\f\r ]+encoding="[A-Za-z0-9-]{1,20}")?[\t\n\f\r ]*\?>/.exec(text.slice(lt, lt + 120));
      if (m && tags.length === 0 && !xmlProlog) { xmlProlog = true; i = lt + m[0].length; continue; }
      err(lt, 'pi'); i = lt + 2; continue;
    }
    const closing = c === '/';
    if (!(closing ? /[A-Za-z]/.test(text[lt + 2] || '') : /[A-Za-z]/.test(c || ''))) { if (closing) err(lt, 'end-tag'); i = lt + 1; continue; } // "a < b" is text
    let j = lt + 1 + (closing ? 1 : 0);
    const nm = /^[A-Za-z][^\t\n\f\r \/>]*/.exec(text.slice(j, j + 80)); j += nm[0].length;
    const name = nm[0].toLowerCase(); const attrs = []; let term = false;
    for (;;) {
      while (j < n && (WS.test(text[j]) || text[j] === '/')) j++;
      if (j >= n) break;
      if (text[j] === '>') { j++; term = true; break; }
      const s = j; if (text[j] === '=') j++;
      while (j < n && !WS.test(text[j]) && text[j] !== '/' && text[j] !== '>' && text[j] !== '=') j++;
      const an = text.slice(s, j).toLowerCase(); let value = null; let k = j;
      while (k < n && WS.test(text[k])) k++;
      if (text[k] === '=') {
        k++; while (k < n && WS.test(text[k])) k++;
        const q = text[k];
        if (q === '"' || q === "'") { const e = text.indexOf(q, k + 1); if (e < 0) { j = n; break; } value = text.slice(k + 1, e); j = e + 1; }
        else { const s2 = k; while (k < n && !WS.test(text[k]) && text[k] !== '>') k++; value = text.slice(s2, k); j = k; }
      }
      attrs.push({ name: an, value, start: s, end: j });
    }
    if (!term) { err(lt, 'unterminated'); break; }
    tags.push({ name, closing, start: lt, end: j, attrs });
    i = j;
    if (name === 'title' && !closing) { // raw text (RCDATA) until </title in browsers: never tokenize it, and refuse any "<" inside
      const re = /<\/title[\t\n\f\r \/>]/ig; re.lastIndex = j; const m = re.exec(text);
      if (!m) { err(lt, 'unterminated'); break; }
      if (text.slice(j, m.index).includes('<')) err(j, 'title-lt');
      i = m.index; continue;
    }
    if (name === 'style' && !closing) {
      const re = /<\/style[\t\n\f\r \/>]/ig; re.lastIndex = j; const m = re.exec(text);
      if (!m) { err(lt, 'unterminated'); break; }
      styles.push({ pos: j, css: text.slice(j, m.index) }); i = m.index;
    }
  }
  return { tags, styles, errors, doctypeEnd, xmlProlog };
}

// ---------------------------------------------------------------- sanitiser
function checkTag(tag, errs) {
  const { name } = tag; const at = tag.start;
  if (name === 'a') return errs.push({ pos: at, code: 'tag-a' });
  if (!HTML_TAGS.has(name) && !SVG_TAGS.has(name)) return errs.push({ pos: at, code: 'tag', detail: name.slice(0, 30).replace(/[^\w:-]/g, '?') });
  if (tag.closing) { if (tag.attrs.length) errs.push({ pos: at, code: 'end-tag-attrs' }); return; }
  const extra = new Set(EXTRA_ATTRS[name] || []);
  for (const a of tag.attrs) {
    const an = a.name; const pos = a.start;
    if (!/^[a-z][a-z0-9:_-]{0,40}$/.test(an)) { errs.push({ pos, code: 'attr-name' }); continue; }
    if (an.startsWith('on')) { errs.push({ pos, code: 'event', detail: an.slice(0, 20) }); continue; }
    if (an === 'srcset' || an === 'imagesrcset') { errs.push({ pos, code: 'srcset' }); continue; }
    const v = a.value == null ? '' : String(a.value);
    if (v.includes('\u0000')) { errs.push({ pos, code: 'nul' }); continue; }
    const dec = decodeEntities(v);
    if (an === 'href' || an === 'xlink:href' || an === 'src') {
      if (!extra.has(an)) { errs.push({ pos, code: 'attr', detail: an }); continue; }
      if (hasUnknownEntity(dec)) { errs.push({ pos, code: 'url-entity' }); continue; }
      const onlyHash = name === 'use';
      if (!isAllowedUrl(dec, { data: !onlyHash })) errs.push({ pos, code: 'url', detail: urlLabel(dec) });
      continue;
    }
    if (an.startsWith('xmlns')) { if (!extra.has(an) || dec !== XMLNS_OK[an]) errs.push({ pos, code: 'attr', detail: an }); continue; }
    if (an.startsWith('data-') ? !/^data-[a-z0-9_.-]{1,40}$/.test(an) : an.startsWith('aria-') ? !/^aria-[a-z]{1,30}$/.test(an) : !(GLOBAL_ATTRS.has(an) || extra.has(an) || PRES.has(an))) { errs.push({ pos, code: 'attr', detail: an.slice(0, 30) }); continue; }
    if (an === 'style' || PRES.has(an)) {
      if (hasUnknownEntity(dec)) { errs.push({ pos, code: 'url-entity' }); continue; }
      for (const e of checkCss(v)) errs.push({ pos, ...e });
    }
    if (name === 'input' && an === 'type' && !INPUT_TYPES.has(dec.toLowerCase())) errs.push({ pos, code: 'attr-value', detail: 'type' });
    if (name === 'button' && an === 'type' && !BUTTON_TYPES.has(dec.toLowerCase())) errs.push({ pos, code: 'attr-value', detail: 'type' });
  }
}

const lineStarts = (text) => { const a = [0]; for (let i = 0; i < text.length; i++) if (text[i] === '\n') a.push(i + 1); return a; };
const lineOf = (starts, pos) => { let lo = 0; let hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; } return lo + 1; };

const PII = [['email', /[A-Za-z0-9._%+-]{1,64}@(?!example\.(?:com|org|net)\b)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,6}\.[A-Za-z]{2,}/], ['iban', /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/], ['phone', /(?<![\w+])\+\d[\d ().-]{7,}\d|\b0\d{3}[ -]\d{3}[ -]\d{3}\b/]];
const PII_BUDGET = 200000; // advisory scan only: bounded work (no regex runs on an unbounded string, so a hostile file cannot stall the CLI)
// piiWarnings(text, scanResult?) -> [{ line, code }]; markup (tags, <style> content) and data: URLs are blanked out first, line numbers are kept.
export function piiWarnings(text, sc = scan(String(text))) {
  const src = String(text); const blank = (x) => x.replace(/[^\n]/g, ' ');
  const ranges = [...sc.tags.map((x) => [x.start, x.end]), ...sc.styles.map((x) => [x.pos, x.pos + x.css.length])].sort((x, y) => x[0] - y[0]);
  let t = ''; let at = 0;
  for (const [s0, e0] of ranges) { if (s0 < at) continue; t += src.slice(at, s0) + blank(src.slice(s0, e0)); at = e0; }
  t = (t + src.slice(at)).replace(/data:[^"'\s)]+/gi, blank);
  const out = []; let budget = PII_BUDGET;
  const lines = t.split('\n');
  for (let idx = 0; idx < lines.length && budget > 0; idx++) {
    const ln = lines[idx]; if (!ln.trim()) continue; const hit = new Set();
    for (let o = 0; o < ln.length && budget > 0; o += 300) { const seg = ln.slice(o, o + 400); budget -= seg.length; for (const [code, re] of PII) if (!hit.has(code) && re.test(seg)) hit.add(code); }
    for (const code of hit) out.push({ line: idx + 1, code }); // the matched value is never echoed
  }
  return out.slice(0, 20);
}

// kind of a file from its name (pure; Windows paths work on every OS)
export function fileKindOf(filename, platform = process.platform) {
  const ext = pathApi(platform).extname(String(filename)).toLowerCase();
  if (ext === '.html' || ext === '.htm') return { format: 'html', kind: 'mockup-html', ext: 'html' };
  if (ext === '.svg') return { format: 'svg', kind: 'mockup-image', ext: 'svg' };
  if (ext === '.png') return { format: 'png', kind: 'mockup-image', ext: 'png' };
  return null;
}
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const isPng = (buf) => buf.length >= 33 && buf.subarray(0, 8).equals(PNG_MAGIC) && buf.readUInt32BE(8) === 13 && buf.toString('latin1', 12, 16) === 'IHDR';

// sanitizePreview(buf, format) -> { ok, format, errors: [{ line, code, detail, reason }], warnings: [{ line, code }] }
export function sanitizePreview(buf, format) {
  const errors = []; const warnings = [];
  const fin = () => ({ ok: errors.length === 0, format, errors: errors.slice(0, MAX_ERRORS), warnings });
  const seen = new Set();
  const add = (line, code, detail) => { const key = line + '|' + code + '|' + (detail || ''); if (seen.has(key)) return; seen.add(key); errors.push({ line, code, detail: detail || undefined, reason: reasonText(code, detail) }); };
  if (!Buffer.isBuffer(buf) || buf.length === 0) { add(0, 'empty'); return fin(); }
  if (buf.length > MAX_FILE_BYTES) { add(0, 'too-large', String(MAX_FILE_BYTES)); return fin(); }
  if (format === 'png') { if (!isPng(buf)) add(0, 'png-bad'); return fin(); }
  if (format !== 'html' && format !== 'svg') { add(0, 'ext'); return fin(); }
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) { add(1, 'utf16'); return fin(); }
  if (buf.includes(0)) { add(1, 'nul'); return fin(); }
  const text = buf.toString('utf8'); const starts = lineStarts(text);
  const sc = scan(text); const raw = [];
  for (const e of sc.errors) raw.push(e);
  if (!sc.tags.length) raw.push({ pos: 0, code: 'not-html' });
  if (format === 'svg' && sc.tags.length && (sc.tags[0].name !== 'svg' || sc.tags[0].closing)) raw.push({ pos: sc.tags[0].start, code: 'svg-root' });
  for (const tag of sc.tags) checkTag(tag, raw);
  for (const st of sc.styles) { if (st.css.includes('<')) raw.push({ pos: st.pos, code: 'style-lt' }); for (const e of checkCss(st.css)) raw.push({ pos: st.pos, ...e }); }
  raw.sort((a, b) => a.pos - b.pos);
  for (const e of raw) add(lineOf(starts, e.pos), e.code, e.detail);
  if (!errors.length) for (const w of piiWarnings(text, sc)) warnings.push(w);
  return fin();
}

// ---------------------------------------------------------------- server-side theme
const wrapperBg = { light: '#ffffff', dark: '#111111' };
// renderPreview(manifest, buf, { theme }) -> { buf: Buffer, contentType }. Call it AFTER the sha256 check. Pure.
export function renderPreview(manifest, buf, { theme = 'light' } = {}) {
  const th = THEMES.includes(theme) ? theme : 'light';
  const contentType = 'text/html; charset=utf-8';
  if (!manifest || manifest.kind !== 'mockup-html') {
    const png = manifest?.file === 'preview.png' || isPng(buf);
    const html = `<!doctype html><html data-theme="${th}"><head><style>html,body{margin:0;background:${wrapperBg[th]};color-scheme:${th}}img{display:block;max-width:100%;height:auto;margin:0 auto}</style></head><body><img alt="" src="data:${png ? 'image/png' : 'image/svg+xml'};base64,${buf.toString('base64')}"></body></html>`;
    return { buf: Buffer.from(html, 'utf8'), contentType };
  }
  const text = buf.toString('utf8'); const sc = scan(text);
  const root = sc.tags.find((x) => x.name === 'html' && !x.closing);
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const style = `<style>:root{color-scheme:${th}}</style>`;
  let out;
  if (root) {
    const kept = root.attrs.filter((a) => a.name !== 'data-theme').map((a) => ' ' + text.slice(a.start, a.end)).join('');
    out = text.slice(0, root.start) + `<html${kept} data-theme="${th}">` + style + text.slice(root.end);
  } else {
    const at = sc.doctypeEnd ?? bom; out = text.slice(0, at) + (sc.doctypeEnd == null ? '<!doctype html>' : '') + `<html data-theme="${th}">` + style + text.slice(at);
  }
  return { buf: Buffer.from(out, 'utf8'), contentType };
}

// ---------------------------------------------------------------- store
const previewsRoot = (productId) => join(S.productDir(productId), 'previews');
const slugOf = (s) => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '') || 'preview');

function readManifestFile(dir) {
  let m; try { m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (!PREVIEW_ID_RE.test(m.id) || !FILE_RE.test(m.file || '') || !SHA_RE.test(m.sha256 || '') || !KINDS.includes(m.kind) || !STATUSES.includes(m.status)) return null;
  return m;
}
function dirEntries(productId) {
  let names = []; try { names = readdirSync(previewsRoot(productId)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return names.map((name) => { const m = DIR_RE.exec(name); return m ? { name, num: Number(m[1]), dir: join(previewsRoot(productId), name) } : null; }).filter(Boolean).sort((a, b) => a.num - b.num);
}
export function listPreviews(productId, { status } = {}) {
  S.assertProductId(productId);
  const out = [];
  for (const e of dirEntries(productId)) { const m = readManifestFile(e.dir); if (m && m.id === 'p-' + e.name.split('-')[0] && (!status || m.status === status)) out.push(m); }
  return out;
}
export function getPreview(productId, previewId) {
  S.assertProductId(productId);
  if (!PREVIEW_ID_RE.test(String(previewId))) throw perr('INVALID_ID', 'invalid preview id', { id: clean(previewId, 20) }, 404);
  const num = previewId.slice(2); const e = dirEntries(productId).find((x) => x.name.startsWith(num + '-') && 'p-' + x.name.split('-')[0] === previewId);
  const m = e && readManifestFile(e.dir);
  if (!m || m.id !== previewId) throw perr('NOT_FOUND', 'preview does not exist', { id: previewId }, 404);
  return { manifest: m, dir: e.dir };
}

function readSource(file) {
  let st; try { st = lstatSync(file); } catch { throw perr('FILE_NOT_FOUND', 'file does not exist', { file: basename(String(file)).slice(0, 60) }); }
  if (st.isSymbolicLink() || !st.isFile()) throw perr('FILE_NOT_REGULAR', 'the source must be a regular file (no symlink)', { file: basename(String(file)).slice(0, 60) });
  if (st.size > MAX_FILE_BYTES) throw perr('TOO_LARGE', 'file is too large', { max: MAX_FILE_BYTES });
  return readFileSync(file);
}
const listArg = (v, allowed, def, label) => {
  if (v == null || v === '') return def;
  const a = [...new Set((Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  const bad = a.find((x) => !allowed.includes(x)); if (bad || !a.length) throw perr('INVALID_' + label, 'invalid ' + label.toLowerCase(), { value: clean(bad, 20), allowed: allowed.join(', ') });
  return a;
};
function openDesignApproval(productId, m, requestedBy) {
  return M.approvalRequest({ kind: 'design', title: clean(`Preview ${m.id}: ${m.title}`, 150), reason: clean(`Owner review of the app preview "${m.title}" (screen ${m.screen}, iteration ${m.iteration}).`, 500), benefit: 'The design is confirmed before the app is built around it.', risks: 'This is a mockup, not the real app.', requestedBy: requestedBy || 'preview', subject: { productId, previewId: m.id, rev: m.sha256 } }).id;
}

// previewAdd({ productId, file | buf+filename, set, setLabel, session, screen, title, note, supersedes, themes, frames, review, claimedBy, kind, recId, nonce })
//   -> { manifest, warnings, recId, nonce, record?, chainError? }. Throws PreviewError { code: SANITIZER, errors } when the mockup is refused.
// `kind: 'screenshot'` is refused here: screenshots come only from the visual capture of slice P2. A `supersedes` always opens a NEW design approval.
export function previewAdd(o = {}) {
  const { productId } = o; const product = S.requireProduct(productId);
  if (o.kind === 'screenshot') throw perr('SCREENSHOT_NOT_ALLOWED', 'kind screenshot is created only by the visual capture, not by preview add', {});
  if (o.kind != null && o.kind !== '' && !KINDS.includes(o.kind)) throw perr('INVALID_KIND', 'invalid kind', {});
  const artifact = o.artifact == null || o.artifact === '' ? null : String(o.artifact).trim().toLowerCase();
  if (artifact && CAPTURE_ONLY_ARTIFACTS.includes(artifact)) throw perr('ARTIFACT_NOT_ALLOWED', 'artifact ' + artifact + ' is created only by the visual capture and diff, not by preview add', { artifact });
  if (artifact && !ARTIFACTS.includes(artifact)) throw perr('INVALID_ARTIFACT', 'invalid artifact', { value: clean(artifact, 20), allowed: ARTIFACTS.join(', ') });
  const direction = o.direction == null || o.direction === '' ? null : String(o.direction).trim().toLowerCase();
  if (direction && !artifact) throw perr('DIRECTION_NEEDS_ARTIFACT', 'a direction needs --artifact', {});
  if (direction && !DIRECTION_RE.test(direction)) throw perr('INVALID_DIRECTION', 'invalid direction (lowercase letters, digits, hyphen)', {});
  const filename = o.filename || o.file; const ft = fileKindOf(filename || '');
  if (!ft) throw Object.assign(perr('SANITIZER', 'the file was refused', { count: 1 }), { errors: [{ line: 0, code: 'ext', reason: reasonText('ext') }] });
  const buf = o.buf ? Buffer.from(o.buf) : readSource(o.file);
  const title = clean(o.title, 120); if (!title) throw perr('INVALID_TITLE', 'a title is required', {});
  const screen = clean(o.screen, 40); if (!SCREEN_RE.test(screen)) throw perr('INVALID_SCREEN', 'a screen name is required (letters, digits, space . _ -, max 40)', {});
  const themes = listArg(o.themes, THEMES, ['light'], 'THEMES'); const frames = listArg(o.frames, FRAMES, [...FRAMES], 'FRAMES');
  if (buf.length > MAX_PREVIEW_BYTES) throw perr('LIMIT_BYTES', 'the preview is too large', { max: MAX_PREVIEW_BYTES }); // one file per preview: the 1 MB file limit (sanitizer) is the tighter bound
  const sx = sanitizePreview(buf, ft.format);
  if (!sx.ok) throw Object.assign(perr('SANITIZER', 'the file was refused', { count: sx.errors.length }), { errors: sx.errors });
  const sha = sha256(buf); const claimedBy = clean(o.claimedBy, 60) || null; const note = clean(o.note, 300) || null;
  const supersedes = o.supersedes ? String(o.supersedes) : null;
  if (supersedes && !PREVIEW_ID_RE.test(supersedes)) throw perr('INVALID_ID', 'invalid preview id', { id: clean(supersedes, 20) });
  const setIn = o.set == null || o.set === '' ? null : String(o.set).trim().toLowerCase();
  if (setIn && !SET_RE.test(setIn)) throw perr('INVALID_SET', 'invalid design set (lowercase letters, digits, hyphen, max 40)', { value: clean(setIn, 40) });
  const session = clean(o.session, 64) || null; const setLabelIn = clean(o.setLabel, 60) || null;
  let made;
  S.withProductLock(productId, () => {
    const entries = dirEntries(productId);
    const existing = listPreviews(productId);
    if (entries.length - existing.filter((p) => CAPTURE_ONLY_ARTIFACTS.includes(p.artifact)).length >= MAX_PREVIEWS) throw perr('LIMIT_PREVIEWS', 'too many previews for this product', { max: MAX_PREVIEWS });
    const prevOf = supersedes ? existing.find((p) => p.id === supersedes) : null;
    const setId = setIn || (prevOf ? prevOf.set || null : null) || defaultSetOf(session); const setLabel = setLabelIn || (prevOf && !setIn && prevOf.set === setId ? prevOf.setLabel || null : null);
    const dup = existing.find((p) => p.sha256 === sha && p.screen === screen && (p.set || null) === setId); if (dup) throw perr('DUPLICATE', 'an identical preview already exists', { id: dup.id });
    let iteration = 1; let prev = null;
    if (supersedes) {
      prev = existing.find((p) => p.id === supersedes); if (!prev) throw perr('NOT_FOUND', 'preview does not exist', { id: supersedes }, 404);
      if (prev.screen !== screen) throw perr('SCREEN_MISMATCH', 'a new iteration must keep the screen of the preview it supersedes', { id: supersedes, screen: prev.screen });
      iteration = (Number(prev.iteration) || 1) + 1;
    }
    const num = (entries.length ? entries[entries.length - 1].num : 0) + 1; const nnn = String(num).padStart(3, '0');
    const dir = join(previewsRoot(productId), `${nnn}-${slugOf(title)}`);
    mkdirSync(previewsRoot(productId), { recursive: true, mode: 0o700 }); mkdirSync(dir, { mode: 0o700 });
    try {
      const fileName = 'preview.' + ft.ext;
      writeFileSync(join(dir, fileName), buf, { flag: 'wx', mode: 0o600 });
      const manifest = { id: 'p-' + nnn, product: productId, title, screen, iteration, supersedes, version: product.version ?? null, kind: ft.kind, file: fileName, sha256: sha, bytes: buf.length,
        author: null, claimedBy, ts: new Date().toISOString(), status: 'draft', ...(artifact ? { artifact } : {}), ...(direction ? { direction } : {}), ...(setId ? { set: setId } : {}), ...(setId && setLabel ? { setLabel } : {}), ...(session ? { session } : {}), note, approvalId: null, themes, frames,
        provenance: { tool: 'house.mjs preview add', source: clean(basename(String(filename)), 80), sanitizer: 1, warnings: sx.warnings.length } };
      if (o.review || supersedes) { manifest.approvalId = openDesignApproval(productId, manifest, claimedBy); manifest.status = 'in-review'; }
      S.writeAtomic(join(dir, 'manifest.json'), manifest);
      if (prev) { try { S.writeAtomic(join(dirEntries(productId).find((e) => e.name.startsWith(prev.id.slice(2) + '-')).dir, 'manifest.json'), { ...prev, supersededBy: manifest.id }); } catch { /* the link is informational */ } }
      made = manifest;
    } catch (e) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } throw e; }
  });
  const res = { manifest: made, warnings: sx.warnings, recId: o.recId, nonce: o.nonce };
  try { const r = S.appendRecord(productId, { type: 'preview.added', writer: 'cli', previewId: made.id, kind: made.kind, screen: made.screen, iteration: made.iteration, sha256: made.sha256, bytes: made.bytes, approvalId: made.approvalId, claimedBy, ...(made.artifact ? { artifact: made.artifact } : {}), ...(made.direction ? { direction: made.direction } : {}), ...(made.set ? { set: made.set } : {}) }, { recId: o.recId, nonce: o.nonce }); Object.assign(res, { recId: r.recId, nonce: r.nonce, record: r.record }); }
  catch (e) { if (!(e instanceof S.StoreError)) throw e; res.chainError = e.code; }
  return res;
}

// ---------------------------------------------------------------- Extension 5, phase V: artifacts written ONLY by the capture runner / `visual diff`
// captureArtifactAdd({ productId, buf, artifact: 'screenshot'|'diff', screen, title, capture, note, supersedes, themes, frames, extra, recId, nonce }) -> { manifest, deduped?, recId, nonce }
// This is the ONLY path that may create a `screenshot` (kind screenshot) or a `diff` (kind mockup-image, artifact diff). `previewAdd` still refuses both (writer matrix, plan 3.2).
// The caller must prove provenance: capture.tool is one of CAPTURE_TOOLS, the url is loopback (or a file under the product root) and the file is a real PNG.
// Screenshots/diffs never open an approval (the owner approves a BASELINE separately, `visual baseline-request`). An identical earlier capture of the same screen and key is reused (no duplicate).
export const CAPTURE_TOOLS = ['house.mjs visual capture', 'house.mjs visual diff'];
export const MAX_CAPTURE_ARTIFACTS = 600; // separate from MAX_PREVIEWS: a capture run makes up to 6 files per screen
const frameOfWidth = (w) => (w < 600 ? 'phone' : w < 1024 ? 'tablet' : 'desktop');
export function captureArtifactAdd(o = {}) {
  const { productId } = o; const product = S.requireProduct(productId);
  const artifact = o.artifact; if (!CAPTURE_ONLY_ARTIFACTS.includes(artifact)) throw perr('INVALID_ARTIFACT', 'a capture artifact is screenshot or diff', { value: clean(artifact, 20) });
  const cap = o.capture; if (!cap || typeof cap !== 'object' || !CAPTURE_TOOLS.includes(cap.tool)) throw perr('CAPTURE_PROVENANCE', 'a screenshot or diff needs the provenance of the capture runner', {});
  if (artifact === 'screenshot') {
    if (typeof cap.url !== 'string' || !/^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?(?:[\/?#]|$)|file:\/\/\/[^\s]{1,300})/.test(cap.url)) throw perr('CAPTURE_PROVENANCE', 'the capture url must be loopback or a file inside the product', {});
    if (!cap.viewport || !Number.isInteger(cap.viewport.width) || !Number.isInteger(cap.viewport.height) || !cap.fixture) throw perr('CAPTURE_PROVENANCE', 'the capture needs a viewport and a declared fixture', {});
  }
  const buf = Buffer.from(o.buf); if (!isPng(buf)) throw perr('PNG_BAD', 'the capture is not a valid PNG file', {});
  if (buf.length > MAX_PREVIEW_BYTES) throw perr('LIMIT_BYTES', 'the capture is too large', { max: MAX_PREVIEW_BYTES });
  const screen = clean(o.screen, 40); if (!SCREEN_RE.test(screen)) throw perr('INVALID_SCREEN', 'a screen name is required (letters, digits, space . _ -, max 40)', {});
  const title = clean(o.title, 120) || (artifact + ' ' + screen); const note = clean(o.note, 300) || null;
  const sha = sha256(buf); const supersedes = o.supersedes ? String(o.supersedes) : null;
  if (supersedes && !PREVIEW_ID_RE.test(supersedes)) throw perr('INVALID_ID', 'invalid preview id', { id: clean(supersedes, 20) });
  const theme = THEMES.includes(cap.theme) ? cap.theme : 'light'; const frame = cap.viewport ? frameOfWidth(cap.viewport.width) : 'desktop';
  let made; let deduped = false;
  S.withProductLock(productId, () => {
    const entries = dirEntries(productId); const existing = listPreviews(productId);
    // dedupe only against the CURRENT head of this key (theme, width, state, locale): an already superseded manifest is history, never the answer (A -> B -> A must make a new head)
    const same = existing.find((p) => !p.supersededBy && p.sha256 === sha && p.screen === screen && p.artifact === artifact && JSON.stringify(p.capture?.viewport) === JSON.stringify(cap.viewport) && p.capture?.theme === cap.theme && p.capture?.state === cap.state && (p.capture?.locale ?? null) === (cap.locale ?? null));
    if (same) { made = same; deduped = true; return; }
    if (existing.filter((p) => CAPTURE_ONLY_ARTIFACTS.includes(p.artifact)).length >= MAX_CAPTURE_ARTIFACTS) throw perr('LIMIT_PREVIEWS', 'too many captures for this product', { max: MAX_CAPTURE_ARTIFACTS });
    let iteration = 1; let prev = null;
    if (supersedes) { prev = existing.find((p) => p.id === supersedes); if (!prev) throw perr('NOT_FOUND', 'preview does not exist', { id: supersedes }, 404); iteration = (Number(prev.iteration) || 1) + 1; }
    const num = (entries.length ? entries[entries.length - 1].num : 0) + 1; const nnn = String(num).padStart(3, '0');
    const dir = join(previewsRoot(productId), `${nnn}-${slugOf(title)}`);
    mkdirSync(previewsRoot(productId), { recursive: true, mode: 0o700 }); mkdirSync(dir, { mode: 0o700 });
    try {
      writeFileSync(join(dir, 'preview.png'), buf, { flag: 'wx', mode: 0o600 });
      const manifest = { id: 'p-' + nnn, product: productId, title, screen, iteration, supersedes, version: product.version ?? null, kind: artifact === 'screenshot' ? 'screenshot' : 'mockup-image', file: 'preview.png', sha256: sha, bytes: buf.length,
        author: null, claimedBy: null, ts: new Date().toISOString(), status: 'draft', artifact, note, approvalId: null, themes: [theme], frames: [frame],
        capture: cap, ...(o.extra && typeof o.extra === 'object' ? { ...o.extra } : {}), provenance: { tool: cap.tool, source: 'capture-runner' } };
      S.writeAtomic(join(dir, 'manifest.json'), manifest);
      if (prev) { try { S.writeAtomic(join(dirEntries(productId).find((e) => e.name.startsWith(prev.id.slice(2) + '-')).dir, 'manifest.json'), { ...prev, supersededBy: manifest.id }); } catch { /* informational */ } }
      made = manifest;
    } catch (e) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } throw e; }
  });
  const res = { manifest: made, deduped, recId: o.recId, nonce: o.nonce };
  if (!deduped) {
    try { const r = S.appendRecord(productId, { type: 'preview.added', writer: 'cli', previewId: made.id, kind: made.kind, screen: made.screen, iteration: made.iteration, sha256: made.sha256, bytes: made.bytes, approvalId: null, artifact, source: 'capture-runner' }, { recId: o.recId, nonce: o.nonce }); Object.assign(res, { recId: r.recId, nonce: r.nonce, record: r.record }); }
    catch (e) { if (!(e instanceof S.StoreError)) throw e; res.chainError = e.code; }
  }
  return res;
}

// Write a review result into a manifest only if it is still the one we decided on: re-read UNDER the product lock and keep every field of the fresh copy (e.g. a new supersededBy).
// Returns the written manifest, or null when the manifest changed meanwhile (status / approvalId / sha256) - the caller reports it as pending and the sync step repairs it later.
function writeReviewUnlocked(productId, m, patch, allowedStatuses = ['in-review']) { // the caller holds the product lock
  let cur; try { cur = getPreview(productId, m.id); } catch { return null; }
  if (!allowedStatuses.includes(cur.manifest.status) || (cur.manifest.approvalId || null) !== (m.approvalId || null) || cur.manifest.sha256 !== m.sha256) return null;
  const next = { ...cur.manifest, ...patch }; S.writeAtomic(join(cur.dir, 'manifest.json'), next); return next;
}
const writeReviewIfUnchanged = (productId, m, patch, allowedStatuses) => S.withProductLock(productId, () => writeReviewUnlocked(productId, m, patch, allowedStatuses));
// previewReview(productId, previewId, verdict, comment, { decidedVia, by, emit }) -> { manifest, approval }
// approve -> approval APPROVED, manifest approved | changes (comment REQUIRED) -> approval REJECTED, manifest changes-requested | reject -> REJECTED, manifest rejected.
// decidedVia is mandatory ('gui' from the dashboard, 'chat' needs the owner's words = the comment). A draft without an approval gets one opened here.
export function previewReview(productId, previewId, verdict, comment, { decidedVia, by = 'owner', emit } = {}) {
  S.requireProduct(productId);
  if (!VERDICTS.includes(verdict)) throw perr('INVALID_VERDICT', 'verdict must be approve, changes or reject', {});
  if (!['gui', 'chat'].includes(decidedVia)) throw perr('VIA_REQUIRED', 'decidedVia (gui or chat) is required', {});
  const note = clean(comment, 300);
  if (verdict === 'changes' && !note) throw perr('COMMENT_REQUIRED', 'a comment is required when asking for changes', {});
  if (decidedVia === 'chat' && !note) throw perr('COMMENT_REQUIRED', 'a decision from the chat needs the owner\'s words', {});
  const { manifest, dir } = getPreview(productId, previewId);
  if (!['draft', 'in-review'].includes(manifest.status)) throw perr('ALREADY_DECIDED', 'this preview was already reviewed', { status: manifest.status }, 409);
  let approvalId = manifest.approvalId;
  if (!approvalId) approvalId = openDesignApproval(productId, manifest, 'preview-review');
  else { const ap = M.getApproval(approvalId); const sj = ap && ap.subject; if (!ap || ap.kind !== 'design' || !sj || sj.productId !== productId || sj.previewId !== previewId || sj.rev !== manifest.sha256) throw perr('APPROVAL_MISMATCH', 'the approval of this preview does not match it', { id: previewId }, 409); }
  const decision = verdict === 'approve' ? 'APPROVED' : 'REJECTED';
  const approval = M.approvalDecide(approvalId, decision, verdict === 'changes' ? 'Changes requested: ' + note : note, by, { via: decidedVia, ...(decidedVia === 'chat' ? { quote: note } : {}) });
  const status = verdict === 'approve' ? 'approved' : verdict === 'changes' ? 'changes-requested' : 'rejected';
  const next = writeReviewIfUnchanged(productId, manifest, { status, approvalId, review: { verdict, comment: note || null, at: new Date().toISOString(), via: decidedVia } }, [manifest.status]);
  if (!next) throw perr('MANIFEST_CHANGED', 'the preview changed while it was being reviewed; open it again', { id: previewId }, 409);
  try { S.appendRecord(productId, { type: 'preview.reviewed', writer: decidedVia === 'gui' ? 'dashboard' : 'cli', previewId, verdict, approvalId, via: decidedVia }); } catch (e) { if (!(e instanceof S.StoreError)) throw e; }
  if (typeof emit === 'function') { try { emit(eventFor('preview.reviewed', next)); } catch { /* telemetry never blocks */ } }
  return { manifest: next, approval };
}

// previewDecidability(productId, manifest) -> null when the picture can be decided in a set decision, else a reason code: 'no-approval' | 'approval' (not PENDING) | 'mismatch' (approval bound to other bytes / picture) | 'bytes' (the file on disk differs from the manifest).
export function previewDecidability(productId, m) {
  if (m.status !== 'in-review' || CAPTURE_ONLY_ARTIFACTS.includes(m.artifact)) return null;
  if (!m.approvalId) return 'no-approval';
  const ap = M.getApproval(m.approvalId);
  if (!ap || ap.status !== 'PENDING') return 'approval';
  if (!approvalMatches(ap, productId, m)) return 'mismatch';
  try { const { dir } = getPreview(productId, m.id); if (sha256(readVerified(productId, m, dir)) !== m.sha256) return 'bytes'; } catch { return 'bytes'; }
  return null;
}
// previewReviewSet(productId, setId, verdict, comment, expect, { decidedVia, by, emit }) -> { batchId, verdict, decided, results, manifests, synced, manifestPending }
// ONE decision for the previews of a design set that are waiting (status in-review). setId: a set slug or '_none' (older designs without a set). Never touches drafts, baselines or
// capture artifacts and never opens a new approval. `expect` = the preview ids the owner SAW as waiting; if the live set differs (added / missing / changed on disk) nothing is written (409 SET_CHANGED).
// Order: 1) sync manifests whose approval was decided elsewhere (e.g. by chat) 2) eligibility 3) ONE atomic approvalDecideMany 4) manifests under one lock 5) one chain record per picture.
// A failure after step 3 returns { manifestPending }: step 1 repairs the manifests on the next call.
const statusOfVerdict = (v) => (v === 'approve' ? 'approved' : v === 'changes' ? 'changes-requested' : 'rejected');
const inReviewSetOf = (productId, key) => listPreviews(productId).filter((m) => (m.set || null) === key && !CAPTURE_ONLY_ARTIFACTS.includes(m.artifact));
function approvalMatches(ap, productId, m) { const sj = ap && ap.subject; return !!ap && ap.kind === 'design' && !!sj && !sj.stage && sj.productId === productId && sj.previewId === m.id && sj.rev === m.sha256; }
export function previewReviewSet(productId, setId, verdict, comment, expect, { decidedVia, by = 'owner', emit, _beforeWrite } = {}) { // _beforeWrite: test hook, runs between the decision (step 3) and the manifest write (step 4)
  S.requireProduct(productId);
  if (!VERDICTS.includes(verdict)) throw perr('INVALID_VERDICT', 'verdict must be approve, changes or reject', {});
  if (!['gui', 'chat'].includes(decidedVia)) throw perr('VIA_REQUIRED', 'decidedVia (gui or chat) is required', {});
  if (setId !== '_none' && !SET_RE.test(String(setId))) throw perr('INVALID_SET', 'invalid design set (lowercase letters, digits, hyphen, max 40)', { value: clean(setId, 40) });
  const key = setId === '_none' ? null : String(setId);
  const note = clean(comment, 300);
  if (verdict === 'changes' && !note) throw perr('COMMENT_REQUIRED', 'a comment is required when asking for changes', {});
  if (decidedVia === 'chat' && !note) throw perr('COMMENT_REQUIRED', 'a decision from the chat needs the owner\'s words', {});
  if (!Array.isArray(expect) || !expect.length || expect.length > MAX_PREVIEWS || expect.some((x) => typeof x !== 'string' || !PREVIEW_ID_RE.test(x)) || new Set(expect).size !== expect.length) throw perr('INVALID_EXPECT', 'expect must list 1..' + MAX_PREVIEWS + ' unique preview ids', {});
  // 1) repair: a manifest still in-review whose approval was already decided (chat `approval record`, or a failed earlier batch) takes over that decision
  const synced = [];
  for (const m of inReviewSetOf(productId, key)) {
    if (m.status !== 'in-review' || !m.approvalId) continue;
    const ap = M.getApproval(m.approvalId);
    if (!approvalMatches(ap, productId, m) || !['APPROVED', 'REJECTED'].includes(ap.status)) continue;
    const changes = ap.status === 'REJECTED' && /^Changes requested: /.test(ap.decisionNote || '');
    const v = ap.status === 'APPROVED' ? 'approve' : changes ? 'changes' : 'reject';
    const next = writeReviewIfUnchanged(productId, m, { status: statusOfVerdict(v), review: { verdict: v, comment: clean(changes ? (ap.decisionNote || '').slice('Changes requested: '.length) : ap.decisionNote, 300) || null, at: ap.decidedAt || new Date().toISOString(), via: ap.decidedVia || 'gui' } });
    if (!next) continue; // the manifest changed meanwhile: left as it is, the next call looks again
    synced.push(m.id);
    try { S.appendRecord(productId, { type: 'preview.reviewed', writer: 'cli', previewId: m.id, verdict: v, approvalId: m.approvalId, via: next.review.via, synced: true }); } catch (e) { if (!(e instanceof S.StoreError)) throw e; }
  }
  // 2) eligibility (fresh read: manifests, approvals and the bytes on disk)
  const eligible = []; const changed = []; const listed = new Set();
  for (const m of inReviewSetOf(productId, key)) {
    if (m.status !== 'in-review') continue; listed.add(m.id);
    const ap = m.approvalId ? M.getApproval(m.approvalId) : null;
    if (!m.approvalId || !ap || ap.status !== 'PENDING' || !approvalMatches(ap, productId, m)) continue;
    let ok = false; try { const { dir } = getPreview(productId, m.id); ok = sha256(readVerified(productId, m, dir)) === m.sha256; } catch { ok = false; }
    if (ok) eligible.push(m); else changed.push(m.id);
  }
  const eligIds = eligible.map((m) => m.id); const want = new Set(expect);
  const added = eligIds.filter((x) => !want.has(x)); const missing = expect.filter((x) => !eligIds.includes(x) && !changed.includes(x));
  const changedExp = changed.filter((x) => want.has(x));
  if (added.length || missing.length || changedExp.length) throw perr('SET_CHANGED', 'the design set changed since you opened it', { added: added.join(','), missing: missing.join(','), changed: changedExp.join(',') }, 409);
  // 3) one atomic decision
  const batchId = 'B-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex');
  const decision = verdict === 'approve' ? 'APPROVED' : 'REJECTED';
  const items = eligible.map((m) => ({ id: m.approvalId, decision, note: verdict === 'changes' ? 'Changes requested: ' + note : note, quote: note }));
  M.approvalDecideMany(items, by, { via: decidedVia, batchId });
  if (typeof _beforeWrite === 'function') _beforeWrite();
  // 4) manifests, under one lock
  const at = new Date().toISOString(); const manifests = []; const manifestPending = [];
  try {
    S.withProductLock(productId, () => {
      for (const m of eligible) {
        try { const next = writeReviewUnlocked(productId, m, { status: statusOfVerdict(verdict), review: { verdict, comment: note || null, at, via: decidedVia } }); if (next) manifests.push(next); else manifestPending.push(m.id); }
        catch { manifestPending.push(m.id); }
      }
    });
  } catch { for (const m of eligible) if (!manifests.some((x) => x.id === m.id) && !manifestPending.includes(m.id)) manifestPending.push(m.id); }
  // 5) one chain record + telemetry per picture
  for (const n of manifests) {
    try { S.appendRecord(productId, { type: 'preview.reviewed', writer: decidedVia === 'gui' ? 'dashboard' : 'cli', previewId: n.id, verdict, approvalId: n.approvalId, via: decidedVia, batchId }); } catch (e) { if (!(e instanceof S.StoreError)) throw e; }
    if (typeof emit === 'function') { try { emit(eventFor('preview.reviewed', n)); } catch { /* telemetry never blocks */ } }
  }
  return { batchId, verdict, decided: eligible.length, results: eligible.map((m) => ({ id: m.id, status: statusOfVerdict(verdict), manifestPending: manifestPending.includes(m.id) })), manifests, synced, manifestPending };
}

// Telemetry event bodies (type + meta) for the caller's emit(): preview.added {product,id,kind,screen,iteration,bytes}, preview.reviewed {id,verdict}.
export function eventFor(type, m) {
  if (type === 'preview.added') return { type, meta: { product: m.product, id: m.id, kind: m.kind, screen: clean(m.screen, 40), iteration: m.iteration, bytes: m.bytes, ...(m.artifact ? { artifact: m.artifact } : {}) } };
  return { type: 'preview.reviewed', meta: { id: m.id, verdict: m.review?.verdict } };
}

// ---------------------------------------------------------------- one-time tickets (in memory of the issuing process)
const tickets = new Map();
const purge = (now) => { for (const [k, v] of tickets) if (v.exp <= now) tickets.delete(k); };
export const _ticketCount = () => tickets.size;
// issueTicket(productId, previewId, theme) -> { ticket (64 hex = 32 random bytes), expiresAt, ttlMs, theme, previewId }
export function issueTicket(productId, previewId, theme = 'light', { now = Date.now() } = {}) {
  const { manifest } = getPreview(productId, previewId);
  if (!THEMES.includes(theme)) throw perr('INVALID_THEME', 'theme must be light or dark', {});
  if (!manifest.themes.includes(theme) && !(manifest.kind !== 'mockup-html' && THEMES.includes(theme))) throw perr('THEME_UNAVAILABLE', 'this preview has no such theme', { theme });
  purge(now); if (tickets.size >= MAX_TICKETS) throw perr('TOO_MANY_TICKETS', 'too many open tickets', {}, 429);
  const ticket = randomBytes(32).toString('hex');
  tickets.set(ticket, { productId, previewId, sha: manifest.sha256, theme, exp: now + TICKET_TTL_MS });
  return { ticket, expiresAt: new Date(now + TICKET_TTL_MS).toISOString(), ttlMs: TICKET_TTL_MS, theme, previewId };
}
function readVerified(productId, manifest, dir) {
  const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };
  const file = join(dir, manifest.file);
  if (!FILE_RE.test(manifest.file)) throw perr('INVALID_FILE', 'invalid file name in the manifest', {}, 409);
  for (const p of [previewsRoot(productId), dir, file]) { let st; try { st = lstatSync(p); } catch { throw perr('NOT_FOUND', 'preview file is missing', {}, 404); } if (st.isSymbolicLink()) throw perr('SYMLINK', 'a symlink in the preview store was refused', {}, 409); }
  const rf = real(file); const rp = real(S.productDir(productId));
  if (!rf || !rp || !isInside(rp, rf)) throw perr('OUTSIDE_STORE', 'the preview file is outside the product store', {}, 409);
  const pre = lstatSync(file); if (!pre.isFile()) throw perr('NOT_FILE', 'not a regular file', {}, 409); // a FIFO must never be opened
  const fd = openSync(file, FS.O_RDONLY | (FS.O_NOFOLLOW || 0) | (FS.O_NONBLOCK || 0)); // O_NOFOLLOW does not exist on Windows (the lstat checks above cover it there)
  try {
    const st = fstatSync(fd); if (!st.isFile()) throw perr('NOT_FILE', 'not a regular file', {}, 409);
    if (st.size > MAX_FILE_BYTES) throw perr('TOO_LARGE', 'file is too large', { max: MAX_FILE_BYTES }, 409);
    const buf = Buffer.alloc(st.size); let off = 0;
    while (off < st.size) { const r = readSync(fd, buf, off, st.size - off, off); if (r <= 0) break; off += r; }
    if (off !== st.size || fstatSync(fd).size !== st.size) throw perr('SHA_MISMATCH', 'the file changed while reading', {}, 409);
    return buf;
  } finally { closeSync(fd); }
}
// redeemTicket(ticket) -> { buf, contentType, manifest: { id, kind, status }, theme, sha256 }. SINGLE USE (a failed attempt consumes it too).
// Errors (PreviewError.code / .status): TICKET_INVALID 404 | TICKET_EXPIRED 410 | SHA_MISMATCH 409 | NOT_FOUND 404 | SYMLINK, OUTSIDE_STORE, TOO_LARGE 409.
export function redeemTicket(ticket, { now = Date.now() } = {}) {
  const key = typeof ticket === 'string' && /^[a-f0-9]{64}$/.test(ticket) ? ticket : null;
  const tk = key && tickets.get(key); if (key) tickets.delete(key);
  if (!tk) throw perr('TICKET_INVALID', 'unknown or already used ticket', {}, 404);
  if (tk.exp <= now) throw perr('TICKET_EXPIRED', 'the ticket expired', {}, 410);
  const { manifest, dir } = getPreview(tk.productId, tk.previewId);
  if (manifest.sha256 !== tk.sha) throw perr('SHA_MISMATCH', 'the preview changed after the ticket was issued', {}, 409);
  const buf = readVerified(tk.productId, manifest, dir);
  if (sha256(buf) !== tk.sha) throw perr('SHA_MISMATCH', 'the file does not match its recorded sha256', {}, 409);
  const out = renderPreview(manifest, buf, { theme: tk.theme });
  return { buf: out.buf, contentType: out.contentType, manifest: { id: manifest.id, kind: manifest.kind, status: manifest.status }, theme: tk.theme, sha256: tk.sha };
}
