---
name: sh-status
description: Show the status of the AI Software House - current project, mode, agents, telemetry health, Graphify freshness, open tasks and running agents. Use for "status", "what is running", "is monitoring working".
---

# /sh-status

- **Purpose:** Quick overview without LLM analysis.
- **Input:** optional `agents|telemetry|graph|project`
- **Agents:** none (deterministic)
- **When:** "what is the status", "is the activity log working".
- **Quality gates:** -
- **Output:** Short status table
- **Done when:** Delivered.

## Steps
1. Run `node ~/.claude/ai-house/bin/house.mjs status` (deterministic summary).
2. Summarize in a few lines; mention anything STALE or OFF.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
