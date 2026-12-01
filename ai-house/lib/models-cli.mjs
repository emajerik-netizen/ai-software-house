// `aih models` - show / set / detect / reset the role -> model assignment. Used by bin/house.mjs.
//   aih models                               tiers -> model, availability, source, agents
//   aih models set <tier>=<model-id> [...] [--force]
//   aih models detect [--gateway] [--choose-models] [--allow-upgrade]
//   aih models reset                         back to the models written in the agent files (shipped defaults)
// Changes are backed up and audited (manage.mjs) and apply to NEW Claude Code sessions.
import { TIERS, ALIASES, isModelId, chooseModels, formatTierTable, makeAsk } from './models.mjs';
import * as M from './manage.mjs';

export const MODELS_USAGE = 'usage: aih models | models set <tier>=<model-id> [--force] | models detect [--gateway] [--choose-models] [--allow-upgrade] | models reset   (tiers: ' + TIERS.join(', ') + ')';

export async function modelsCommand({ sub, rest = [], out, error }) {
  const has = (n) => rest.includes('--' + n);
  const show = () => {
    const o = M.tierOverview();
    out.push(`Models by role (tier) - source: ${o.source}${o.gateway ? ' (' + o.gateway + ')' : ''}${o.checked ? '' : ' - availability not checked yet (run: aih models detect)'}`);
    for (const t of TIERS) {
      const m = o.tierModels[t];
      out.push(`  ${t.padEnd(9)} ${(m || '(shipped model)').padEnd(30)} ${m ? (o.availability[m] || 'not checked').padEnd(12) : ''.padEnd(12)} ${o.agents[t].join(', ')}`.trimEnd());
      if ((o.alternatives[t] || []).length) out.push(`            alternatives (same tier): ${o.alternatives[t].join(', ')}`);
    }
    if (o.custom.length) out.push('Custom agents (not changed by the tool - put the model id in their file): ' + o.custom.map((c) => `${c.name}=${c.tier}`).join(', '));
    if (o.legacy) out.push('Note: this install still has a v0.3 modelMap - it is migrated the first time you run set / detect / reset.');
    out.push('Change: aih models set <tier>=<model-id>   (tiers: ' + TIERS.join(', ') + ')   Applies to new sessions.');
  };
  const report = (r) => {
    for (const x of r.changed) out.push(`  ${x.name}: ${x.from} -> ${x.to}`);
    for (const x of r.skipped) out.push(`  ${x.name}: kept ${x.model} (${x.reason})`);
    out.push(`Applies to new sessions (${r.restartNeeded}).`);
  };
  if (!sub) { show(); return; }
  if (sub === 'set') {
    const pairs = rest.filter((x) => x.includes('='));
    if (!pairs.length) { error(MODELS_USAGE); return 2; }
    const o = M.tierOverview(); const next = { ...o.tierModels }; const known = new Set([...ALIASES, ...o.discovered, ...Object.keys(o.availability)]);
    for (const p of pairs) {
      const i = p.indexOf('='); const t = p.slice(0, i), id = p.slice(i + 1);
      if (!TIERS.includes(t)) { error(`unknown tier "${t.slice(0, 20)}" - use ${TIERS.join('|')}`); return 2; }
      if (!isModelId(id)) { error('invalid model id (letters, digits and . _ : / @ - only, max 120)'); return 2; }
      if (!known.has(id) && !/^claude-/.test(id) && !has('force')) { error(`"${id}" is not in the discovered model list (Anthropic aliases + the last gateway discovery). Run \`aih models detect --gateway\` or add --force to accept it.`); return 2; }
      next[t] = id;
    }
    report(M.setTierModels(next, 'cli', { modelSource: o.source }));
    return;
  }
  if (sub === 'reset') { report(M.setTierModels({}, 'cli')); return; }
  if (sub === 'detect') {
    const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY; const rl = interactive ? makeAsk() : null;
    out.push('Detecting models with your own `claude` CLI (each check is one tiny request)...');
    let r;
    try {
      r = await chooseModels({ useGateway: has('gateway') ? true : undefined, choose: has('choose-models'), allowUpgrade: has('allow-upgrade'), detect: true, interactive, ask: rl?.ask, log: (s) => out.push(s), advisor: M.readConfigAdvisor() });
    } finally { rl?.close(); }
    if (!r) { out.push('Nothing detected.'); return; }
    out.push('\nRole -> model:'); out.push(formatTierTable(r.tierModels, r.availability, M.tierOverview().agents));
    report(M.setTierModels(r.tierModels, 'cli', { availability: r.availability, modelSource: r.modelSource, gateway: r.gateway, discovered: r.discovered, alternatives: r.alternatives }));
    return;
  }
  error(MODELS_USAGE); return 2;
}
