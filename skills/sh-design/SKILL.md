---
name: sh-design
description: Design or redesign UI/UX inside the existing design system.
disable-model-invocation: true
---

# /sh-design

- **Purpose:** Design the interface in the project's existing design system.
- **Input:** app + what to design
- **Agents:** solution-architect (structure); ui-designer (design brief, mockups, previews); m365-developer or another developer agent (implementation). A live install may map the design role to its own existing design agent through its agent configuration; the shipped role name is `ui-designer`.
- **When:** "design the GUI", "redesign".
- **Quality gates:** Design review (owner decision on the preview), UX
- **Output:** Preview / proposal registered with `house.mjs preview add` (see `/sh-preview`), after approval the implemented change
- **Done when:** The owner approved the design in the dashboard and an accessibility check passed.

## Steps
1. Brief the ui-designer for a design brief (tokens, light/dark, loading/empty/error states, accessibility) and one mockup per screen. Preview registration and the owner's decision follow `/sh-preview`.
2. Produce a preview/proposal first; implement only after the owner approves it in the dashboard.
3. When the owner asks for changes, the ui-designer makes a new iteration of the same screen (`--supersedes`). Do not implement a preview that is still `changes-requested`.
4. Check accessibility (labels, focus, contrast, keyboard) on the result, both for the mockup and for the implemented screen.
5. A design approval is not an acceptance of the real app: the implemented screen still needs its own check.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
