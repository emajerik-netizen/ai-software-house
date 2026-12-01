---
name: sh-refactor
description: Refactor code structure safely, step by step.
disable-model-invocation: true
---

# /sh-refactor

- **Purpose:** Clearer code without changing behaviour.
- **Input:** app / file
- **Agents:** backend-developer or m365-developer, code-reviewer, qa-tester
- **When:** "refactor", "split this up".
- **Quality gates:** Implementation, Testing
- **Output:** Refactored code, evidence of unchanged behaviour
- **Done when:** Behaviour preserved with evidence.

## Steps
1. solution-architect or developer: assessment, plan, owner OK, then small steps each with typecheck + preview/tests.
2. code-reviewer on the result; qa-tester regression.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
