---
name: sh-graph
description: Graphify operations - status, update, impact analysis, benchmark. Use for "update the graph", "what is the impact of change X".
---

# /sh-graph

- **Purpose:** Manage the knowledge graph.
- **Input:** `status|update|impact <X>|benchmark`
- **Agents:** graphify-knowledge-manager (light tier) for impact; status/update are deterministic
- **When:** Graph stale, impact analysis.
- **Quality gates:** -
- **Output:** Status / impact list / benchmark record
- **Done when:** Delivered; graph fresh or reported.

## Steps
1. status: `node ~/.claude/ai-house/bin/house.mjs graph`.
2. update: `graphify update .` (no LLM; graphify is an optional third-party tool).
3. impact: graphify-knowledge-manager with `graphify affected`.
4. benchmark: only on explicit request; comparable task with/without the graph, same model; record via `house.mjs benchmark add`.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
