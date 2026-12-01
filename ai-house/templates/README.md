# Project memory templates (AI Software House)

Copy into `<project>/docs/` only what the project needs. Small project: PROJECT + DECISIONS + TASKS.
Never put passwords, tokens, flow URLs or unnecessary personal data here.

| File | When | Owner (writes) | Others |
|---|---|---|---|
| PROJECT.md | always | CEO (main session) | read |
| DECISIONS.md (+ decisions/ADR-NNN-*.md) | always | solution-architect (ADR), CEO (log) | read |
| TASKS.md | always | CEO | agents only propose in the handoff |
| REQUIREMENTS.md | L2+ | business-analyst | read |
| PROCESSES.md | processes/flows | business-analyst, power-automate-specialist (technical part) | read |
| ARCHITECTURE.md, DATA-MODEL.md | L3+ | solution-architect | read |
| SECURITY.md | L3+ or sensitive data | security-reviewer (proposal via handoff) -> CEO writes | read |
| TEST-PLAN.md, TEST-RESULTS.md | L2+ | qa-tester | read |
| RISKS.md | L3+ | CEO | propose |
| CHANGELOG.md, DEPLOYMENT.md, HANDOVER.md | before a release | tech-writer | read |

Rule: one file = one writing agent at a time. Parallel agents never write to the same document.
