---
name: sh-flow
description: Design or optimize a Power Automate flow.
disable-model-invocation: true
---

# /sh-flow

- **Purpose:** Design or optimize a flow.
- **Input:** `create|optimize` + app/flow
- **Agents:** power-automate-specialist, business-analyst (process), security-reviewer (if data access)
- **When:** "flow", "Power Automate", "approval process".
- **Quality gates:** Architecture, Implementation (NOT RUN in the portal), Security
- **Output:** Build/optimization guide + app contract + owner test steps
- **Done when:** The owner can build it without guessing.

## Steps
1. Read the app side and existing flow docs.
2. power-automate-specialist: guide with trigger conditions, concurrency, scopes, idempotency, licensing.
3. Never print or regenerate flow URLs; keep them in local, git-ignored files.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
