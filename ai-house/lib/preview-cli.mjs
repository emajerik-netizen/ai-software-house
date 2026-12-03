// AI Software House - `house.mjs preview ...` (Extension 4, slice P1b). Dispatched from lib/factory-cli.mjs.
//   preview add <file> --product <id> --screen <s> --title "<t>" [--artifact concept|wireframe|mockup|tokens|brand] [--direction <slug>] [--note ..] [--supersedes p-NNN] [--theme light,dark] [--frames ..] [--review] [--claimed-by <agent>] [--set <slug>] [--set-label "<text>"]
//   preview list --product <id> [--status ..] [--json]        preview show <p-NNN> --product <id> [--json]
// Exit codes: 0 ok · 1 refused (sanitiser errors are listed with line + reason) or failed · 2 usage error.
// `preview add` is a mutating command: its last output line is `RECORD <recId> <nonce>` (attestation, plan 2.3). Texts: messages/preview.{en,sk}.json.
import { resolve } from 'node:path';
import { t, currentLanguage } from './i18n.mjs';
import * as S from './factory-store.mjs';
import * as P from './preview.mjs';

const SPEC = {
  add: { value: ['product', 'screen', 'title', 'note', 'supersedes', 'theme', 'frames', 'claimed-by', 'artifact', 'direction', 'set', 'set-label'], bool: ['review'] },
  list: { value: ['product', 'status'], bool: ['json'] },
  show: { value: ['product'], bool: ['json'] },
};
function parseArgs(tokens, spec) {
  const pos = []; const flags = {};
  for (let i = 0; i < tokens.length; i++) {
    const x = tokens[i];
    if (!x.startsWith('--')) { pos.push(x); continue; }
    const eq = x.indexOf('='); const name = eq > 0 ? x.slice(2, eq) : x.slice(2);
    if (spec.bool.includes(name)) { flags[name] = eq > 0 ? x.slice(eq + 1) !== 'false' : true; continue; }
    if (!spec.value.includes(name)) return { error: x.slice(0, 40) };
    if (eq > 0) flags[name] = x.slice(eq + 1); else { if (i + 1 >= tokens.length) return { error: x.slice(0, 40) }; flags[name] = tokens[++i]; }
  }
  return { pos, flags };
}

export async function previewCommand({ sub, rest = [], out, error, lang = currentLanguage(), projectKey } = {}) {
  const T = (k, v) => t(k, v, lang);
  const usage = (why) => { if (why) error(T('preview.usage.bad', { why })); error(T('preview.usage')); return 2; };
  try {
    if (!SPEC[sub]) return usage(sub ? T('preview.usage.unknown', { what: String(sub).slice(0, 30) }) : '');
    const p = parseArgs(rest, SPEC[sub]); if (p.error) return usage(T('preview.usage.option', { opt: p.error }));
    const { pos, flags } = p;
    if (!flags.product) return usage(T('preview.usage.product'));

    if (sub === 'add') {
      if (!pos[0]) return usage(T('preview.usage.file'));
      if (!flags.screen) return usage(T('preview.usage.screen'));
      if (!flags.title) return usage(T('preview.usage.title'));
      const r = P.previewAdd({ productId: flags.product, file: resolve(pos[0]), screen: flags.screen, title: flags.title, note: flags.note, supersedes: flags.supersedes,
        themes: flags.theme, frames: flags.frames, review: !!flags.review, claimedBy: flags['claimed-by'], artifact: flags.artifact, direction: flags.direction,
        set: flags.set, setLabel: flags['set-label'], session: process.env.CLAUDE_CODE_SESSION_ID });
      const m = r.manifest;
      out.push(`PREVIEW ${m.id}`);
      out.push(T('preview.add.ok', { id: m.id, product: m.product, title: m.title, screen: m.screen, iteration: m.iteration, bytes: m.bytes, kind: m.kind }));
      for (const w of r.warnings) out.push(T('preview.warn', { line: w.line, what: T('preview.pii.' + w.code) }));
      out.push(m.approvalId ? T('preview.add.review', { approval: m.approvalId }) : T('preview.add.draft'));
      try { // telemetry through the CLI's own emit path (like `progress`); never blocks the command
        const { emit } = await import('../hooks/lib.mjs'); const ev = P.eventFor('preview.added', m);
        emit({ ...ev, session_id: process.env.CLAUDE_CODE_SESSION_ID, project: projectKey ? projectKey(process.cwd()) : undefined, source: 'cli', quality: 'MEASURED' });
      } catch { /* silent */ }
      if (r.chainError) { error(T('preview.add.chainerr', { code: r.chainError })); return 0; }
      out.push(`RECORD ${r.recId} ${r.nonce}`);
      return 0;
    }
    if (sub === 'list') {
      if (flags.status && !P.STATUSES.includes(flags.status)) return usage(T('preview.usage.option', { opt: '--status ' + String(flags.status).slice(0, 20) }));
      const list = P.listPreviews(flags.product, { status: flags.status }).reverse(); // newest first
      if (flags.json) { out.push(JSON.stringify(list, null, 2)); return 0; }
      if (!list.length) { out.push(T('preview.list.none')); return 0; }
      out.push(T('preview.list.head', { n: list.length }));
      for (const m of list) out.push(T('preview.list.line', { id: m.id, status: m.status, screen: m.screen, iteration: m.iteration, kind: m.kind, title: m.title }));
      return 0;
    }
    if (!pos[0]) return usage(T('preview.usage.id'));
    const { manifest: m } = P.getPreview(flags.product, pos[0]);
    if (flags.json) { out.push(JSON.stringify(m, null, 2)); return 0; }
    out.push(T('preview.show.head', { id: m.id, title: m.title, status: m.status }));
    out.push(T('preview.show.where', { screen: m.screen, iteration: m.iteration, supersedes: m.supersedes ? ' (supersedes ' + m.supersedes + ')' : '', kind: m.kind, bytes: m.bytes }));
    out.push(T('preview.show.themes', { themes: m.themes.join(', '), frames: m.frames.join(', ') }));
    if (m.approvalId) out.push(T('preview.show.approval', { approval: m.approvalId }));
    out.push(T('preview.show.sha', { sha: m.sha256 }));
    return 0;
  } catch (e) {
    if (e instanceof P.PreviewError) {
      if (e.code === 'SANITIZER') {
        error(T('preview.refused', { n: e.errors?.length ?? e.vars.count }));
        for (const x of e.errors || []) { const k = 'preview.reject.' + x.code; const s = T(k, { detail: x.detail || '' }); error(T('preview.refused.line', { line: x.line, reason: s === k ? x.reason : s })); }
        return 1;
      }
      const k = 'preview.err.' + e.code; const s = T(k, e.vars); error(T('preview.err', { msg: s === k ? e.message : s })); return 1;
    }
    if (e instanceof S.StoreError) { const k = 'factory.err.' + e.code; const s = T(k, { ...e.vars }); error(T('factory.err', { msg: s === k ? e.message : s })); return 1; }
    if (e && e.code === 'INVALID') { error(T('preview.err', { msg: e.message })); return 1; }
    throw e;
  }
}
