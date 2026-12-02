// AI Software House - design inventory (Extension 5, slice E1-1): parses design/SCREENS.md (template ai-house/templates/design/SCREENS.md)
// and checks it. Pure and deterministic. Also the static markup checks of `design check a11y-static` (img alt, input labels) over a tag list.
//   parseInventory(md)        -> { screens[], checklist[], problems[] }
//   checkInventory(inv)       -> { screens, gaps: { scenario[], states[], status[], duplicate[], example[] }, ok, summary }
//   handoffSections(md)       -> { sections: {name: body}, ... }   (used by design.mjs `design handoff`)

export const REQUIRED_STATES = ['loading', 'empty', 'error']; // MASTER-PROMPT section 92: every mandatory data screen covers these or declares N/A with a reason
export const STATUSES = ['DRAFT', 'MOCKUP', 'APPROVED', 'IMPLEMENTED'];
export const ALL_STATES = ['default', 'hover', 'focus', 'active', 'disabled', 'loading', 'empty', 'error', 'selected', 'offline', 'session expired', 'restricted', 'no results'];
const COLS = { id: /^id$/, screen: /^screen/, purpose: /^purpose/, scenario: /scenario/, mandatory: /^mandatory/, states: /states/, platform: /^platform/, status: /^status/ };
const PLACEHOLDER = /^(\.{2,3}|…|-+|n\/a|tbd|todo|\?+|tba)$/i;
const YES = /^(yes|y|true|ano|áno|1|mandatory|povinn[eé])$/i;

const cells = (line) => { const t = line.trim().replace(/^\|/, '').replace(/\|$/, ''); return t.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim()); };
const isSep = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const normState = (s) => s.toLowerCase().replace(/[`*_]/g, '').trim();

export function parseInventory(md) {
  const lines = String(md ?? '').split(/\r?\n/); const screens = []; const checklist = []; const problems = [];
  let header = null; let idx = null; let found = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cb = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    if (cb) { checklist.push({ line: i + 1, done: cb[1] !== ' ', text: cb[2].trim().slice(0, 120), na: /\bn\/?a\b/i.test(cb[2]) }); continue; }
    if (!line.trim().startsWith('|')) { header = null; idx = null; continue; } // a table ends at the first non-table line
    const c = cells(line);
    if (!header) {
      const low = c.map((x) => x.toLowerCase());
      if (low.includes('id') && low.some((x) => x.startsWith('screen'))) {
        header = low; idx = {}; found = true;
        for (const [k, re] of Object.entries(COLS)) { const j = low.findIndex((x) => re.test(x)); if (j >= 0) idx[k] = j; }
        for (const need of ['id', 'screen']) if (idx[need] === undefined) problems.push({ line: i + 1, code: 'missing-column', detail: need });
      }
      continue;
    }
    if (isSep(line)) continue;
    const get = (k) => (idx[k] !== undefined ? c[idx[k]] ?? '' : '');
    const id = get('id'); if (!id) continue;
    screens.push({ line: i + 1, id, name: get('screen'), purpose: get('purpose'), scenario: get('scenario'), mandatory: YES.test(get('mandatory').trim()), mandatoryRaw: get('mandatory'), statesRaw: get('states'), platform: get('platform'), status: get('status').trim().toUpperCase().split(/\s+/)[0] || '' });
  }
  if (!found) problems.push({ line: 0, code: 'no-table', detail: 'no screen inventory table (columns ID and Screen) found' });
  return { screens, checklist, problems };
}

// "default, loading, empty (N/A - static list), error" -> { covered:Set, na:Set }
export function parseStates(raw) {
  const covered = new Set(); const na = new Set();
  const parts = String(raw ?? '').replace(/\(([^)]*)\)/g, (m, inner) => (/\bn\/?a\b/i.test(inner) ? ' :na ' : '')).split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  // re-scan the original so "empty (N/A - reason)" marks empty as declared N/A
  for (const m of String(raw ?? '').matchAll(/([A-Za-z][A-Za-z ]{1,20}?)\s*\(\s*n\/?a\b[^)]*\)/gi)) na.add(normState(m[1]));
  for (const p of parts) {
    const s = normState(p.replace(/:na\s*$/, '')); if (!s) continue;
    const mNa = /^(?:no\s+)?(\w[\w ]*?)\s*[:=-]\s*n\/?a\b/.exec(s); if (mNa) { na.add(normState(mNa[1])); continue; }
    if (/^n\/?a\b/.test(s)) continue;
    covered.add(s);
  }
  return { covered, na };
}

export function checkInventory(inv, { requiredStates = REQUIRED_STATES } = {}) {
  const gaps = { scenario: [], states: [], status: [], duplicate: [], example: [] };
  const seen = new Set();
  for (const s of inv.screens) {
    if (/^example\b/i.test(s.name)) { gaps.example.push({ id: s.id, line: s.line }); continue; } // the template's sample row is not a screen
    if (seen.has(s.id)) gaps.duplicate.push({ id: s.id, line: s.line }); seen.add(s.id);
    const sc = s.scenario.replace(/["“”']/g, '').trim();
    if (s.mandatory && (!sc || PLACEHOLDER.test(sc) || sc.length < 8)) gaps.scenario.push({ id: s.id, line: s.line });
    if (s.status && !STATUSES.includes(s.status)) gaps.status.push({ id: s.id, line: s.line, status: s.status.slice(0, 20) });
    if (s.mandatory) {
      const { covered, na } = parseStates(s.statesRaw);
      const missing = requiredStates.filter((x) => !covered.has(x) && !na.has(x));
      if (missing.length) gaps.states.push({ id: s.id, line: s.line, missing });
    }
  }
  const real = inv.screens.filter((s) => !/^example\b/i.test(s.name));
  const open = inv.checklist.filter((c) => !c.done && !c.na);
  const ok = real.length > 0 && !gaps.scenario.length && !gaps.states.length && !gaps.duplicate.length && !gaps.status.length && !inv.problems.length;
  return { ok, screens: real.length, mandatory: real.filter((s) => s.mandatory).length, gaps, problems: inv.problems, checklistOpen: open.length, byStatus: STATUSES.reduce((o, k) => ({ ...o, [k]: real.filter((s) => s.status === k).length }), {}),
    summary: { scenarioGaps: gaps.scenario.length, stateGaps: gaps.states.length, duplicates: gaps.duplicate.length, badStatus: gaps.status.length, exampleRows: gaps.example.length } };
}

// ---------------------------------------------------------------- handoff sections (templates/design/HANDOFF-SCREEN.md contract)
export const HANDOFF_SECTIONS = ['Screen', 'Approved previews', 'Layout and components', 'Tokens', 'States', 'Interactions', 'Responsive', 'Accessibility', 'Assets and licences', 'Acceptance criteria', 'Edge cases', 'Reference screenshots'];
export function handoffSections(md) {
  const sections = {}; let cur = null; const order = [];
  for (const line of String(md ?? '').split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { cur = h[1]; if (!Object.hasOwn(sections, cur)) { sections[cur] = []; order.push(cur); } continue; }
    if (cur) sections[cur].push(line);
  }
  return { sections: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.join('\n').trim()])), order };
}
export const isStubText = (body) => { const t = String(body ?? '').replace(/[-*]\s*/g, '').replace(/[.…]+/g, '').trim(); return !t || /^(tbd|todo)$/i.test(t); };

// ---------------------------------------------------------------- static a11y over a tag list (preview.mjs scan() output: [{ name, closing, attrs: [{ name, value }] }])
export const MEASURED_STATIC = ['img-alt', 'input-labels'];
export function a11yStatic(tags) {
  const attr = (t, n) => { const a = t.attrs.find((x) => x.name.toLowerCase() === n); return a ? (a.value ?? '') : null; };
  const labelFor = new Set(); const imgs = []; const inputs = []; let labelDepth = 0;
  for (const t of tags) {
    const n = t.name.toLowerCase();
    if (n === 'label') { if (t.closing) labelDepth = Math.max(0, labelDepth - 1); else { labelDepth++; const f = attr(t, 'for'); if (f) labelFor.add(f); } continue; }
    if (t.closing) continue;
    if (n === 'img') imgs.push(t);
    if ((n === 'input' && !['hidden', 'button', 'submit', 'reset', 'image'].includes((attr(t, 'type') || 'text').toLowerCase())) || n === 'select') inputs.push({ t, inLabel: labelDepth > 0 });
  }
  const noAlt = imgs.filter((t) => attr(t, 'alt') === null && attr(t, 'role') !== 'presentation').length;
  const unlabeled = inputs.filter(({ t, inLabel }) => {
    const type = (attr(t, 'type') || 'text').toLowerCase(); if (['hidden', 'button', 'submit', 'reset', 'image'].includes(type)) return false;
    if (inLabel || attr(t, 'aria-label') || attr(t, 'aria-labelledby')) return false;
    const id = attr(t, 'id'); return !(id && labelFor.has(id));
  }).length;
  return { 'img-alt': { applicable: imgs.length, failed: noAlt }, 'input-labels': { applicable: inputs.length, failed: unlabeled } };
}
