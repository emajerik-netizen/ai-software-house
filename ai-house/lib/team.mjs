// AI Software House - `house.mjs team plan` (Extension 4, slice P1a). Called by factory-cli.mjs.
//   house.mjs team plan --product <id> | --targets <t,...>  --level L0-L4  [--ui] [--auth-data-pii] [--json]
// What it does (all deterministic - no model call, FR-64):
//   1. picks the division(s) from ai-house/factory/divisions.json (targets and aliases -> division ids),
//   2. lists the mandatory / optional / N/A gates of the level (factory/gates.json via the store),
//   3. resolves every role to the first INSTALLED agent of its candidate list (analytics.agentConfigs) with tier + model,
//   4. reads the model state (models.mjs modelState) and degrades or BLOCKS (plan 4.2 / 4.3): single -> parallel 1, optional reviews off,
//      advisor unavailable, CEO-inline exception, alias-env owner step; unknown / misconfigured / tools unchecked or false -> BLOCKED,
//   5. with --product and no BLOCKED it writes the proposed commands (and the team) into the factory store.
// Exit codes (CLI): 0 plan produced · 1 BLOCKED or refused (the output says why) · 2 usage error.
// buildPlan() is pure (all inputs are parameters) so tests and the dashboard can call it without any I/O.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { t as msg, currentLanguage } from './i18n.mjs';
import * as S from './factory-store.mjs';
import { modelState, effectiveCapabilities, missingAliasEnv, gatewayConfig } from './models.mjs';

export const MODES = ['ECO', 'BALANCED', 'MAX'];
export const COMMAND_GATES = ['build', 'unit-tests', 'package']; // the gates whose standard argv comes from a division profile
const ROLE_FALLBACK = ['analyst', 'architect', 'developer', 'tester', 'reviewer', 'security', 'ui', 'docs'];
const HINT_DETECT = 'aih models detect --gateway';
const HINT_TOOLS = 'aih models check --tools';

const pick = (obj, key) => (obj && typeof obj === 'object' && Object.hasOwn(obj, key) ? obj[key] : undefined);

// ---- pure core ----
// input: { divisionIds, level, ui, authDataPii, mode, maxParallel, state (modelState result), agents: [{id, tier, model}], renamed: {base: installedName},
//          config (config.json), settingsEnv, platform, product (store record or null) }
export function buildPlan(input) {
  const { divisionIds = [], level, ui = false, authDataPii = false, mode: modeIn, maxParallel: mp, state, agents = [], renamed = {}, config = {}, settingsEnv = {}, platform = process.platform, product = null } = input;
  const cat = S.loadGates(); const div = S.loadDivisions();
  const mode = MODES.includes(modeIn) ? modeIn : 'BALANCED';
  const maxParallel = Number.isInteger(mp) && mp >= 1 && mp <= 6 ? mp : 3;
  const divs = divisionIds.map((id) => ({ id, ...div.divisions[id] }));
  const single = state.state === 'single';
  const plan = {
    status: 'OK', product: product ? { id: product.id, name: product.name } : null, level, ui: !!ui, authDataPii: !!authDataPii,
    divisions: divs.map((d) => ({ id: d.id, kind: d.kind, label: d.label })), mode, maxParallel, parallel: maxParallel,
    model: { state: state.state, reason: state.reason || null, gateway: !!state.gateway, models: state.models || [...new Set(Object.values(state.tierModels || {}))], tierModels: state.tierModels || {} },
    advisor: state.advisorAvailable ? 'available' : 'unavailable-owner-decides',
    degraded: false, optionalReviews: mode === 'ECO' ? 'off' : 'on', notices: [], warnings: [], ownerSteps: [], team: [], gates: [], commands: {}, commandsView: [], evidence: [], ceoInline: null, blocked: null,
  };
  const blocked = (code, hint, vars = {}) => { plan.status = 'BLOCKED'; plan.blocked = { code, hint: hint || null, ...vars }; return plan; };

  // model state first: unknown / misconfigured -> BLOCKED with one hint (plan 4.2)
  if (state.state === 'unknown') return blocked('model-state-unknown', HINT_DETECT);
  if (state.state === 'misconfigured') return blocked('model-state-misconfigured', HINT_DETECT, { reason: state.reason || null, detail: (state.empty || state.aliases || []).join(', ') });

  if (single) {
    plan.degraded = true; plan.parallel = 1; plan.optionalReviews = 'off';
    plan.notices.push({ code: 'single-model', id: state.models[0] });
    plan.ceoInline = ['L0', 'L1', 'L2'].includes(level) ? 'inline-allowed' : 'delegated';
    const missing = missingAliasEnv(settingsEnv, state.tierModels);
    if (Object.keys(missing).length) plan.ownerSteps.push({ code: 'alias-env', required: true, approvalKind: 'permissions', command: 'aih models env', env: missing });
  }
  if (!single && state.gateway && state.tierFilled && Object.keys(state.tierFilled).length) plan.notices.push({ code: 'tier-filled', tiers: Object.keys(state.tierFilled).join(', ') });
  if (state.gateway && !state.advisorAvailable && !single) plan.notices.push({ code: 'advisor-unavailable' });

  // gates of this level
  const ctx = { ui: !!ui, authDataPii: !!authDataPii };
  const roleOf = (g) => pick(div.gateRoles, g) || null;
  for (const [id, g] of Object.entries(cat.gates)) {
    let a = S.gateApplicability(id, level, ctx);
    const row = { gate: id, group: g.group, state: a.state, ...(a.reason ? { reason: a.reason } : {}), ...(roleOf(id) ? { role: roleOf(id) } : {}) };
    if (mode === 'MAX' && level === 'L1' && id === 'code-review') { row.state = 'optional'; delete row.reason; row.note = 'max-mode'; a = { state: 'optional' }; }
    if (g.ownerOnly) { row.state = 'owner-only'; row.blocked = 'signing'; row.owner = g.approvalKind || null; delete row.reason; }
    else if (g.ownerAcceptance && row.state !== 'na') row.owner = 'acceptance';
    if (g.approvalKind === 'release' && row.state !== 'na') row.owner = 'release';
    if (row.state === 'optional') { if (plan.optionalReviews === 'off') { row.state = 'off'; row.reason = single ? 'single-model' : 'eco-mode'; } }
    if (g.toolAvailableFrom && row.state === 'mandatory') row.blocked = 'tool-not-yet-available';
    plan.gates.push(row);
  }
  const on = (row) => row.state === 'mandatory' || row.state === 'optional';

  // roles -> agents
  const installed = new Map(agents.map((a) => [a.id, a]));
  const resolve = (cands = []) => { for (const c of cands) { const name = Object.hasOwn(renamed, c) ? renamed[c] : c; const a = installed.get(name) || installed.get(c); if (a) return a; } return null; };
  const first = divs[0];
  const needed = new Map(); // role -> { divisionId|null, gates[] }
  const need = (role, gate, divisionId = null) => { const k = role + '|' + (divisionId || ''); if (!needed.has(k)) needed.set(k, { role, division: divisionId, gates: [] }); if (gate) needed.get(k).gates.push(gate); };
  for (const d of divs) need('developer', null, divs.length > 1 ? d.id : null);
  for (const row of plan.gates) if (on(row) && row.role && row.role !== 'developer') need(row.role, row.gate);
  if (ui) need('ui', null);
  for (const row of plan.gates) if (on(row) && row.role === 'developer') for (const [k, n] of needed) if (n.role === 'developer') n.gates.push(row.gate);
  const order = Array.isArray(div.roleOrder) ? div.roleOrder : ROLE_FALLBACK;
  for (const n of [...needed.values()].sort((x, y) => order.indexOf(x.role) - order.indexOf(y.role))) {
    const d = n.division ? divs.find((x) => x.id === n.division) : first;
    const cands = pick(d.roles, n.role) || [];
    const a = resolve(cands);
    const model = a ? (a.model && a.model !== 'inherit' ? a.model : (state.tierModels || {})[a.tier] || 'inherit') : null;
    plan.team.push({ role: n.role, ...(n.division ? { division: n.division } : {}), agent: a ? a.id : null, tier: a ? a.tier || null : null, model, gates: [...new Set(n.gates)], ...(a ? {} : { missing: true, candidates: [...cands] }) });
  }
  for (const row of plan.gates) if (row.role) { const m = plan.team.find((x) => x.role === row.role && (!x.division || x.division === first.id)) || plan.team.find((x) => x.role === row.role); if (m) row.agent = m.agent; }
  for (const m of plan.team) if (m.missing) plan.warnings.push({ code: 'role-missing', role: m.role, candidates: m.candidates.join(', ') });
  if (plan.team.some((m) => m.role === 'developer' && m.missing)) return blocked('no-developer', null, { candidates: plan.team.find((m) => m.role === 'developer' && m.missing).candidates.join(', ') });

  // gateway: the tools capability of every model in use must be KNOWN to be true (plan 4.2 / 4.4)
  if (state.gateway) {
    const used = [...new Set(plan.team.map((m) => m.model).filter((m) => m && m !== 'inherit'))];
    const caps = used.map((id) => ({ id, ...effectiveCapabilities(config, id) }));
    const no = caps.find((c) => c.tools === false); if (no) return blocked('model-no-tools', null, { model: no.id });
    const unk = caps.find((c) => c.tools !== true); if (unk) return blocked('model-tools-unchecked', HINT_TOOLS, { model: unk.id });
  }
  // design-review by an agent needs a vision-capable model, else BLOCKED(no-vision) + a design approval for the owner (plan 4.4)
  const dr = plan.gates.find((r) => r.gate === 'design-review');
  if (dr && on(dr)) {
    const m = plan.team.find((x) => x.role === 'ui');
    const vision = m && m.model && m.model !== 'inherit' ? effectiveCapabilities(config, m.model).vision : 'unknown';
    if (vision !== true) { dr.blocked = 'no-vision'; dr.owner = 'design'; }
  }

  // standard commands from the division profile(s); the first division that defines a gate wins (multi-division: one command per gate id)
  for (const row of plan.gates) {
    if (!COMMAND_GATES.includes(row.gate) || !on(row)) continue;
    let found = false;
    for (const d of divs) {
      const entry = pick(d.profile, row.gate); const argv = S.profileArgvFor(entry, platform);
      if (!argv) continue;
      if (found) { plan.warnings.push({ code: 'command-multi-division', gate: row.gate, division: d.id }); continue; }
      found = true;
      plan.commands[row.gate] = { argv: [...argv], standard: true, line: entry.label.en };
      plan.commandsView.push({ gate: row.gate, division: d.id, argv: [...argv], label: entry.label });
    }
  }
  if (divs.some((d) => !d.profile) && level !== 'L0' && level !== 'L1') plan.warnings.push({ code: 'no-profile', divisions: divs.filter((d) => !d.profile).map((d) => d.id).join(', ') });
  for (const d of divs) { const local = (pick(d.evidenceLocal, platform) || []); plan.evidence.push({ division: d.id, platform, local, ...(d.evidenceNote && !local.length ? { note: d.evidenceNote } : {}) }); }
  return plan;
}

// ---- I/O gathering (the CLI) ----
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const aihRoot = () => process.env.AI_HOUSE_ROOT || join(homedir(), '.claude', 'ai-house');

export async function gatherEnvironment({ env = process.env } = {}) {
  const config = readJson(join(aihRoot(), 'config.json'), {});
  const { agentConfigs } = await import('./analytics.mjs');
  const agents = agentConfigs({ runs: [], projects: [] }).agents.filter((a) => a.source === 'user').map((a) => ({ id: a.id, tier: a.tier, model: a.model }));
  const manifest = readJson(join(aihRoot(), 'install-manifest.json'), {});
  const settings = readJson(join(homedir(), '.claude', 'settings.json'), {});
  let baseUrlSet = false; try { baseUrlSet = gatewayConfig({ env, settingsFile: join(homedir(), '.claude', 'settings.json') }) !== null; } catch { /* no gateway */ }
  // shipped agents = those with a role tier (agent-tiers.json / org.custom.json)
  const shippedModels = agents.filter((a) => a.tier).map((a) => a.model);
  const state = modelState(config, shippedModels, { baseUrlSet });
  if (config.tierFilled && typeof config.tierFilled === 'object') state.tierFilled = config.tierFilled;
  return { config, agents, renamed: manifest.renamed && typeof manifest.renamed === 'object' ? manifest.renamed : {}, settingsEnv: settings.env, state, mode: config.mode, maxParallel: config.maxParallelAgents };
}

// ---- rendering ----
const MODEL_STATE_TEXT = { 'model-state-unknown': 'models.team.blocked.unknown', 'model-state-misconfigured': 'models.team.blocked.misconfigured', 'no-developer': 'models.team.blocked.nodev', 'model-no-tools': 'models.team.blocked.notools', 'model-tools-unchecked': 'models.team.blocked.toolsunchecked' };
function envSteps(plan, T, lines) {
  for (const s of plan.ownerSteps) if (s.code === 'alias-env') {
    lines.push(T('models.team.step.env'));
    for (const [k, v] of Object.entries(s.env)) lines.push(`    "${k}": "${v}",`);
    lines.push(T('models.team.step.env2', { cmd: s.command }));
  }
}
export function renderPlan(plan, lang = currentLanguage()) {
  const T = (k, v) => msg(k, v, lang); const lines = [];
  if (plan.status === 'BLOCKED') {
    const b = plan.blocked; const k = MODEL_STATE_TEXT[b.code];
    lines.push(T('models.team.blocked', { code: b.code, why: k ? T(k, { model: b.model || '', detail: b.detail || '', candidates: b.candidates || '' }) : b.code }));
    if (b.hint) lines.push(T('models.team.hint', { cmd: b.hint }));
    for (const n of plan.notices) if (n.code === 'single-model') lines.push(T('models.team.notice.single', { id: n.id })); // the owner sees the whole picture, not only the block
    envSteps(plan, T, lines);
    return lines;
  }
  for (const n of plan.notices) if (n.code === 'single-model') lines.push(T('models.team.notice.single', { id: n.id })); // the 1-line notice (FR-62)
  for (const n of plan.notices) if (n.code === 'tier-filled') lines.push(T('models.team.notice.filled', { tiers: n.tiers }));
  for (const n of plan.notices) if (n.code === 'advisor-unavailable') lines.push(T('models.team.notice.advisor'));
  lines.push(T('models.team.head', { divisions: plan.divisions.map((d) => d.label[lang] || d.label.en || d.id).join(', '), level: plan.level, mode: plan.mode, parallel: plan.parallel }));
  lines.push(T('models.team.team'));
  for (const m of plan.team) lines.push(m.missing ? T('models.team.role.missing', { role: m.role, candidates: m.candidates.join(' / ') }) : T('models.team.role', { role: m.role + (m.division ? ' (' + m.division + ')' : ''), agent: m.agent, tier: m.tier || '-', model: m.model || '-' }));
  lines.push(T('models.team.gates'));
  for (const g of plan.gates) {
    const why = g.blocked ? T('models.team.g.blocked.' + g.blocked) : g.reason ? T('models.team.g.reason.' + g.reason) : '';
    lines.push('  ' + g.gate.padEnd(14) + T('models.team.g.state.' + g.state) + (g.owner ? ' [' + T('models.team.g.owner.' + g.owner) + ']' : '') + (why ? ' - ' + why : ''));
  }
  if (plan.commandsView.length) {
    lines.push(T('models.team.commands'));
    for (const c of plan.commandsView) lines.push('  ' + c.gate.padEnd(12) + (c.label[lang] || c.label.en) + '\n  ' + ''.padEnd(12) + T('models.team.argv', { argv: c.argv.join(' ') }));
  }
  if (plan.degraded) {
    lines.push(T('models.team.degraded'));
    lines.push(T(plan.ceoInline === 'inline-allowed' ? 'models.team.ceoinline' : 'models.team.ceodelegated'));
  }
  envSteps(plan, T, lines);
  for (const w of plan.warnings) lines.push(T('models.team.warn.' + w.code, w));
  for (const e of plan.evidence) if (e.note) lines.push(T('models.team.evidence.none', { division: e.division, note: e.note[lang] || e.note.en }));
  return lines;
}

// ---- CLI ----
function parseArgs(tokens) {
  const flags = {}; const pos = [];
  const VAL = ['product', 'targets', 'level']; const BOOL = ['ui', 'json', 'auth-data-pii'];
  for (let i = 0; i < tokens.length; i++) {
    const x = tokens[i];
    if (!x.startsWith('--')) { pos.push(x); continue; }
    const eq = x.indexOf('='); const name = eq > 0 ? x.slice(2, eq) : x.slice(2);
    if (BOOL.includes(name)) { flags[name] = eq > 0 ? x.slice(eq + 1) !== 'false' : true; continue; }
    if (!VAL.includes(name)) return { error: x.slice(0, 40) };
    if (eq > 0) flags[name] = x.slice(eq + 1); else { if (i + 1 >= tokens.length) return { error: x.slice(0, 40) }; flags[name] = tokens[++i]; }
  }
  return { flags, pos };
}

// -> exit code. `env` (optional) = a ready gatherEnvironment() result, for tests.
export async function teamCommand({ sub, rest = [], out, error, lang = currentLanguage(), env: gathered } = {}) {
  const T = (k, v) => msg(k, v, lang);
  const usage = (why) => { if (why) error(T('models.team.usage.bad', { why })); error(T('models.team.usage')); return 2; };
  if (sub !== 'plan') return usage(sub ? T('models.team.usage.unknown', { what: String(sub).slice(0, 30) }) : '');
  const p = parseArgs(rest);
  if (p.error) return usage(T('models.team.usage.option', { opt: p.error }));
  const f = p.flags;
  if (!f.product && !f.targets) return usage(T('models.team.usage.need'));
  if (f.product && f.targets) return usage(T('models.team.usage.both'));
  let product = null;
  try {
    if (f.product) product = S.requireProduct(f.product);
  } catch (e) { if (e instanceof S.StoreError) { error(T('models.team.err', { msg: T('factory.err.' + e.code, e.vars || {}) })); return 1; } throw e; }
  const level = f.level || (product && product.level);
  if (!level) return usage(T('models.team.usage.level'));
  if (!['L0', 'L1', 'L2', 'L3', 'L4'].includes(level)) return usage(T('models.team.usage.level'));
  const names = product ? [...(product.divisions || []), ...(product.targets || [])] : String(f.targets).split(',').map((x) => x.trim()).filter(Boolean);
  const divisionIds = S.resolveDivisionIds(names);
  if (!divisionIds.length) { error(T('models.team.err', { msg: T('models.team.err.nodivision', { names: names.join(', ').slice(0, 80) || '-' }) })); return 1; }
  const g = gathered || await gatherEnvironment();
  const plan = buildPlan({ divisionIds, level, ui: f.ui === true || (product ? !!product.ui : false), authDataPii: f['auth-data-pii'] !== undefined ? !!f['auth-data-pii'] : !!(product && product.authDataPii), mode: g.mode, maxParallel: g.maxParallel, state: g.state, agents: g.agents, renamed: g.renamed, config: g.config, settingsEnv: g.settingsEnv, product });

  let record = null; let hash = null; let planHash = null; let lockCleared = false;
  if (product && plan.status === 'OK') {
    try {
      // bind the plan inputs to the product (plan approval subject.planHash covers level, ui, authDataPii, targets); a change voids a command lock
      const want = { level, ui: !!plan.ui, authDataPii: !!plan.authDataPii };
      if (want.level !== (product.level || null) || want.ui !== !!product.ui || want.authDataPii !== !!product.authDataPii) {
        const pi = S.setPlanInputs(product.id, want); planHash = pi.planHash; record = pi.record; lockCleared = pi.lockCleared;
      } else planHash = S.hashPlan(product);
      if (Object.keys(plan.commands).length) {
        const cur = product.commandsProposed && Object.keys(product.commandsProposed).length ? S.hashCommands(product.commandsProposed) : null;
        const next = S.hashCommands(plan.commands);
        if (cur !== next) record = S.setCommandsProposed(product.id, plan.commands).record;
        hash = next; plan.commandsHash = next; plan.commandsWritten = cur !== next;
      }
      const team = [...new Set(plan.team.map((m) => m.agent).filter((a) => typeof a === 'string' && /^[a-z0-9][a-z0-9-]{1,60}$/.test(a)))];
      if (team.length && JSON.stringify(team) !== JSON.stringify(product.team || [])) record = S.updateProduct(product.id, { team }).record;
    } catch (e) { if (e instanceof S.StoreError) { error(T('models.team.err', { msg: T('factory.err.' + e.code, e.vars || {}) })); return 1; } throw e; }
  }
  if (planHash) plan.planHash = planHash;
  if (f.json) out.push(JSON.stringify(plan, null, 2));
  else {
    for (const l of renderPlan(plan, lang)) out.push(l);
    if (hash) out.push(T('models.team.proposed', { n: Object.keys(plan.commands).length }) + '\nCOMMANDS_HASH ' + hash);
    if (planHash) out.push('PLAN_HASH ' + planHash);
    if (lockCleared) out.push(T('factory.set.lockcleared', {}));
  }
  if (record) out.push(`RECORD ${record.recId} ${record.nonce}`);
  return plan.status === 'BLOCKED' ? 1 : 0;
}
