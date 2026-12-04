// AI Software House - factory CLI (Extension 4, slice P1a). Called by an early dispatch in bin/house.mjs (before the event scan).
//   house.mjs product init|status|list|set|export|lock|archive      house.mjs approval record <id> APPROVED|REJECTED --via chat --quote "..."
//   house.mjs team plan --product <id>|--targets <t,..> --level L0-L4 [--ui] [--json]   (lib/team.mjs)
//   house.mjs env|exec|gate|readiness ...   slice P1c (lib/factory-exec-cli.mjs)     house.mjs preview ...   slice P1b (lib/preview-cli.mjs)
// Exit codes: 0 ok · 1 refused or failed (validation, not found, wrong approval, integrity) · 2 usage error or not yet available ·
//             3 `product status` only: the hash chain has a break (the output says where).
// Every mutating command ends with the line `RECORD <recId> <nonce>` (the nonce is for the hook's attestation, plan 2.3).
// Texts for the owner come from messages/factory.{en,sk}.json; machine-read lines (PRODUCT <id>, RECORD ..., key=value) stay English.
import { resolve } from 'node:path';
import { t, currentLanguage } from './i18n.mjs';
import * as S from './factory-store.mjs';
import * as M from './manage.mjs';

// command word -> slice that implements it. A later task removes its entry here and registers a handler in HANDLERS.
export const STUB_SLICES = {}; // every slice is filled in now (P1c: exec, env, gate, readiness -> lib/factory-exec-cli.mjs)
export const P1C_WORDS = ['env', 'exec', 'gate', 'readiness'];
export const FACTORY_WORDS = ['product', 'team', 'preview', 'design', 'visual', ...P1C_WORDS, ...Object.keys(STUB_SLICES)];
export const isFactoryCommand = (cmd, sub) => FACTORY_WORDS.includes(cmd) || (cmd === 'approval' && sub === 'record');

const PRODUCT_FLAGS = {
  init: { value: ['name', 'root', 'product-path', 'targets', 'divisions', 'level'], bool: ['ui', 'design-only'] },
  status: { value: [], bool: ['json'] },
  list: { value: [], bool: ['all', 'json'] },
  set: { value: [], bool: [] },
  export: { value: [], bool: [] },
  lock: { value: ['approval'], bool: ['standard'] },
  archive: { value: [], bool: [] },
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

export async function factoryCommand({ cmd, sub, rest = [], out, error, lang = currentLanguage(), projectKey } = {}) {
  const T = (k, v) => t(k, v, lang);
  const usage = (why) => { if (why) error(T('factory.usage.bad', { why })); error(T('factory.usage')); return 2; };
  const finish = (rec) => { if (rec) out.push(`RECORD ${rec.recId} ${rec.nonce}`); return 0; };
  try {
    if (P1C_WORDS.includes(cmd)) return (await import('./factory-exec-cli.mjs')).p1cCommand({ cmd, sub, rest, out, error, lang }); // slice P1c
    if (STUB_SLICES[cmd]) { error(T('factory.stub', { cmd, slice: STUB_SLICES[cmd] })); return 2; }
    if (cmd === 'preview') return (await import('./preview-cli.mjs')).previewCommand({ sub, rest, out, error, lang, projectKey }); // slice P1b; its texts live in messages/preview.*.json
    if (cmd === 'design') return (await import('./design-cli.mjs')).designCommand({ sub, rest, out, error, lang, projectKey }); // Extension 5 (E1-1); its texts live in messages/design.*.json
    if (cmd === 'visual') return (await import('./design-cli.mjs')).designCommand({ sub: 'visual', rest: [sub, ...rest].filter((x) => x !== undefined), out, error, lang, projectKey }); // Extension 5 phase V: `visual capture|diff|baseline-request` = `design visual ...`
    if (cmd === 'team') return (await import('./team.mjs')).teamCommand({ sub, rest, out, error, lang }); // `team plan` (task A2); its texts live in messages/models.*.json
    if (cmd === 'approval') return approvalRecord({ tokens: [sub, ...rest].slice(1), T, out, error, usage, finish });
    if (cmd !== 'product' || !PRODUCT_FLAGS[sub]) return usage(sub ? T('factory.usage.unknown', { what: String(sub).slice(0, 30) }) : '');
    const p = parseArgs(rest, PRODUCT_FLAGS[sub]);
    if (p.error) return usage(T('factory.usage.option', { opt: p.error }));
    const { pos, flags } = p;
    const need = (n) => { if (pos.length < n) { usage(T('factory.usage.arg')); return false; } return true; };

    if (sub === 'init') {
      if (!flags.name) return usage(T('factory.usage.name'));
      const root = resolve(flags.root || pos[0] || process.cwd());
      const r = S.productInit({ name: flags.name, root, productPath: flags['product-path'], projectKey: projectKey ? projectKey(root) : undefined, targets: flags.targets, divisions: flags.divisions, level: flags.level, ui: flags.ui, designOnly: flags['design-only'] });
      out.push(`PRODUCT ${r.product.id}`);
      out.push(T('factory.init.ok', { name: r.product.name, id: r.product.id, root: r.product.root }));
      for (const w of r.warnings) out.push(T('factory.init.dupname', { id: w.id, name: w.name }));
      return finish(r.record);
    }
    if (sub === 'list') {
      const list = S.listProducts({ includeArchived: !!flags.all });
      if (flags.json) { out.push(JSON.stringify(list, null, 2)); return 0; }
      if (!list.length) { out.push(T('factory.list.none')); return 0; }
      out.push(T('factory.list.head', { n: list.length }));
      for (const e of list) out.push(`  ${e.id}  ${e.name}${e.archived ? ' [archived]' : ''}  ${e.root}${e.productPath === '.' ? '' : ' :: ' + e.productPath}`);
      return 0;
    }
    if (!need(1)) return 2;
    const id = pos[0];
    if (sub === 'status') {
      const st = S.productStatus(id); const pr = st.product;
      if (flags.json) { out.push(JSON.stringify({ product: pr, integrity: st.integrity, gates: st.gates }, null, 2)); return st.integrity.ok || st.integrity.status === 'recovered' ? 0 : 3; }
      out.push(T('factory.status.head', { name: pr.name, id: pr.id, phase: pr.phase, status: pr.status, level: pr.level || '-' }));
      out.push(T('factory.status.where', { root: pr.root, path: pr.productPath }));
      out.push(T('factory.status.targets', { targets: pr.targets.join(', ') || '-', divisions: pr.divisions.join(', ') || '-', ui: pr.ui ? 'yes' : 'no' }));
      if (pr.designOnly) out.push(T('factory.status.designonly', { on: 'yes' }));
      out.push(pr.commandsLocked ? T('factory.status.locked', { n: Object.keys(pr.commandsLocked).length, via: pr.lockedBy?.via || '?' }) : pr.commandsProposed ? T('factory.status.proposed', { n: Object.keys(pr.commandsProposed).length }) : T('factory.status.nocommands'));
      out.push(T('factory.status.gates', { n: Object.keys(st.gates).length }));
      const i = st.integrity;
      if (i.status === 'ok') out.push(T('factory.status.integrity.ok', { n: i.total }));
      else if (i.status === 'recovered') out.push(T('factory.status.integrity.recovered', { rec: i.brokenAt?.recId || '?' }));
      else if (i.status === 'truncated') out.push(T('factory.status.integrity.truncated', { n: i.total }));
      else out.push(T('factory.status.integrity.broken', { rec: i.brokenAt?.recId || ('#' + i.brokenAt?.index), n: i.total - i.validCount }));
      return i.status === 'broken' || i.status === 'truncated' ? 3 : 0;
    }
    if (sub === 'set') {
      const patch = {};
      for (const tok of pos.slice(1)) { const eq = tok.indexOf('='); if (eq < 1) return usage(T('factory.usage.keyval')); patch[tok.slice(0, eq)] = tok.slice(eq + 1); }
      if (!Object.keys(patch).length) return usage(T('factory.usage.keyval'));
      const r = S.updateProduct(id, patch);
      out.push(T('factory.set.ok', { id, fields: Object.keys(patch).join(', ') }));
      if (r.lockCleared) out.push(T('factory.set.lockcleared'));
      return finish(r.record);
    }
    if (sub === 'export') {
      const r = S.exportSummary(id); const rec = S.recordEvent(id, 'product.exported', { dir: r.dir });
      out.push(T('factory.export.ok', { dir: r.dir }));
      return finish(rec);
    }
    if (sub === 'archive') {
      const r = S.archiveProduct(id);
      out.push(T('factory.archive.ok', { id }));
      return finish(r.record);
    }
    if (sub === 'lock') {
      if (flags.standard) { // re-lock without a new approval: only when every command is profile-standard and the approved plan is unchanged (plan 3.1 step 4)
        if (flags.approval) return usage(T('factory.usage.standardonly'));
        const bd = (await import('./exec-runner.mjs')).currentBuildDef(S.requireProduct(id));
        if (!bd.hash) return usage(T('factory.usage.nobuilddef'));
        const r = S.relockStandard(id, { hash: bd.hash, files: bd.files });
        out.push(T('factory.relock.ok', { id, n: Object.keys(r.product.commandsLocked).length, files: bd.files.length }));
        return finish(r.record);
      }
      if (!flags.approval) return usage(T('factory.usage.approval'));
      const r = S.lockCommands(id, M.getApproval(flags.approval));
      M.approvalMarkConsumed(flags.approval, id); // single use: the same approval cannot lock again
      const bd = (await import('./exec-runner.mjs')).currentBuildDef(r.product); // plan 3.1 step 5: the build-definition files are part of what is locked
      if (bd.hash) S.setBuildDef(id, { hash: bd.hash, files: bd.files });
      out.push(T('factory.lock.ok', { id, n: Object.keys(r.product.commandsLocked).length, via: r.product.lockedBy.via }));
      return finish(r.record);
    }
    return usage();
  } catch (e) {
    if (e instanceof S.StoreError) { const k = 'factory.err.' + e.code; const vars = { ...e.vars }; if (vars.reason) vars.reasonText = T('factory.reason.' + vars.reason); const s = T(k, vars); error(T('factory.err', { msg: s === k ? e.message : s })); return 1; }
    if (e && e.code === 'INVALID') { error(T('factory.err', { msg: e.message })); return 1; } // manage.mjs validation (already translated)
    throw e;
  }
}

function approvalRecord({ tokens, T, out, error, usage, finish }) {
  const p = parseArgs(tokens, { value: ['via', 'quote'], bool: [] });
  if (p.error) return usage(T('factory.usage.option', { opt: p.error }));
  const [id, decision] = p.pos;
  if (!id || !['APPROVED', 'REJECTED'].includes(decision)) return usage(T('factory.usage.record'));
  if (p.flags.via !== 'chat') return usage(T('factory.usage.via'));
  if (!p.flags.quote || !p.flags.quote.trim()) return usage(T('factory.usage.quote'));
  const r = M.approvalRecordChat(id, decision, p.flags.quote);
  out.push(T('factory.approval.ok', { id, decision, kind: r.approval.kind }));
  const pid = r.approval.subject?.productId; // the same event goes into the product's chain, under the same record id
  if (pid && S.getProduct(pid)) {
    try { S.appendRecord(pid, { type: 'approval.recorded', writer: 'cli', approvalId: id, kind: r.approval.kind, decision, via: 'chat' }, { recId: r.recId, nonce: r.nonce }); }
    catch (e) { if (!(e instanceof S.StoreError)) throw e; error(T('factory.approval.partial', { id, code: e.code })); return 1; } // the decision is saved; only the chain record is missing
  }
  return finish({ recId: r.recId, nonce: r.nonce });
}
