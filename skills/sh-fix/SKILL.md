---
name: sh-fix
description: Fix a bug with root-cause analysis, minimal change, regression test and an independent check when risky.
disable-model-invocation: true
---

# /sh-fix

- **Purpose:** Fix a bug without side effects.
- **Input:** bug description / error message / app
- **Agents:** backend-developer or m365-developer, qa-tester, code-reviewer (L2+ or critical)
- **When:** Bug, crash, wrong behaviour.
- **Quality gates:** Implementation, Testing
- **Output:** Root cause, fix, evidence, files
- **Done when:** The bug is no longer reproducible with evidence, or escalated after 3 cycles.

## Steps
1. Reproduce or locate (graphify query/explain for the symptom).
2. Find the root cause before fixing (systematic debugging).
3. Fix minimally (L0/L1 yourself or one developer agent).
4. Run typecheck/tests; regression around `graphify affected`.
5. 2 failed attempts with evidence: offer cto-advisor (condition B).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
