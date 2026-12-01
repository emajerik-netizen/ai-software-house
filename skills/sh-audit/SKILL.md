---
name: sh-audit
description: Security, performance or accessibility audit of an app. Read-only report. Use for "audit", "check security".
disable-model-invocation: true
---

# /sh-audit

- **Purpose:** Audit security / performance / accessibility.
- **Input:** `security|performance|a11y|all` + app
- **Agents:** security-reviewer, code-reviewer (performance); an accessibility or design agent if you have one installed
- **When:** "check security", "audit".
- **Quality gates:** Security, Performance, UX
- **Output:** Audit report with evidence
- **Done when:** Report delivered; nothing changed without approval.

## Steps
1. Scope via graphify (entry points, data access).
2. Run the relevant read-only agents in parallel (max maxParallelAgents).
3. Consolidate, dedupe, rank by severity; critical security findings: propose cto-advisor (condition A).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
