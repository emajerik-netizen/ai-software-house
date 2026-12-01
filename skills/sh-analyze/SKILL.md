---
name: sh-analyze
description: Analysis, planning and architecture for a problem or change; deep mode for root-cause or architecture decisions. Read-only. Use for "analyze", "plan", "architecture".
disable-model-invocation: true
---

# /sh-analyze

- **Purpose:** Understand a problem and propose a solution without changing code.
- **Input:** question / problem; `deep` for a deep analysis
- **Agents:** graphify-knowledge-manager, solution-architect, business-analyst; deep: propose cto-advisor
- **When:** "analyze", "design", "plan", "architecture".
- **Quality gates:** Requirements, Architecture
- **Output:** Analysis, plan, risks, open questions (optionally an ADR)
- **Done when:** The owner has a decision-ready recommendation.

## Steps
1. graphify status + query/affected (graphify-knowledge-manager for big repos).
2. solution-architect produces options + recommendation + task plan.
3. deep: build the escalation package (ceo section 5) and ask the owner before calling cto-advisor.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
