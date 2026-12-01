// `aih models` - show / set / detect / reset the role -> model assignment. Used by bin/house.mjs.
//   aih models                               tiers -> model, availability, source, agents
//   aih models set <tier>=<model-id> [...] [--force]
//   aih models detect [--gateway] [--choose-models] [--allow-upgrade]
//   aih models reset                         back to the models written in the agent files (shipped defaults)
// Changes are backed up and audited (manage.mjs) and apply to NEW Claude Code sessions. Texts follow config.language (messages/{en,sk}.json).
import { TIERS, ALIASES, isModelId, chooseModels, formatTierTable, makeAsk } from './models.mjs';
import { t, currentLanguage } from './i18n.mjs';
import * as M from './manage.mjs';

export const modelsUsage = (lang = currentLanguage()) => t('cli.mc.usage', { tiers: TIERS.join(', ') }, lang);
export const MODELS_USAGE = modelsUsage('en');

export async function modelsCommand({ sub, rest = [], out, error, lang = currentLanguage() }) {
  const L = (k, v) => t(k, v, lang);
  const has = (n) => rest.includes('--' + n);
  const REASONS = { 'changed by hand': 'cli.mc.hand', 'not installed by AI House': 'cli.mc.notours' };
  const show = () => {
    const o = M.tierOverview();
    out.push(L('cli.mc.header', { source: o.source, gw: o.gateway ? ' (' + o.gateway + ')' : '', note: o.checked ? '' : L('cli.mc.notchecked') }));
    for (const tier of TIERS) {
      const m = o.tierModels[tier];
      out.push(`  ${tier.padEnd(9)} ${(m || L('cli.m.shipped')).padEnd(30)} ${m ? (o.availability[m] || L('cli.m.notchecked')).padEnd(12) : ''.padEnd(12)} ${o.agents[tier].join(', ')}`.trimEnd());
      if ((o.alternatives[tier] || []).length) out.push(L('cli.mc.alt', { list: o.alternatives[tier].join(', ') }));
    }
    if (o.custom.length) out.push(L('cli.mc.custom', { list: o.custom.map((c) => `${c.name}=${c.tier}`).join(', ') }));
    if (o.legacy) out.push(L('cli.mc.legacy'));
    out.push(L('cli.mc.change', { tiers: TIERS.join(', ') }));
  };
  const report = (r) => {
    for (const x of r.changed) out.push(`  ${x.name}: ${x.from} -> ${x.to}`);
    for (const x of r.skipped) out.push(L('cli.mc.kept', { name: x.name, model: x.model, reason: REASONS[x.reason] ? L(REASONS[x.reason]) : x.reason }));
    out.push(L('cli.mc.applies', { when: r.restartNeeded === 'a new Claude Code session' ? L('cli.mc.newsession') : r.restartNeeded }));
  };
  if (!sub) { show(); return; }
  if (sub === 'set') {
    const pairs = rest.filter((x) => x.includes('='));
    if (!pairs.length) { error(modelsUsage(lang)); return 2; }
    const o = M.tierOverview(); const next = { ...o.tierModels }; const known = new Set([...ALIASES, ...o.discovered, ...Object.keys(o.availability)]);
    for (const p of pairs) {
      const i = p.indexOf('='); const tier = p.slice(0, i), id = p.slice(i + 1);
      if (!TIERS.includes(tier)) { error(L('cli.mc.e.tier', { tier: tier.slice(0, 20), tiers: TIERS.join('|') })); return 2; }
      if (!isModelId(id)) { error(L('cli.mc.e.id')); return 2; }
      if (!known.has(id) && !/^claude-/.test(id) && !has('force')) { error(L('cli.mc.e.known', { id })); return 2; }
      next[tier] = id;
    }
    report(M.setTierModels(next, 'cli', { modelSource: o.source }));
    return;
  }
  if (sub === 'reset') { report(M.setTierModels({}, 'cli')); return; }
  if (sub === 'detect') {
    const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY; const rl = interactive ? makeAsk() : null;
    out.push(L('cli.mc.detecting'));
    let r;
    try {
      r = await chooseModels({ useGateway: has('gateway') ? true : undefined, choose: has('choose-models'), allowUpgrade: has('allow-upgrade'), detect: true, interactive, ask: rl?.ask, log: (s) => out.push(s), advisor: M.readConfigAdvisor(), lang });
    } finally { rl?.close(); }
    if (!r) { out.push(L('cli.mc.none')); return; }
    out.push(L('cli.mc.table')); out.push(formatTierTable(r.tierModels, r.availability, M.tierOverview().agents, lang));
    report(M.setTierModels(r.tierModels, 'cli', { availability: r.availability, modelSource: r.modelSource, gateway: r.gateway, discovered: r.discovered, alternatives: r.alternatives }));
    return;
  }
  error(modelsUsage(lang)); return 2;
}
