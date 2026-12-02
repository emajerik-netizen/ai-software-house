// AI Software House - `house.mjs design ...` (Extension 5, slice E1-1). Dispatched from lib/factory-cli.mjs. Texts: messages/design.{en,sk}.json.
//   design init --product <id> [--platforms ..] [--profile ..] [--threshold N] [--system-path <rel>] [--screens]
//   design finding add|resolve|list      design assess      design check tokens|inventory|a11y-static      design handoff <screen>
//   design status|score --product <id> [--json]
// Exit codes: 0 ok (a check with only passes / NOT RUN items, a derived status) · 1 refused (writer matrix, validation, evidence) or a check/handoff that FAILED ·
//             2 usage error, or a browser check that arrives with phase V · 3 `status|score` only: the hash chain has a break.
// Every mutating command ends with `RECORD <recId> <nonce>` (attestation by the hook, plan 2.3). Machine-read lines (FINDING <id>, PHASE <p>) stay English.
import { t, currentLanguage } from './i18n.mjs';
import * as S from './factory-store.mjs';
import * as D from './design.mjs';
import * as SC from './design-score.mjs';

const SPEC = {
  init: { value: ['product', 'platforms', 'profile', 'threshold', 'system-path', 'claimed-by'], bool: ['screens', 'json'] },
  'finding add': { value: ['product', 'kind', 'severity', 'category', 'screen', 'preview', 'rec', 'file', 'text', 'claimed-by'], bool: [] },
  'finding resolve': { value: ['product', 'preview', 'rec', 'file', 'note', 'claimed-by'], bool: [] },
  'finding list': { value: ['product'], bool: ['open', 'json'] },
  assess: { value: ['product', 'claimed-by', 'mode', 'ratings', 'note', 'model', 'vision', 'verdict', 'direction'], bool: [] },
  check: { value: ['product', 'file', 'pairs'], bool: ['json'] },
  handoff: { value: ['product', 'screen'], bool: ['json'] },
  status: { value: ['product'], bool: ['json'] },
  score: { value: ['product'], bool: ['json'] },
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
const BROWSER_CHECKS = ['a11y', 'visual', 'responsive', 'interaction'];
const pct = (v) => (v === null || v === undefined ? '-' : String(v));

export async function designCommand({ sub, rest = [], out, error, lang = currentLanguage() } = {}) {
  const T = (k, v) => t(k, v, lang);
  const usage = (why) => { if (why) error(T('design.usage.bad', { why })); error(T('design.usage')); return 2; };
  const finish = (rec) => { out.push(`RECORD ${rec.recId} ${rec.nonce}`); return 0; };
  try {
    let key = sub; let tokens = rest;
    if (sub === 'finding') { const a = rest[0]; if (!['add', 'resolve', 'list'].includes(a)) return usage(T('design.usage.finding')); key = 'finding ' + a; tokens = rest.slice(1); }
    if (!SPEC[key]) return usage(sub ? T('design.usage.unknown', { what: String(sub).slice(0, 30) }) : '');
    const p = parseArgs(tokens, SPEC[key]); if (p.error) return usage(T('design.usage.option', { opt: p.error }));
    const { pos, flags } = p;
    if (!flags.product) return usage(T('design.usage.product'));
    const id = flags.product;

    if (key === 'init') {
      const r = D.designInit(id, { platforms: flags.platforms, profile: flags.profile, threshold: flags.threshold, systemPath: flags['system-path'], screens: !!flags.screens, claimedBy: flags['claimed-by'] });
      const pr = S.requireProduct(id);
      out.push(T('design.init.ok', { name: pr.name, id, platforms: r.design.platforms.join(', '), profile: r.design.dqsProfile, threshold: r.design.threshold }));
      out.push(r.created.length ? T('design.init.created', { files: r.created.join(', ') }) : T('design.init.exists'));
      if (r.changed) out.push(T('design.init.change', { platforms: r.requested.platforms.join(', '), profile: r.requested.dqsProfile, threshold: r.requested.threshold }));
      if (!r.ui) out.push(T('design.init.notui', { id }));
      return finish(r);
    }
    if (key === 'finding add') {
      const refs = ['preview', 'rec', 'file'].filter((k) => flags[k]); if (refs.length !== 1) return usage(T('design.usage.evidence'));
      const r = D.findingAdd(id, { kind: flags.kind, severity: flags.severity, category: flags.category, screen: flags.screen, evidence: flags[refs[0]], text: flags.text, claimedBy: flags['claimed-by'] });
      out.push(`FINDING ${r.findingId}`);
      out.push(T('design.finding.ok', { id: r.findingId, severity: flags.severity, category: flags.category, screen: flags.screen }));
      return finish(r);
    }
    if (key === 'finding resolve') {
      if (!pos[0]) return usage(T('design.usage.findingid'));
      const refs = ['preview', 'rec', 'file'].filter((k) => flags[k]); if (refs.length !== 1) return usage(T('design.usage.evidence'));
      const r = D.findingResolve(id, pos[0], { evidence: flags[refs[0]], note: flags.note, claimedBy: flags['claimed-by'] });
      out.push(T('design.resolve.ok', { id: r.findingId }));
      return finish(r);
    }
    if (key === 'finding list') {
      const rows = D.findingList(id, { open: !!flags.open });
      if (flags.json) { out.push(JSON.stringify(rows, null, 2)); return 0; }
      if (!rows.length) { out.push(T('design.finding.none')); return 0; }
      out.push(T('design.finding.head', { n: rows.length }));
      for (const f of rows) out.push(T('design.finding.line', { id: f.findingId, state: f.open ? 'open' : 'resolved', severity: f.severity, category: f.category, screen: f.screen, text: f.text.slice(0, 80) }));
      return 0;
    }
    if (key === 'assess') {
      const r = D.assess(id, { mode: flags.mode, ratings: flags.ratings, note: flags.note, claimedBy: flags['claimed-by'], model: flags.model, vision: flags.vision, verdict: flags.verdict, direction: flags.direction });
      out.push(T('design.assess.ok', { mode: r.mode, id, categories: r.categories.join(', ') || '-', vision: String(r.vision) }));
      if (r.vision !== true && r.mode === 'assessment') out.push(T('design.assess.novision'));
      return finish(r);
    }
    if (key === 'check') {
      const what = pos[0];
      if (BROWSER_CHECKS.includes(what)) { error(T('design.phasev')); return 2; }
      if (!['tokens', 'inventory', 'a11y-static'].includes(what)) return usage(T('design.usage.check'));
      let r; let failed;
      if (what === 'tokens') r = D.checkTokens(id, { file: flags.file, pairs: flags.pairs });
      else if (what === 'inventory') r = D.checkInventory(id, { file: flags.file });
      else r = D.checkA11yStatic(id, { file: flags.file, pairs: flags.pairs });
      failed = r.checks.some((c) => c.status === 'fail');
      if (flags.json) out.push(JSON.stringify({ check: what, adhoc: !!r.adhoc, checks: r.checks, ...(r.analysis ? { literals: r.analysis.literals.slice(0, 50), unknown: r.analysis.unknown.slice(0, 50), tokenFiles: r.analysis.tokenFiles } : {}), ...(r.contrast ? { contrast: r.contrast.rows } : {}), ...(r.res ? { inventory: { screens: r.res.screens, gaps: r.res.gaps, summary: r.res.summary } } : {}), recId: r.recId }, null, 2));
      else {
        const sm = { passed: r.checks.filter((c) => c.status === 'pass').length, failed: r.checks.filter((c) => c.status === 'fail').length, notRun: r.checks.filter((c) => c.status === 'notrun').length, na: r.checks.filter((c) => c.status === 'na').length };
        out.push(T('design.check.head', { name: what, ...sm }));
        if (r.adhoc) out.push(T('design.check.adhoc'));
        for (const c of r.checks) out.push(T('design.check.line', { status: c.status === 'pass' ? 'PASS' : c.status === 'fail' ? 'FAIL' : c.status === 'na' ? 'N/A' : 'NOT RUN', id: c.id, category: c.category, detail: c.detail || '' }).trimEnd());
        for (const l of (r.analysis?.literals || []).slice(0, 10)) out.push(T('design.check.literal', l));
        for (const u of (r.analysis?.unknown || []).slice(0, 10)) out.push(T('design.check.unknown', u));
        for (const row of (r.contrast?.rows || []).filter((x) => !x.ok).slice(0, 20)) out.push(T('design.check.pair', { theme: row.theme, fg: row.fg, bg: row.bg, ratio: row.ratio ?? '?', min: row.min, result: 'FAIL' + (row.reason ? ' (' + row.reason + ')' : '') }));
        if (r.res) {
          out.push(T('design.check.inv', { screens: r.res.screens, mandatory: r.res.mandatory, ...r.res.summary }));
          for (const g of r.res.gaps.scenario) out.push(T('design.check.invgap', { ...g, what: 'no scenario' }));
          for (const g of r.res.gaps.states) out.push(T('design.check.invgap', { ...g, what: 'missing states: ' + g.missing.join(', ') }));
        }
        if (what === 'a11y-static') out.push(T('design.check.browser', { ids: r.notRunBrowser.join(', ') }));
      }
      out.push(`RECORD ${r.recId} ${r.nonce}`);
      return failed ? 1 : 0;
    }
    if (key === 'handoff') {
      const screen = pos[0] || flags.screen; if (!screen) return usage(T('design.usage.screen'));
      const r = D.handoffCheck(id, screen);
      if (flags.json) out.push(JSON.stringify({ screen: r.screen, ok: r.ok, problems: r.problems, warnings: r.warnings, deviations: r.deviations, previews: r.previews, recId: r.recId }, null, 2));
      else if (r.ok) out.push(T('design.handoff.ok', { screen: r.screen, previews: r.previews.length, tokens: r.tokens, deviations: r.deviations }));
      else out.push(T('design.handoff.fail', { screen: r.screen, n: r.problems.length }));
      if (!flags.json) { for (const x of r.problems) out.push(T('design.handoff.problem', x)); for (const w of r.warnings) out.push(T('design.handoff.warn', w)); }
      if (!r.ok) return 1;
      out.push(`RECORD ${r.recId} ${r.nonce}`);
      return 0;
    }
    // status | score
    const st = D.status(id);
    const broken = st.integrity.status === 'broken' || st.integrity.status === 'truncated';
    if (key === 'score') {
      if (flags.json) { out.push(JSON.stringify({ productId: st.productId, profile: st.profile, threshold: st.threshold, dqs: st.dqs, derived: true }, null, 2)); return broken ? 3 : 0; }
      const q = st.dqs;
      out.push(T('design.status.dqs', { value: q.blended.complete ? q.blended.value : T('design.na'), coverage: q.blended.coverage, threshold: q.threshold, label: q.blended.label }));
      out.push(T('design.status.measured', { value: pct(q.measured.value), coverage: q.measured.coverage }));
      out.push(T('design.status.assessed', { value: pct(q.assessed.value), coverage: q.assessed.coverage }));
      for (const [c, v] of Object.entries(q.categories)) out.push(T('design.status.cat', { cat: c, weight: v.weight, measured: pct(v.measured.value), assessed: v.assessed.reason ? v.assessed.reason : pct(v.assessed.value) }));
      return broken ? 3 : 0;
    }
    if (flags.json) { out.push(JSON.stringify(st, null, 2)); return broken ? 3 : 0; }
    const pr = S.requireProduct(id);
    const why = (code, detail) => { const k = 'design.why.' + code; const x = T(k); if (x !== k) return x; const k2 = 'factory.why.' + code; const y = T(k2, { detail: detail || '' }); return y === k2 ? code : y; };
    out.push(T('design.status.head', { name: pr.name, id, phase: st.phase, level: st.level || '-', profile: st.profile, threshold: st.threshold }));
    out.push(`PHASE ${st.phase}`);
    for (const g of st.gates) out.push(T('design.status.gate', { gate: g.gate, status: g.status, reason: g.reason ? why(g.reason, g.detail) : '' }).trimEnd());
    const q = st.dqs;
    out.push(T('design.status.dqs', { value: q.blended.complete ? q.blended.value : T('design.na'), coverage: q.blended.coverage, threshold: q.threshold, label: q.blended.label }));
    out.push(T('design.status.measured', { value: pct(q.measured.value), coverage: q.measured.coverage }));
    out.push(T('design.status.assessed', { value: pct(q.assessed.value), coverage: q.assessed.coverage }));
    out.push(T('design.status.findings', { open: st.findings.open, unverified: st.findings.openUnverified, critical: st.findings.openCritical, major: st.findings.openMajor, minor: st.findings.openMinor, resolved: st.findings.resolved }));
    out.push(T('design.status.dod', st.dodSummary));
    for (const l of st.dod) out.push(T('design.status.dodline', { n: l.n, status: l.status, label: T('design.dod.' + l.id), reason: [l.reason ? why(l.reason, l.detail) : '', l.detail].filter(Boolean).join(' - ') }).trimEnd());
    for (const n of st.notes) { const k = 'design.note.' + n; const tx = T(k); out.push(T('design.status.note', { note: tx === k ? n : tx })); }
    if (broken) out.push(T('design.integrity.broken'));
    return broken ? 3 : 0;
  } catch (e) {
    if (e instanceof S.StoreError) { const k = 'design.err.' + e.code; let s = T(k, { ...e.vars }); if (s === k) { const k2 = 'factory.err.' + e.code; s = T(k2, { ...e.vars }); if (s === k2) s = e.message; } error(T('design.err', { msg: s })); return 1; }
    if (e && e.code === 'INVALID') { error(T('design.err', { msg: e.message })); return 1; }
    throw e;
  }
}
export const _unused = SC; // keeps the score module reachable for tests that import the CLI only
