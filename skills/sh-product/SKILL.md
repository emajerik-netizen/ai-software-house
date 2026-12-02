---
name: sh-product
description: Factory product (Extension 4) - start a NEW multi-platform app as a product (team plan, plan approval, lock), show its readiness in plain words, and hand it over (P2, not available yet). Not for changes in an existing project.
disable-model-invocation: true
---

# /sh-product

- **Purpose:** Run a new app as a product: a team plan, gates, evidence and readiness, so that "done" is checked and not claimed.
- **Input:** `new <target>` (targets with data in P1: android, windows, m365; web and backend data only; ios, cross-platform, database and AI come later), `status [<product-id>]`, `handover` (P2).
- **Agents:** solution-architect (level, technology), business-analyst (L3+), the platform developer agent (implementation), qa-tester, security-reviewer (only when auth, data or PII is touched), code-reviewer, tech-writer (declared documents).
- **When:** "new Android app", "is it ready?", "status of the app", "hand it over".
- **Quality gates:** the plan approval first, then the gates of the level (see `status`).
- **Output:** product id, the plan in plain lines, the two readiness labels, owner steps.
- **Done when:** `status` shows what the owner asked about, or lists the blockers with an owner step for each.

Commands run as `node ~/.claude/ai-house/bin/house.mjs ...`. Exit codes: 0 ok / PASS, 1 refused / FAIL / not ready, 2 usage error or not available yet, 4 a background run is still running.

## Two readiness labels (the owner sees these words)

| Label | Means | Requires |
|---|---|---|
| **kód overený** (code verified) | the build and the tests ran with fresh evidence, and the required reviews exist | all mandatory CODE gates PASS and not stale |
| **pripravené na odovzdanie** (ready for handover) | the code is verified and the app is packaged, checked by the owner on the real app, and released | code verified + all mandatory DELIVERY gates + owner release approval for the current version |

- "Pripravené" is never claimed from a simulation, from an agent's own statement alone, or from an approved mockup.
- A level L3/L4 product cannot reach "pripravené na odovzdanie" before P2, because the SBOM, licence, rollback and handover tools do not exist yet. Say so to the owner.
- The score in percent is derived from the gate weights. It is not a quality measure.
- A result becomes STALE when the code changes. Run the gate again after a change.

## Sub-commands

### `new <target>`
There is no single `new` command. Run these steps in order:

1. Classify the level. Factory gates apply from L2 up. For L0-L1, do the work directly and say that the factory is not used. Ask the owner only if the level is unclear.
2. Create the product: `product init --name "<name>" --root <folder> --targets <target> --level L2 [--ui]`. It prints `PRODUCT <id>`. The folder must exist. Home, the filesystem root and the Claude folder are refused.
3. Make the plan: `team plan --product <id> --level L2 [--ui] [--auth-data-pii] --json`. Read `planHash` and `commandsHash` from the output.
   - Exit 1 = BLOCKED. Show the owner the reason and the hint. Do not work around it.
4. Show the owner the plan in plain lines: team, gates for the level, which standard commands will run. Show the raw argv only when he asks.
5. Ask for plan approval: `approval request plan "<title>" --product <id> --commands-hash <hash> --plan-hash <hash> --reason ".." --risks ".." --alternatives ".."`.
6. The owner decides in the Control Center (`house.mjs dashboard`, Approvals), or in chat: `approval record <id> APPROVED --via chat --quote "<his words>"`. A chat decision is recorded only with his literal words. Never record a decision he did not make.
7. Lock: `product lock <id> --approval <approval-id>` (main session only). It is refused if the plan changed (PLAN_HASH mismatch), if the approval is not APPROVED, or if it was already used.
8. Delegate the work per the team plan. Evidence (build, tests, package) comes from `exec` only, see "Evidence" below.

Custom commands are not available. Only the built-in standard commands can be locked.

### `status [<product-id>]` (read-only)
1. `readiness --product <id>` shows the two labels, the score, every gate with its state and what blocks it. Exit 0 only when ready for handover. It writes `readiness.json` into the product store, not into the project.
2. `gate list --product <id>` shows each gate with its last evidence.
3. `product status <id>` shows the phase, level, targets and whether the evidence chain is intact.

Gates in plain words:

| Gate | What the owner sees |
|---|---|
| requirements, architecture, docs | a document exists and is named with `--ref` (declared) |
| environment | the required tools are installed on this computer (`env`) |
| build | the app builds with the locked command (exec) |
| unit-tests | the tests ran, a fresh report exists, none failed (exec) |
| code-review, security | an independent agent reviewed it (agent-review) |
| visual-qa | the owner opened the real app on a device and confirmed it (dashboard) |
| design-review | the owner approved the design preview, or an independent review passed (UI products) |
| package, checksums | an installable package was built and its SHA-256 recorded (exec) |
| release | the owner approved this version for handover (dashboard) |
| sbom, licences, rollback, handover | P2 tools; shown as BLOCKED until then |
| signing | optional; only the owner decides in the dashboard; never automated |

### `handover` (P2 - not available yet)
The handover command and the handover document are part of slice P2. Until then, do not create a handover document as evidence and do not tell the owner the product can be handed over. Say that handover is not available yet and show `status` instead.

## Environment BLOCKED

1. `env --product <id>` checks the catalog tools only. Nothing is installed.
2. Missing tools are printed with a hint: source, version, size and, if known, a command.
3. Show the hint to the owner and ask. Installing needs his approval. Never run an install command yourself, and never install with a package manager on your own.
4. After the owner installs a tool, run `env --product <id>` again.

## Evidence: how builds and tests are run

**Primary path:** `exec run --product <id> --gate <build|unit-tests|package>`, started with the Bash tool `run_in_background: true` for long builds. Read the output when the run finishes. It prints `RUN <runId>`, `GATE <g> EVIDENCE <type>`, `VERDICT PASS|FAIL [reason]`, `EXIT`, `DURATION`, `LOG <path>`, `TESTS <n>` (if a parser exists), `ARTIFACT <path> <sha256> <bytes>` and the last 30 redacted log lines.
- No command after `--` = the locked command of the gate. A command after `--` is ad-hoc: recorded with its argv and satisfies no gate.
- `--timeout <min>`: 1-180. Defaults: build and unit-tests 30, package 60.

**Fallback** (if a background tool call is not possible):
1. `exec start --product <id> --gate build` prints `RUN <runId>`.
2. `exec wait <runId> --product <id> --max 100`. Exit 4 = still running; call it again.
3. `exec status <runId> --product <id>` shows the state at any time.

**Checksums:** `exec checksums --product <id>` takes SHA-256 of the latest successful package. It needs a PASS `package` first.

**Failure reasons to report:** exit-code, no-artifact, no-report, no-tests-ran, tests-failed, timeout, command-not-found, runner-lost, stale-during-run (the files changed while it ran, so the result counts only half).

Stop after 3 failed attempts and escalate, as in the CEO playbook.

## Evidence agents may write

| Type | Command | Gates it can satisfy | Notes |
|---|---|---|---|
| `agent-review` | `gate set <gate> PASS\|FAIL --product <id> --type agent-review --note "<short summary>"` | code-review, security, design-review | counts only if the hook attests the reviewer. Independence from the builder is checked only against ATTESTED build / unit-tests records; if those were not attested readiness shows the warning "builder unknown" (independence not proven) - so run `exec run` through the Bash tool so it is attested, and never review a version you built |
| `declared` | `gate set <gate> PASS --product <id> --type declared --ref <file inside the product folder>` | requirements, architecture, docs | the file's SHA-256 is recorded and re-checked; a later change makes it stale |
| `simulation` | `gate set <gate> PASS\|FAIL --product <id> --type simulation --note "..."` | none | counts for nothing; never acceptance or UAT; always label it SIMULATION |
| `env-probe` | `env --product <id>` only | environment | |

Not available to agents:
- Build, test and package PASS: only through `exec` (`local-build`, `local-run`, `cross-build`).
- `manual-owner` (acceptance, design decision, N/A decision): only the owner in the Control Center.
- `ci` (imported CI results): P2.
- N/A on a mandatory gate: only the owner in the Control Center, with a reason.

## Owner statement (Slovak, to copy)
- "Appka je kód overený, keď prešiel build a testy a sú hotové požadované kontroly. Pripravená na odovzdanie je až vtedy, keď ju skontrolujete na skutočnom zariadení a schválíte vydanie v Control Center."
- "Nič sa neinštaluje bez vášho súhlasu. Ak chýba nástroj, ukážem vám, čo a odkiaľ treba nainštalovať."

## Guardrails
- Do not claim a label that `readiness` does not show.
- Do not write approvals or decisions the owner did not make. Do not mark a gate N/A yourself.
- Do not edit the product store or the evidence files by hand. Edit and Write on them are denied by the guard; a hand-made change would break the evidence chain.
- Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`, section 8) for briefs, file ownership and the final report.
