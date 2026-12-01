---
name: sh-design
description: Design or redesign UI/UX inside the existing design system.
disable-model-invocation: true
---

# /sh-design

- **Purpose:** Design the interface in the project's existing design system.
- **Input:** app + what to design
- **Agents:** solution-architect (structure), m365-developer or another developer agent (implementation); a design/accessibility agent if you installed one (`house.mjs agent register`)
- **When:** "design the GUI", "redesign".
- **Quality gates:** UX
- **Output:** Preview / proposal, after approval the implemented change
- **Done when:** The owner approved the design and an accessibility check passed.

## Steps
1. Produce a preview/proposal first; implement only after the owner says OK.
2. Check accessibility (labels, focus, contrast, keyboard) on the result.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
