// AI Software House - log redaction (Extension 4, slice P1c, plan 3.4). Pure, no dependencies.
// redactLog(text)        : whole text at once.
// new LogRedactor()      : streaming. write(chunk) returns the redacted COMPLETE lines; a partial last line is held back until its newline
//                          arrives (so a secret split across two chunks is still caught); end() flushes the rest. Multi-line PEM blocks
//                          are replaced as a whole, also across chunks. A line longer than MAX_LINE is cut and redacted as it is.
// Pattern-based accident protection, not a guarantee: a secret in an unknown format is not recognised (the plan says so; the owner opens the log himself).
// Byte chunks are decoded with a StringDecoder, so a multibyte character split across two chunks never turns into replacement characters.
import { StringDecoder } from 'node:string_decoder';
export const MAX_LINE = 64 * 1024;
const HIDDEN = '[hidden]';
const V = '(?:"[^"]*"|\'[^\']*\'|\\S+)'; // a value: double-quoted, single-quoted (may contain spaces) or one word

// order matters: the more specific patterns first
const PATTERNS = [
  /AKIA[0-9A-Z]{16}/g, /ASIA[0-9A-Z]{16}/g,                                       // AWS access key ids
  /sk-[A-Za-z0-9_-]{16,}/g, /sbp_[A-Za-z0-9]{20,}/g, /gh[pousr]_[A-Za-z0-9]{20,}/g, /github[_]pat[_][A-Za-z0-9_]{20,}/g, /glpat-[A-Za-z0-9_-]{20,}/g,
  /npm_[A-Za-z0-9]{20,}/g, /xox[bpaors]-[A-Za-z0-9-]{10,}/g, /AIza[0-9A-Za-z_-]{30,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,               // JWT
  /Authorization\s*[:=]\s*(?:Bearer|Basic|Token)\s+\S+/gi, /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
  /AccountKey\s*=\s*[^;\s]+/gi, /SharedAccessSignature\s*=\s*\S+/gi, /\bsig=[A-Za-z0-9%+/=_-]{8,}/g,   // Azure
  /(?:^|\s)-P[\w.-]*(?:password|passwd|secret|token|key)[\w.-]*=(?:"[^"]*"|'[^']*'|\S*)/gi,           // gradle -Pandroid.injected.signing.store.password=...
  /"(?:password|passwd|pwd|secret|token|api[_-]?key|client[_-]?secret|access[_-]?key|authorization|[A-Za-z0-9_.-]*(?:_KEY|_SECRET|_TOKEN|_PASSWORD|_PASSWD))"\s*:\s*(?:"(?:[^"\\]|\\.)*"|[^,}\s]+)/gi, // JSON: "password": "x"
  /(?:^|\s)-D[\w.-]*(?:password|passwd|secret|token|key)[\w.-]*=(?:"[^"]*"|'[^']*'|\S*)/gi,                  // java -Dpassword=x
  new RegExp('--(?:password|passwd|token|secret|api-key|client-secret)(?:=|\\s+)' + V, 'gi'),
  new RegExp('\\b(?:store|key)Password\\s*[=:]\\s*' + V, 'gi'), /\b(?:store|key)Password\s+(?:"[^"]*"|'[^']*')/gi,   // key=value and the Groovy form: storePassword "x"
  /(?:^|[\s/:])_?auth(?:Token)?\s*=\s*\S+/gi,                                       // npm: //registry/:_authToken=...
  new RegExp('\\b[A-Za-z0-9_.-]*(?:_KEY|_SECRET|_TOKEN|_PASSWORD|_PASSWD)\\s*=\\s*' + V, 'g'), // FOO_KEY=..., MY_TOKEN=...
  new RegExp('\\b(?:password|passwd|pwd|secret|token|api[_-]?key|client[_-]?secret|access[_-]?key)\\s*[=:]\\s*' + V, 'gi'),
  /(?:Server|Data Source)=[^;]+;[^\s]*/gi,                                         // connection strings
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,                               // e-mails (personal data)
];
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE|PGP PRIVATE KEY BLOCK)[A-Z0-9 ]*-----/;
const PEM_END = /-----END [A-Z0-9 ]*-----/;

export function redactLine(line) {
  let s = String(line);
  for (const re of PATTERNS) { re.lastIndex = 0; s = s.replace(re, (m) => (m.startsWith(' ') || m.startsWith('\t') ? m[0] + HIDDEN : HIDDEN)); }
  return s;
}

export class LogRedactor {
  constructor() { this.buf = ''; this.inPem = false; this.dec = new StringDecoder('utf8'); }
  _line(line) {
    if (this.inPem) { if (PEM_END.test(line)) this.inPem = false; return null; } // the PEM marker has already been emitted
    const b = PEM_BEGIN.exec(line);
    if (b) { const rest = line.slice(b.index + b[0].length); this.inPem = !PEM_END.test(rest); return redactLine(line.slice(0, b.index)) + '[hidden: key block]'; }
    return redactLine(line);
  }
  _drain(final) {
    const out = [];
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      let line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
      const cr = line.endsWith('\r'); if (cr) line = line.slice(0, -1);
      const r = this._line(line); if (r !== null) out.push(r + (cr ? '\r' : ''));
    }
    if (this.buf.length > MAX_LINE) { const r = this._line(this.buf.slice(0, MAX_LINE)); this.buf = this.buf.slice(MAX_LINE); if (r !== null) out.push(r); }
    if (final && this.buf) { const r = this._line(this.buf); this.buf = ''; if (r !== null) out.push(r); return out.length ? out.join('\n') : ''; }
    return out.length ? out.join('\n') + '\n' : '';
  }
  write(chunk) { this.buf += typeof chunk === 'string' ? chunk : this.dec.write(chunk); return this._drain(false); }
  end() { this.buf += this.dec.end(); return this._drain(true); }
}
export function redactLog(text) { const r = new LogRedactor(); return r.write(String(text)) + r.end(); }
// argv / note: one value at a time
export const redactArgv = (argv) => (Array.isArray(argv) ? redactArgvList(argv) : []);
function redactArgvList(argv) {
  const out = []; let hideNext = false;
  for (const a of argv) {
    const s = String(a);
    if (hideNext) { out.push(HIDDEN); hideNext = false; continue; }
    if (/^--?(?:password|passwd|token|secret|api-key|client-secret|storepass|keypass)$/i.test(s)) { out.push(s); hideNext = true; continue; }
    out.push(redactLine(s).slice(0, 1000));
  }
  return out;
}
export const redactNote = (s, max = 500) => redactLine(String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ')).trim().slice(0, max);
