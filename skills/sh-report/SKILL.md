---
name: sh-report
description: Reports from real telemetry - tokens per agent/model/project, efficiency, advisor-model usage, costs as API-equivalent (never billed), time savings. Use for "show agent efficiency", "why do we use so many tokens".
---

# /sh-report

- **Purpose:** Report from measured data with quality labels (MEASURED/DERIVED/ESTIMATED/MANUAL/UNAVAILABLE).
- **Input:** `tokens|cost|efficiency|agents|fable|time` + period
- **Agents:** none; optionally a light-tier agent for root-cause analysis of consumption
- **When:** Questions about consumption, efficiency, advisor usage.
- **Quality gates:** -
- **Output:** Report + recommendations
- **Done when:** Delivered with data quality labels.

## Steps
1. Run `node ~/.claude/ai-house/bin/house.mjs report <kind> [--days N]`.
2. Interpret: top consumers, repeated inefficient calls, excessive reads; recommendations.
3. Never present the API-equivalent price as paid; show N/A where unavailable.
4. Point to the Control Center (`house.mjs dashboard`) for details.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
