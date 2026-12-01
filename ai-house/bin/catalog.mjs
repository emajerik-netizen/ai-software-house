#!/usr/bin/env node
// Generates ~/.claude/ai-house/docs/AGENTS.md from ~/.claude/agents/*.md + org.json (+ org.custom.json).
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { agentConfigs, ROOT } from '../lib/analytics.mjs';
const c = agentConfigs(); const dep = Object.fromEntries(c.departments.map((d) => [d.id, d.name]));
let o = '# Agent catalog (generated)\n\nRefresh: `node ~/.claude/ai-house/bin/catalog.mjs`\n\n| Agent | Department | Level | Model | Tools | Docs only | Roles |\n|---|---|---|---|---|---|---|\n';
for (const a of c.agents) o += `| \`${a.id}\` | ${dep[a.department] || a.department} | L${a.level} | ${a.model} | ${(a.tools || '').replace(/\|/g, '/').slice(0, 70)}${a.disallowedTools ? ' · without: ' + a.disallowedTools : ''} | ${a.docsOnly ? 'yes' : ''} | ${a.roles.join(', ')} |\n`;
o += '\nCEO = the main session (not an agent file). Human Owner = you. Disabled agents live in ~/.claude/agents-disabled/.\n';
mkdirSync(join(ROOT, 'docs'), { recursive: true });
writeFileSync(join(ROOT, 'docs', 'AGENTS.md'), o); console.log(c.agents.length + ' agents -> docs/AGENTS.md');
