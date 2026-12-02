---
name: sh-graph
description: Graphify operations - status, update, impact analysis, benchmark. Use for "update the graph", "what is the impact of change X".
---

# /sh-graph

- **Purpose:** Manage the knowledge graph.
- **Input:** `status|update|impact <X>|benchmark|doctor|setup [<dir>] [--claude]|install`
- **Agents:** graphify-knowledge-manager (light tier) for impact; graphify-setup (light tier) for doctor/setup/install; status/update are deterministic
- **When:** Graph stale, impact analysis.
- **Quality gates:** -
- **Output:** Status / impact list / benchmark record
- **Done when:** Delivered; graph fresh or reported.

## Steps
1. status: `node ~/.claude/ai-house/bin/house.mjs graph`.
2. update: `graphify update .` (no LLM; graphify is an optional third-party tool).
3. impact: graphify-knowledge-manager with `graphify affected`.
4. doctor: `node ~/.claude/ai-house/bin/house.mjs graphify doctor [--json]` - is graphify on PATH (version, install method). Read-only.
5. setup: `house.mjs graphify setup [<dir>]` (graphify-setup) - `.graphifyignore` (never overwritten), `graphify-out/` in `.gitignore`, `graphify update .` (AST only, no LLM), 5 biggest sources; `--claude` (opt-in) also runs `graphify claude install` (writes CLAUDE.md + .claude/settings.json hooks, changed files are printed).
6. install: only when graphify is missing and only after the owner approved: `house.mjs approval request install "Install graphify" --package graphifyy --reason ".."`, owner decides (Control Center or chat, literal words), then `house.mjs graphify install` (uv, else pipx, else pip --user; no sudo, no shell; verified with `graphify --version`).
7. benchmark: only on explicit request; comparable task with/without the graph, same model; record via `house.mjs benchmark add`.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
