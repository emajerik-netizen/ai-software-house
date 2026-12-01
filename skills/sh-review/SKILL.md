---
name: sh-review
description: Independent code review of current changes.
disable-model-invocation: true
---

# /sh-review

- **Purpose:** Independent review of changes.
- **Input:** path / diff / app
- **Agents:** code-reviewer (+ security-reviewer if authentication/data is involved)
- **When:** Before a release, after L2+ work.
- **Quality gates:** Implementation
- **Output:** Findings by severity + verdict
- **Done when:** All critical/high findings fixed or accepted by the owner.

## Steps
1. Collect the diff (git diff or changed files list).
2. code-reviewer gets the code, not your conclusions.
3. Fix confirmed findings via a developer agent, re-review critical ones.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
