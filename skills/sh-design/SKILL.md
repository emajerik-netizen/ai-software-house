---
name: sh-design
description: Design or redesign UI/UX inside the product's design system - visual direction, design system, screen inventory and mockups, handoff specs, design critique and status. Natural language is the default; this skill is an optional shortcut.
disable-model-invocation: true
---

# /sh-design

- **Purpose:** Design the interface with a documented direction, a screen inventory with user scenarios, mockups for owner review, and a handoff spec before any implementation.
- **Input:** product + what to design + sub-command (optional; default `screens`).
- **Agents:** `ui-designer` (author: brief, `design/` files, mockups, handoffs); `design-director` (senior: direction, critique, gate recommendation - never the author); developer agent (implementation, from the handoff). A live install may map the design roles to its own design agents through `factory.local.json`; the shipped role names are `ui-designer` and `design-director`.
- **When:** "design the GUI", "redesign", "new app with screens", "dashboard", "UX", "vzhľad", any task that creates or changes UI (see the CEO playbook, section 2a).
- **Quality gates:** `design-direction` (L2 note, L3+ owner decision), `design-quality` (L2 note, L3+ owner final approval), `accessibility` (measured checks). The gates are derived by `house.mjs design status --product <id>` from findings, checks, assessments and owner approvals; browser checks (focus, keyboard, touch targets, responsive, visual diff) arrive with phase V and stay NOT RUN (the gate is BLOCKED) until then.
- **Setup:** `house.mjs design init --product <id> [--platforms web,android] [--profile default|enterprise|consumer|mobile] [--threshold 75]` writes only the needed `design/` files. Register artifacts with `preview add --artifact concept|wireframe|mockup|tokens|brand [--direction <slug>] [--set <slug>] [--set-label "<text>"]`. Designs are grouped into design sets (default: one per Claude session; `--supersedes` inherits the set), shown as separate sections per app in the Design Studio.
- **Output:** `design/` files (see the templates in `ai-house/templates/design/`), previews registered with `house.mjs preview add` (see `/sh-preview`), handoff specs per screen.
- **Done when:** the owner approved the visual direction and the final design in the dashboard, every screen in `SCREENS.md` has a scenario, every implemented screen has a handoff, and the critique and accessibility results are recorded (or marked NOT RUN with the reason).

## Sub-commands

| Sub-command | What it does | Works today | Needs |
|---|---|---|---|
| `direction` | Product brief, 2-3 concepts of ONE key screen, recommendation, owner choice (concept set) | Concepts as previews; owner decision in the preview tab | Director review: agent installed in the live setup; gate: `design assess --mode direction` (director note) or the owner's concept-set approval |
| `system` | Tokens (colours, type, spacing, radius, focus, motion), component list, light/dark, contrast check | Tokens and component list as files written by the ui-designer | `house.mjs design check tokens|a11y-static --product <id>` (contrast pairs declared in `design/tokens/contrast-pairs.json`, hard-coded colour literals, unknown tokens) |
| `screens` | `SCREENS.md` inventory with scenarios and states, one mockup per screen | Yes (`preview add`, owner decision) | – |
| `handoff` | `design/handoff/<screen>.md` for each screen going to implementation | Writing the file; `Deviation:` lines | `house.mjs design handoff <screen> --product <id>` (validates sections, approved previews with sha256, tokens) |
| `critique` | Independent review of real artifacts, findings, DQS (assessed part), gate recommendation | Only with the director agent installed in the live setup, and with `vision: true` or the owner's review | `design finding add`, `design assess`, `design score`; visual diff and browser checks: (available from phase V) |
| `status` | Where the design is: phase, gates, DQS, findings, Design Definition of Done | `house.mjs design status --product <id> [--json]` | Full Design Studio view: (available from phase E3) |

Mapping of the requested skill names (natural language works for all of them):

| Requested name | Sub-command | Note |
|---|---|---|
| `/design-product` | `direction` | product brief, audience, DESIGN.md |
| `/design-concept` | `direction` | concept set for one key screen |
| `/design-system` | `system` | tokens and components |
| `/design-ui` | `screens` | mockups per screen |
| `/design-ux` | `screens` | scenarios, information architecture, SCREENS.md |
| `/brand-design` | `direction` | brand folds into the direction approval (no separate brand approval unless the owner asks) |
| `/design-review` | `critique` | |
| `/design-critique` | `critique` | alias of `/design-review` |
| `/design-handoff` | `handoff` | |
| `/design-status` | `status` | |
| `/redesign` | `screens` with redesign | starts from the existing screens; new previews supersede the old ones; a DESIGN-DECISIONS entry records why |
| `/design-report` | `status` with report | one-page summary for the owner |
| `/visual-test` | `/sh-test visual` | |
| `/visual-regression` | `/sh-test regression` | |
| `/accessibility-audit` | `/sh-test a11y` | |

## Steps (by level, from the CEO playbook section 2a)
1. **L0 text/CSS fix:** no design agents. Run only the token/contrast check if it exists; otherwise state what changed.
2. **L1 small UI:** `ui-designer` writes or updates the affected screen in `SCREENS.md` and registers one preview if the owner should decide.
3. **L2:** `ui-designer` writes `SCREENS.md`, the tokens, one mockup per screen and the handoff. The owner approves the mockups in the dashboard. The developer implements only from an approved preview and its handoff. `design-director` critique runs when `vision: true` or the owner reviews.
4. **L3+:** the full sequence: discovery (business analyst), scenarios, information architecture, wireframes, 2-3 concepts of one key screen, the owner's direction choice, hi-fi mockups, system, interaction and accessibility notes, director review, implementation, runtime screenshots, comparison, correction loop (max 3 cycles), final design gate and the owner's final approval.
5. Design and architecture can run in parallel: design writes `design/**`, architecture writes `docs/decisions/**`.
6. Do not brief a developer for a new screen without a `SCREENS.md` scenario line and the product's visual rules.
7. A design approval is not an acceptance of the real app. The implemented screen needs its own visual and accessibility check (`/sh-test`).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
