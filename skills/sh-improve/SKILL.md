---
name: sh-improve
description: Monthly continuous-improvement review of the agent ecosystem - unused agents, duplicate competences, wrong model assignments, token hogs, unnecessary escalations. Recommendations only.
disable-model-invocation: true
---

# /sh-improve

- **Purpose:** Regular review of the ecosystem.
- **Input:** period (default 30 days)
- **Agents:** none or one light-tier agent for summarizing
- **When:** Once a month or on request.
- **Quality gates:** -
- **Output:** Recommendations document
- **Done when:** The owner decides.

## Steps
1. `node ~/.claude/ai-house/bin/house.mjs report improve --days 30`.
2. Write recommendations to `~/.claude/ai-house/docs/improvements/<date>.md`.
3. Never change prompts, security rules or model strategy without owner approval.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
