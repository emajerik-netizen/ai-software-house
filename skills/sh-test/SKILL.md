---
name: sh-test
description: Run all available tests, regression, visual and accessibility checks, and clearly-labeled end-user simulation. Sub-commands visual, regression and a11y extend the QA side; natural language is the default.
disable-model-invocation: true
---

# /sh-test

- **Purpose:** Test an app with evidence - functional tests, and for UI work also visual and accessibility checks.
- **Input:** app + `all | regression | simulate | visual | a11y` (default `all`).
- **Agents:** `qa-tester` (runs and records); `design-director` only for critique of the captured artifacts (never runs the tests itself).
- **When:** "test it", "test-all", before a release, after a UI change ("visual test", "regression", "accessibility audit").
- **Quality gates:** Testing; `accessibility` and `visual-qa` for UI work (see `/sh-design`).
- **Output:** test table with executed evidence (`case | type | command or steps | result | evidence`).
- **Done when:** every criterion has an executed result or a NOT RUN reason; simulations are labelled.

## Sub-commands

| Sub-command | What it does | Works today | Needs |
|---|---|---|---|
| `all` | Typecheck, unit, integration, E2E on local/preview targets | Yes, with the project's own test command | – |
| `regression` | Re-run tests around the changed area and the screens listed in the brief; baseline comparison | Functional regression yes. Pixel baselines: no | Baselines and diff: (available from phase V); a baseline changes only through the owner's approval |
| `simulate` | Persona walks the UI, labelled `SIMULATION - not UAT` | Yes (qa-tester, Playwright MCP) | – |
| `visual` | Capture each screen per theme (light, dark) and viewport (390, 820, 1280 px), compare with the approved reference | Captures as evidence with provenance. Pixel diff: `NOT RUN`. Judging an image needs `vision: true`, otherwise `UNAVAILABLE - owner reviews` | Capture and diff tooling: (available from phase V) |
| `a11y` | Keyboard, focus, names and roles, contrast, text scaling, overflow, reduced motion, forced colours | Manual checks with Playwright MCP, each marked PASS only when run; the contrast ratio is computed | Static measured checks now: `design check tokens` (exact contrast pairs) and `design check a11y-static` (labels, alt, static HTML); the browser runner (`design check a11y`, keyboard walk, focus, targets, reduced motion) is (phase V). Findings: `design finding add` (qa-tester, pristupnost). Screen reader and VoiceOver/TalkBack/Narrator: owner, manual |

## Steps
1. qa-tester runs typecheck, unit and E2E on local or preview targets only. Never production, never live data (copies or fixtures only).
2. For `visual`: build, run locally, load the test data fixture, capture screens per theme and viewport, store the captures with provenance (tool, URL, viewport, theme, state, fixture, time). Label every capture as a capture of the test build, never as a mockup.
3. For `regression`: compare with the approved reference only. If a reference changed, report old and new values and the reason, then stop for the owner's decision. Never update a baseline to make a test pass.
4. For `a11y`: run the checklist of the `qa-tester` agent. Anything not measured is `NOT RUN` with the reason. Screen-reader checks are a manual owner step.
5. Simulation is labelled `SIMULATION - not UAT` and is never a gate PASS on its own.
6. If the work is a UI critique, the `design-director` reviews the captured artifacts (text-only unless `vision: true`).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
