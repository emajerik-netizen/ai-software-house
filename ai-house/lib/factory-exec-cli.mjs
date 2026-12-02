// AI Software House - CLI of slice P1c: exec | env | gate | readiness (called by factory-cli.mjs). Texts: messages/factory.{en,sk}.json (namespace factory).
//   house.mjs exec run --product <id> [--gate <g>] [--timeout <whole minutes, 1-180>] [--claimed-by <agent>] [-- <argv...>]      foreground (primary): the agent runs it with the Bash tool's run_in_background
//   house.mjs exec run prints `RECORD <id> <nonce>` at the START too (the hook can attest a run that is killed early)
//   house.mjs exec start ... | exec status <runId> --product <id> | exec wait <runId> --product <id> [--max <s>]   detached fallback
//   house.mjs exec checksums --product <id>                                                                    SHA-256 of the latest package artifacts
//   house.mjs env [--product <id>] [--all] [--json] | gate set|list ... | readiness --product <id> [--json]
// Exit codes: 0 ok / PASS · 1 refused, FAIL, or (readiness) not ready for handover · 2 usage · 3 chain break (readiness shows it, exit 1) · 4 `exec status|wait`: still running.
// Machine-read lines stay English: RUN <id>, STATE <s>, VERDICT <v> [reason], LOG <path>, RECORD <recId> <nonce>.
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import * as S from './factory-store.mjs';
import * as F from './factory.mjs';
import * as X from './exec-runner.mjs';
import { computeRev } from './rev.mjs';
import { probeEnvironment, probesFor } from './env-probe.mjs';
import { t as tr } from './i18n.mjs';

const HOUSE = fileURLToPath(new URL('../bin/house.mjs', import.meta.url));
const SPECS = {
  'exec run': { value: ['product', 'gate', 'timeout', 'claimed-by'], bool: [] }, 'exec start': { value: ['product', 'gate', 'timeout', 'claimed-by'], bool: [] },
  'exec status': { value: ['product'], bool: [] }, 'exec wait': { value: ['product', 'max'], bool: [] }, 'exec checksums': { value: ['product', 'claimed-by'], bool: [] }, 'exec _runner': { value: [], bool: [] },
  env: { value: ['product'], bool: ['all', 'json', 'no-record'] },
  'gate set': { value: ['product', 'type', 'note', 'reason', 'ref', 'claimed-by'], bool: [] }, 'gate list': { value: ['product'], bool: ['json'] },
  readiness: { value: ['product'], bool: ['json'] },
};
function parseArgs(tokens, spec) {
  const pos = []; const flags = {};
  for (let i = 0; i < tokens.length; i++) {
    const x = tokens[i];
    if (!x.startsWith('--') || x === '--') { pos.push(x); continue; }
    const eq = x.indexOf('='); const name = eq > 0 ? x.slice(2, eq) : x.slice(2);
    if (spec.bool.includes(name)) { flags[name] = eq > 0 ? x.slice(eq + 1) !== 'false' : true; continue; }
    if (!spec.value.includes(name)) return { error: x.slice(0, 40) };
    if (eq > 0) flags[name] = x.slice(eq + 1); else { if (i + 1 >= tokens.length) return { error: x.slice(0, 40) }; flags[name] = tokens[++i]; }
  }
  return { pos, flags };
}
const whyKeyed = (T, r, vars = {}) => { if (!r) return ''; const k = 'factory.why.' + r; const s = T(k, { detail: '', ...vars }); return s === k ? r : s; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const revOf = (product) => computeRev({ root: product.root, productPath: product.productPath, revExclude: S.revExcludeOf(product) });

export async function p1cCommand({ cmd, sub, rest = [], out, error, lang, outNow = (line) => process.stdout.write(line + '\n') } = {}) {
  const language = lang;
  const T = (k, v) => tr(k, v, language);
  const usage = (why, key = 'factory.usage.p1c') => { if (why) error(T('factory.usage.bad', { why })); error(T(key)); return 2; };
  const whyText = (r, vars) => whyKeyed(T, r, vars);
  const finish = (rec) => { if (rec) out.push(`RECORD ${rec.recId} ${rec.nonce}`); return 0; };
  try {
    // ---- command words: "exec <sub>", "gate <sub>", "env", "readiness"
    let key = cmd; let tokens = rest;
    if (cmd === 'exec' || cmd === 'gate') { if (!SPECS[cmd + ' ' + sub]) return usage(sub ? T('factory.usage.unknown', { what: String(sub).slice(0, 30) }) : ''); key = cmd + ' ' + sub; }
    else tokens = sub === undefined ? rest : [sub, ...rest];
    // exec run|start: everything after the first "--" is the argv (never parsed as options)
    let argv = null;
    if (key === 'exec run' || key === 'exec start') { const i = tokens.indexOf('--'); if (i >= 0) { argv = tokens.slice(i + 1); tokens = tokens.slice(0, i); } }
    const p = parseArgs(tokens, SPECS[key]); if (p.error) return usage(T('factory.usage.option', { opt: p.error }));
    const { pos, flags } = p;
    if (key === 'exec _runner') { // hidden: the detached runner started by `exec start`
      const [pid, runId] = pos; const raw = X.readRun(pid, runId);
      if (!raw || raw.state === 'done') return 1;
      let job; try { job = X.verifiedJob(raw, S.requireProduct(pid)); } catch (e) { if (e instanceof S.StoreError) return 1; throw e; } // the job file is only a transport (S-F7)
      await X.executeRun(job, { installSignals: true, detached: true }); return 0;
    }
    if (!flags.product) return usage(T('factory.usage.product'));
    const product = S.requireProduct(flags.product);

    if (key === 'exec run' || key === 'exec start') {
      const job = X.prepareRun(product, { gate: flags.gate, argv, timeoutMin: flags.timeout, claimedBy: flags['claimed-by'] });
      if (key === 'exec start') {
        X.startDetached(job, { housePath: HOUSE });
        S.emitEvent('exec.started', { gate: job.gate, evidenceType: job.evidenceType, detached: true });
        out.push(`RUN ${job.runId}`); out.push(T('factory.exec.started', { id: job.runId, gate: job.gate }));
        return finish({ recId: job.runId, nonce: job.nonce });
      }
      out.push(`RUN ${job.runId}`); out.push(`GATE ${job.gate} EVIDENCE ${job.evidenceType}`);
      if (job.evidenceType === 'adhoc') out.push(T(job.gate === 'adhoc' ? 'factory.exec.adhoc' : 'factory.exec.adhoc.notlocked', { gate: job.gate }));
      outNow(`RECORD ${job.runId} ${job.nonce}`); // early: the hook can attest this run even if it is killed before the end
      const r = await X.executeRun(job, { installSignals: true });
      out.push(`VERDICT ${r.verdict}${r.reason ? ' ' + r.reason : ''}`);
      out.push(`EXIT ${r.exitCode == null ? '-' : r.exitCode} DURATION ${Math.round(r.fields.durationMs / 100) / 10}s`);
      out.push(`LOG ${join(S.productDir(product.id), r.fields.logRef.path)}`);
      if (r.fields.testCount != null) out.push(`TESTS ${r.fields.testCount}`);
      for (const a of r.fields.artifacts || []) out.push(`ARTIFACT ${a.path} ${a.sha256} ${a.bytes}${a.producedThisRun ? '' : ' (existing, not rebuilt)'}`);
      for (const w of r.fields.warnings || []) out.push(T('factory.exec.warn.' + w));
      if (r.fields.staleDuringRun) out.push(T('factory.exec.staleduring'));
      if (r.reason) out.push(whyText(r.reason, { detail: r.fields.detail || '' }));
      const tail = r.tail.split('\n').slice(-30).filter((l) => l.trim() !== ''); if (tail.length) { out.push(T('factory.exec.tail', { n: tail.length })); for (const l of tail) out.push('  | ' + l.slice(0, 300)); }
      finish(r.record ? { recId: job.runId, nonce: job.nonce } : null);
      return r.verdict === 'PASS' ? 0 : 1;
    }
    if (key === 'exec status' || key === 'exec wait') {
      const runId = pos[0]; if (!runId) return usage(T('factory.usage.runid'));
      const max = key === 'exec wait' ? Math.min(Math.max(Number(flags.max ?? 100) || 100, 1), 600) : 0; const t0 = Date.now();
      for (;;) {
        const st = X.runStatus(product.id, runId);
        if (st.state === 'unknown') { error(T('factory.err.EXEC_BAD_RUN')); return 1; }
        if (st.state === 'done' || Date.now() - t0 >= max * 1000) {
          out.push(`RUN ${runId}`); out.push(`STATE ${st.state}${st.verdict ? ' ' + st.verdict : ''}${st.reason ? ' ' + st.reason : ''}`);
          if (st.state === 'done') return st.verdict === 'PASS' ? 0 : 1;
          out.push(T('factory.exec.stillrunning', { id: runId })); return 4;
        }
        await sleep(1000);
      }
    }
    if (key === 'exec checksums') {
      const r = X.runChecksums(product, { claimedBy: flags['claimed-by'] });
      out.push(`VERDICT ${r.verdict}${r.reason ? ' ' + r.reason : ''}`); for (const a of r.artifacts) out.push(`ARTIFACT ${a.path} ${a.sha256} ${a.bytes}`);
      out.push(`LOG ${join(S.productDir(product.id), r.file)}`); finish(r); return r.verdict === 'PASS' ? 0 : 1;
    }

    if (key === 'env') {
      const ids = S.productDivisionIds(product); const root = product.productPath === '.' ? product.root : join(product.root, ...product.productPath.split('/'));
      const probe = probeEnvironment({ divisionIds: ids, ids: flags.all ? probesFor(ids, { all: true }) : undefined, productRoot: root, lang: language });
      let rec = null;
      if (!probe.results.length) { probe.ok = false; probe.reason = 'no-probes-for-target'; } // nothing to probe = no evidence (never PASS)
      S.emitEvent('env.probed', { host: probe.host, ok: probe.ok, missing: probe.missing.map((m) => m.id) });
      if (!flags['no-record']) { // environment.json (the probe result) + the auto-set `environment` gate
        S.writeAtomic(join(S.productDir(product.id), 'environment.json'), { schema: 1, productId: product.id, host: probe.host, results: probe.results, missing: probe.missing, ok: probe.ok });
        rec = F.recordEnvironment(product.id, probe, { claimedBy: undefined });
      }
      if (flags.json) { out.push(JSON.stringify({ host: probe.host, ok: probe.ok, results: probe.results, missing: probe.missing }, null, 2)); finish(rec); return probe.ok ? 0 : 1; }
      out.push(T('factory.env.head', { host: probe.host, n: probe.results.length }));
      for (const r of probe.results) out.push(r.found ? `  OK       ${r.id}  ${r.version || ''}  ${r.path}` : `  ${r.required ? 'MISSING ' : 'absent  '}${r.id}  (${r.reason})`);
      if (!ids.length) out.push(T('factory.env.nodivision'));
      if (!probe.results.length) out.push(T('factory.env.noprobes'));
      for (const m of probe.missing) { out.push(T('factory.env.hint', { label: m.label, source: m.hint.source || '-', version: m.hint.version, size: m.hint.size })); if (m.hint.command) out.push(T('factory.env.hint.cmd', { cmd: m.hint.command })); }
      out.push(probe.ok ? T('factory.env.ok') : probe.results.length ? T('factory.env.blocked', { n: probe.missing.length }) : T('factory.env.blocked.noprobes'));
      finish(rec); return probe.ok ? 0 : 1;
    }

    if (key === 'gate set') {
      const [gate, verdict] = pos; if (!gate || !verdict) return usage(T('factory.usage.gateset'));
      const r = F.gateSet(product.id, { gate, verdict: String(verdict).toUpperCase(), type: flags.type, note: flags.note, reason: flags.reason, ref: flags.ref, claimedBy: flags['claimed-by'] });
      out.push(T('factory.gate.ok', { gate, verdict: String(verdict).toUpperCase(), type: flags.type || 'none' }));
      return finish(r);
    }
    if (key === 'gate list') {
      const st = S.productStatus(product.id); const pc = S.planContext(product); const level = pc.level;
      const rows = Object.keys(S.loadGates().gates).map((g) => { const ap = level ? S.gateApplicability(g, level, { ui: pc.ui, authDataPii: pc.authDataPii }) : { state: '?' }; const r = st.gates[g]; return { gate: g, state: ap.state, reason: ap.reason || null, verdict: r?.verdict || null, evidenceType: r?.evidenceType || null, writer: r?.writer || null, recId: r?.recId || null, ts: r?.ts || null }; });
      if (flags.json) { out.push(JSON.stringify(rows, null, 2)); return 0; }
      for (const r of rows) out.push(`  ${r.gate.padEnd(14)} ${String(r.state).padEnd(10)} ${r.verdict ? `${r.verdict} (${r.evidenceType}, ${r.recId})` : (r.reason ? '- ' + r.reason : '-')}`);
      return 0;
    }
    if (key === 'readiness') {
      const M = await import('./manage.mjs');
      let previews = []; try { previews = (await import('./preview.mjs')).listPreviews(product.id); } catch { /* no previews */ }
      const { records } = S.readRecords(product.id); const v = S.verifyChain(product.id);
      const rv = revOf(product); const rev = rv.rev;
      const result = F.readiness({ product, integrity: { status: v.status, brokenAt: v.brokenAt }, records, approvals: M.manual().approvals, previews, attestations: F.readAttestations({ recIds: F.attestationIdsOf(records) }), rev, revMode: rv.mode, fileChecks: F.fileChecksFor(product, F.fileRefsOf(records)), openIssues: null });
      try { S.writeAtomic(join(S.productDir(product.id), 'readiness.json'), { generatedAt: new Date().toISOString(), ...result }); } catch { /* the output below is still correct */ }
      if (flags.json) { out.push(JSON.stringify(result, null, 2)); return result.deliveryReady ? 0 : 1; }
      if (result.status === 'BLOCKED') { out.push(T('factory.readiness.blocked.' + result.blockedBy)); return 1; }
      out.push(T('factory.readiness.head', { name: product.name, id: product.id, level: result.level, score: result.score ?? '-' }));
      out.push((result.codeVerified ? 'YES ' : 'NO  ') + T('factory.readiness.label.code'));
      out.push((result.deliveryReady ? 'YES ' : 'NO  ') + T('factory.readiness.label.delivery'));
      for (const g of result.gates) out.push(`  ${g.gate.padEnd(14)} ${g.status.padEnd(10)} ${g.state === 'na' ? '' : (g.s * 100 + '%').padEnd(5)} ${whyText(g.reason, { detail: g.detail || '' })}${g.detail ? ' (' + g.detail + ')' : ''}${g.warnings && g.warnings.length ? '  [' + g.warnings.map((w) => whyText('warn-' + w)).join('; ') + ']' : ''}`);
      if (result.integrity.status !== 'ok') out.push(T('factory.readiness.integrity', { status: result.integrity.status, rec: result.integrity.brokenAt?.recId || '?' }));
      for (const n of result.notes) out.push(T('factory.readiness.note.' + n));
      if (!result.deliveryReady) out.push(T(result.codeVerified ? 'factory.readiness.notdelivery' : 'factory.readiness.notcode'));
      return result.deliveryReady ? 0 : 1;
    }
    return usage();
  } catch (e) {
    if (e instanceof S.StoreError) { const k = 'factory.err.' + e.code; const s = tr(k, { ...e.vars }, language); error(T('factory.err', { msg: s === k ? e.message : s })); return 1; }
    throw e;
  }
}
