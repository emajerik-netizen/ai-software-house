// AI Software House - automatic department assignment for agents that are not listed in org.json.
// Pure module (no I/O): keyword rules on the agent id + description (SK + EN, diacritics-insensitive), first strong match wins.
// Used by analytics.agentConfigs(); org.json / org.custom.json entries and org.local.json overrides always win over this guess.

// Claude Code built-in agent types: not shown in the org chart unless they are running right now.
export const BUILTIN_TYPES = ['general-purpose', 'explore', 'plan', 'claude-code-guide', 'statusline-setup', 'web-fetch', 'claude', 'fork'];
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9:._-]{0,80}$/i;
export const isBuiltinType = (id) => BUILTIN_TYPES.includes(String(id || '').toLowerCase());
export const isInternalType = (id) => /^internal/.test(String(id || ''));

// Rule order = priority. Patterns run on lower-case, diacritics-free text; (?<![a-z0-9]) = start of a word, short words also need an end.
const W = (body) => new RegExp(`(?<![a-z0-9])(?:${body})`, 'g');
export const RULES = [
  ['security', W('security|bezpecn|audit.{0,3}sec|pentest|rls(?![a-z0-9])|gdpr|vulnerab')],
  ['quality', W('test|qa(?![a-z0-9])|e2e|playwright|regres|verif|overova|overit')],
  ['design', W('design|dizajn|ui(?![a-z0-9])|ux(?![a-z0-9])|vzhlad|pristupn|accessib|figma')],
  ['knowledge', W('docs?(?![a-z0-9])|dokument|readme|changelog|preklad|translat|writer|knowledge|graph(?!ql)')],
  ['operations', W('deploy|release|nasad|build|ci(?![a-z0-9])|devops|git(?![a-z0-9])|github|gitlab|package|zbal|monitor')],
  ['business', W('analyst|analyt|requirement|poziadav|process|proces|bpmn|product.owner')],
  ['management', W('architect|architekt|review|lead|plan|orchestr')],
  ['engineering', W('developer|engineer|code|kod(?![a-z0-9])|frontend|backend|api(?![a-z0-9])|refactor|fix|oprav|implement')],
];

const ROLE = {
  security: 'Security specialist', quality: 'Quality / testing', design: 'Design / UX', knowledge: 'Documentation / knowledge', operations: 'Operations / release',
  business: 'Business analysis', management: 'Planning / review', engineering: 'Developer',
};

export const normalizeText = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function firstMatch(text) {
  for (const [dept, re] of RULES) { re.lastIndex = 0; const m = re.exec(text); if (m) return { dept, kw: m[0].trim() }; }
  return null;
}

// The lead of a department = its agent with the lowest level when that is a level <= 2 agent; otherwise the superior most agents of the
// department report to (e.g. quality -> code-reviewer); otherwise the CEO. orgAgents: [{id, department, level, reportsTo}].
export function leadOf(dept, orgAgents = []) {
  const inDept = orgAgents.filter((n) => n && n.department === dept && n.id);
  if (!inDept.length) return null;
  const sorted = inDept.slice().sort((a, b) => (a.level ?? 3) - (b.level ?? 3) || String(a.id).localeCompare(String(b.id)));
  if ((sorted[0].level ?? 3) <= 2) return sorted[0];
  const counts = new Map();
  for (const n of inDept) { const r = [].concat(n.reportsTo || []).flatMap((x) => String(x).split(/[,\s]+/)).filter(Boolean)[0]; if (r && r !== 'ceo') counts.set(r, (counts.get(r) || 0) + 1); }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const hit = top && orgAgents.find((n) => n.id === top[0]);
  return hit || null;
}

// classifyAgent({id, description, tools, model}, departments, orgAgents?) -> { department, level, reportsTo, roles, confidence, reason }
// reason is a code, not a sentence: "id:<keyword>" | "description:<keyword>" | "none" (the dashboard translates it).
export function classifyAgent(agent = {}, departments = [], orgAgents = []) {
  const ids = new Set((departments || []).map((d) => d && d.id).filter(Boolean));
  const idText = normalizeText(String(agent.id || '').replace(/^[^:]*:/, '')).replace(/[-_.:]+/g, ' ');
  const descText = normalizeText(agent.description || '').slice(0, 1500);
  let hit = firstMatch(idText), where = 'id';
  if (!hit) { hit = firstMatch(descText); where = 'description'; }
  let department = hit ? hit.dept : 'engineering', confidence = hit ? 'high' : 'low', reason = hit ? `${where}:${hit.kw}` : 'none';
  if (!ids.has(department)) { department = ids.has('engineering') ? 'engineering' : 'unassigned'; confidence = 'low'; }
  const lead = department === 'unassigned' ? null : leadOf(department, orgAgents);
  return { department, level: lead ? (lead.level ?? 2) + 1 : 3, reportsTo: lead ? lead.id : 'ceo', roles: [ROLE[department] || 'Agent'], confidence, reason };
}
