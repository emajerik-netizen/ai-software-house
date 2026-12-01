---
name: sh-test
description: Run all available tests, regression and clearly-labeled end-user simulation.
disable-model-invocation: true
---

# /sh-test

- **Purpose:** Test an app with evidence.
- **Input:** app + `all|regression|simulate`
- **Agents:** qa-tester
- **When:** "test it", before a release.
- **Quality gates:** Testing
- **Output:** Test table with executed evidence
- **Done when:** Every criterion has an executed result or a NOT RUN reason.

## Steps
1. qa-tester runs typecheck/unit/E2E on local/preview targets only.
2. Simulation is labeled SIMULATION - not UAT.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
