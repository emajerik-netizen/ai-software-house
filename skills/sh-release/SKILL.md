---
name: sh-release
description: Release readiness and packaging; deployment is always done by the owner. Uses a project release skill if one is configured in config.releaseSkills. For Factory products (Extension 4) also check, readiness and package sub-commands.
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

## Factory products: `check`, `readiness`, `package`

Use these for a product created with `/sh-product new` (Factory, Extension 4). Commands run as `node ~/.claude/ai-house/bin/house.mjs ...`. Exit 0 = PASS / ready, 1 = FAIL / not ready, 2 = usage error, 4 = background run still running. Gate meanings and the two labels ("kód overený", "pripravené na odovzdanie") are in `/sh-product`.

1. **`check`** - verify the code. Runs the two CODE gates that come from `exec`, then shows what is still missing:
   - `exec run --product <id> --gate build`, then `exec run --product <id> --gate unit-tests` (use the Bash tool with `run_in_background: true` for long runs; fallback `exec start` + `exec wait <runId> --product <id> --max 100`).
   - `gate list --product <id>` for the remaining gates and their owners.
   - Report the VERDICT and the TESTS line of each run. A FAIL names its reason (for example tests-failed, no-report, timeout). Do not claim a PASS that the output does not show.
2. **`readiness`** - read-only summary: `readiness --product <id>`. Exit 0 means ready for handover. Exit 1 lists the blockers. Show the owner the blockers and the owner step for each one, for example "release approval (Control Center)" or "real-app check (Control Center)".
3. **`package`** - build the installable package and record its checksums:
   - `exec run --product <id> --gate package` (default timeout 60 min).
   - `exec checksums --product <id>` - SHA-256 of the artifacts of the latest successful package. Fails with EXEC_NO_PACKAGE if no package run passed.
   - Report each `ARTIFACT <path> <sha256> <bytes>` line. An `exec run` line marked "(existing, not rebuilt)" was not produced by that run; say so to the owner.
   - Unsigned only. Signing is never automated; the owner decides it in the Control Center.
   - SBOM, licences, rollback and handover are P2 and are shown as BLOCKED (tool not yet available) for L3/L4 products.

Release approval and the real-app check are owner decisions, made in the Control Center or by the owner's literal words in chat (only the main session records a chat decision, with --quote). A subagent never records them. A release approval counts only for the version it was given for.

## Steps (general release, any project)
1. Check open gates (security/testing).
2. Look up `releaseSkills` in `~/.claude/ai-house/config.json` (map of project glob to skill name). If one matches, use that skill; otherwise produce a release checklist (version bump, changelog, build, smoke test, rollback plan) for the owner.
3. Production deployment, tags and publishing are done by the owner (the guard asks for approval on publish commands).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
