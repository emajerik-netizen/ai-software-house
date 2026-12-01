---
name: sh-new
description: Start a new project, feature, SharePoint/SPFx app or Power Automate flow through the AI House SDLC.
disable-model-invocation: true
---

# /sh-new

- **Purpose:** Create a new project / feature / app / flow with a proportionate process.
- **Input:** `project|feature|spfx|sp-app|flow` + description
- **Agents:** business-analyst, solution-architect, m365-developer / power-automate-specialist / backend-developer, qa-tester, tech-writer (by level)
- **When:** New app/feature.
- **Quality gates:** Requirements, Architecture, Implementation, Testing, (Security, UX, Documentation)
- **Output:** Working skeleton/feature + docs + test evidence + owner steps
- **Done when:** Acceptance criteria met, or BLOCKED with open questions.

## Steps
1. Classify the level (a feature is usually L2, a new app L3).
2. If graphify is installed, set it up for a new folder after scaffolding.
3. SPFx: scaffold with the SPFx version/Node used by sibling apps (check a sibling package.json), never newer without architect approval.
4. Run the CEO L2/L3 team (ceo skill section 2) with file ownership.
5. Copy the project memory templates (L3).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
