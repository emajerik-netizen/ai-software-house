---
name: sh-escalate
description: Prepare and request escalation to the cto-advisor with a compact escalation package; asks the owner first unless they explicitly requested it. Use for "ask the expert", "escalate".
---

# /sh-escalate

- **Purpose:** Escalate to the strongest advisor with minimal context.
- **Input:** problem
- **Agents:** cto-advisor
- **When:** Conditions A-D from the cto-advisor agent.
- **Quality gates:** -
- **Output:** Diagnosis + plan from the advisor
- **Done when:** The owner is informed of the result.

## Steps
1. Check conditions A-D; if none apply and the owner did not ask, do not escalate.
2. Build the package (ceo section 5) with a graph excerpt.
3. Ask the owner (one sentence) unless explicitly requested; then call cto-advisor. A model more expensive than the configured `advisorModel` is always an approval request (`house.mjs approval request advisor ...`).
4. Implementation goes to cheaper agents; record the outcome via `house.mjs fable-outcome <task> success|partial|fail`.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
