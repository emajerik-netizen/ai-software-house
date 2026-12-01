---
name: sh-docs
description: Write or update documentation, handover and changelog.
disable-model-invocation: true
---

# /sh-docs

- **Purpose:** Documentation and handover.
- **Input:** app + document type
- **Agents:** tech-writer
- **When:** "document this", "handover".
- **Quality gates:** Documentation
- **Output:** List of updated docs
- **Done when:** A reader can act without asking.

## Steps
1. Collect handoffs/changes (no full project read).
2. tech-writer writes the docs from `~/.claude/ai-house/templates`.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
