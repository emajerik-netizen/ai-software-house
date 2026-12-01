---
name: sh-release
description: Release readiness and packaging; deployment is always done by the owner. Uses a project release skill if one is configured in config.releaseSkills.
disable-model-invocation: true
---

# /sh-release

- **Purpose:** Prepare a release.
- **Input:** app
- **Agents:** qa-tester, security-reviewer, code-reviewer, tech-writer
- **When:** "prepare for deployment", "release".
- **Quality gates:** Release
- **Output:** Package + verdict + owner steps
- **Done when:** Release Gate PASS or a list of blockers.

## Steps
1. Check open gates (security/testing).
2. Look up `releaseSkills` in `~/.claude/ai-house/config.json` (map of project glob to skill name). If one matches, use that skill; otherwise produce a release checklist (version bump, changelog, build, smoke test, rollback plan) for the owner.
3. Production deployment, tags and publishing are done by the owner (the guard asks for approval on publish commands).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
