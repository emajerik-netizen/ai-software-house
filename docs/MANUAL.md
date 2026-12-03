# AI Software House - user manual

## 1. How to use it (zero-command workflow)

1. Open a project in VS Code, in a terminal (`claude`) or in the **Code** tab of Claude Desktop. Plain Chat in Claude Desktop and claude.ai do not know AI House because they do not read `~/.claude`.
2. Open a new chat.
3. Describe what you want in a normal sentence.

You activate nothing. At session start the `SessionStart` hook runs automatically (no LLM, well under a second). It detects the project, mode, Graphify state and activity-log state, and puts one line into the context, for example:

```
[AI House] project=code/my-app · mode=BALANCED · orchestration=ON · graphify=STALE (15 h) · activity-log=ON
```

The main session then acts as the **CEO** following the AI House block in `~/.claude/CLAUDE.md`:
- classifies the task L0-L4,
- chooses the minimum number of agents,
- delegates, verifies and answers in your configured language.

### Example requests

| You write | What happens |
|---|---|
| Fix this bug ... | L1: the CEO alone or one developer, a test, an independent check if risky |
| Create a new SharePoint app ... | L3: business-analyst -> solution-architect -> m365-developer -> qa-tester + code-reviewer + security-reviewer -> tech-writer |
| Add an approval process ... | L2/L3: business-analyst (process) + power-automate-specialist + developer + QA |
| Check the app's security | security-reviewer (read-only) |
| Optimize this Power Automate flow | power-automate-specialist |
| Build the Android / Windows / iOS app | android-developer / windows-developer / ios-developer |
| Test the application | qa-tester (local / preview only, never production) |
| Analyze this problem with the expert | cto-advisor (an explicit request means no extra question) |
| Show me agent efficiency | `/sh-report agents` and the Control Center |
| Why do we use so many tokens | `/sh-report tokens` with recommendations |

## 2. Manual control (optional)

| I want | Say / command |
|---|---|
| ECO / BALANCED / MAX | "switch to ECO" or `/ceo mode eco` (writes `~/.claude/ai-house/config.json`) |
| A specific agent | "use the security-reviewer agent" |
| A specific model tier | "do it on the standard tier" (tiers: top, senior, standard, light) |
| No subagents | "no agents" (this session) |
| No Graphify | "no graphify" |
| Orchestration off in a project | "turn off orchestration for this project" -> `<project>/.claude/ai-house.json` `{"orchestration": false}` |
| Activity log off in a project | `{"activityLog": false}` in the same file |
| Everything off for one session | run `AI_HOUSE=off claude` (orchestration) or `AI_HOUSE_TELEMETRY=0 claude` (activity log) |
| Status | `/sh-status` or "what is the AI House status?" |

Shortcuts (all optional): `/ceo`, `/sh-new`, `/sh-fix`, `/sh-analyze`, `/sh-flow`, `/sh-design`, `/sh-review`, `/sh-audit`, `/sh-test`, `/sh-refactor`, `/sh-docs`, `/sh-release`, `/sh-status`, `/sh-report`, `/sh-graph`, `/sh-escalate`, `/sh-dashboard`, `/sh-improve`.

The `sh-` prefix is deliberate: `/review`, `/plan`, `/init`, `/security-review` and `/cost` are built-in Claude Code commands.

## 3. Configuration (`~/.claude/ai-house/config.json`)

| Key | Default | Meaning |
|---|---|---|
| `language` | `en` | `en` or `sk`: language of hook messages and of the CEO's answers |
| `mode` | `BALANCED` | `ECO`, `BALANCED`, `MAX` |
| `orchestration` | `true` | global switch of the CEO rules |
| `activityLog` | `true` | the local activity log (see README, Privacy). Alias: `telemetry` |
| `graphify` | `true` | Graphify-first (needs the optional graphify tool) |
| `advisorModel` | top tier | model of the `cto-advisor` agent. A more expensive model is an opt-in and needs your approval (kind `advisor`). Run the installer again after changing it |
| `maxParallelAgents` | `3` | parallel agents |
| `retentionDays` | `90` | the activity log older than this is deleted at session start |
| `projectRoots` | `[]` | `[{"path": "~/code", "group": "code"}]`: sub-folders are projects keyed `group/name`. Without it the project key is `other/<git root name>` |
| `dashboard` | `{port: 4520, openBrowser: true}` | Control Center |
| `releaseSkills` | `{}` | `{"<project glob>": "<skill>"}` used by `/sh-release` |
| `disabledProjects` | `[]` | project keys with orchestration off |

## 4. Modes

- **ECO:** the CEO does most work itself. Only light and standard tier agents, no optional reviews. The expensive advisor only on explicit request.
- **BALANCED** (default): routing by level.
- **MAX:** independent code review for L1+, security for L2+, broader tests. The advisor is proposed more readily, still always with approval.

## 5. What you always approve

Production deployment, granting permissions, deleting production data, destructive SQL, installing MCP servers and unknown packages, paid or extra usage, a major architecture change, and the advisor (unless you asked for it explicitly).

Part of these rules is enforced technically by the `guard.mjs` hook, which triggers the native Claude Code confirmation dialog or blocks the operation. See SECURITY.md.

## 6. AI Agent Control Center

Start it with `~/.claude/ai-house/bin/aih dashboard` (background + browser; `--stop` stops it) or `/sh-dashboard`; `node ~/.claude/ai-house/bin/house.mjs dashboard` runs it in the foreground. "How far are the agents?" - ask the CEO or run `aih agents`. It listens on `127.0.0.1:4520` only. It shows:
- live agents, the organization chart, tasks and sessions,
- tokens and the API-equivalent price, advisor usage, Graphify,
- quality and approvals, settings.

Every number carries a quality label. The metrics are described in METRICS.md.

- **Time savings:** the CEO opens a work item for L2+ tasks with an AI estimate of the effort without AI. You can overwrite it with your own baseline (MANUAL), add review time, quality 1-5 and UAT.
- **Efficiency:** an agent score with a visible formula and weights you can set. With fewer than 5 runs it shows "insufficient data". Routing does not use the score.
- **Approvals:** requests from the CEO (advisor, production, permissions, MCP, migrations, ...) are approved or rejected with a button. It is a recorded consent; native Claude Code confirmations remain.
- **Settings:** mode, switches, parallel agents, agent model, disabling and enabling an agent, viewing a prompt, audit, restore from backup and export.
  - Agent changes apply from a **new** session.
  - Before each change the file is backed up to `~/.claude/ai-house/backups/` and the change is written to `audit.jsonl`.
  - Automatic advisor approval cannot be enabled from the GUI.

## 7. Project memory

For L3 (and L2 when needed) the CEO copies the templates from `~/.claude/ai-house/templates/` into the project's `docs/`. Who writes which document is defined in `templates/README.md`.

## 8. Adding your own agents

1. Create `~/.claude/agents/<name>.md` (frontmatter `name`, `description`, `tools`, `model`).
2. Register it in the organization: `node ~/.claude/ai-house/bin/house.mjs agent register <name> --dept engineering --level 3`. This writes `~/.claude/ai-house/org.custom.json` (never overwritten by upgrades). The CEO routing and the dashboard read the merged org.
3. Refresh the catalog: `node ~/.claude/ai-house/bin/catalog.mjs`.

The installer never touches files outside its manifest. If you already have an agent with the same name as a shipped one, the installer skips it and reports it, or you can use `--prefix aih-`.

## 9. Install, upgrade, uninstall

```
./install.sh --dry-run        # print the plan, write nothing
./install.sh                  # install
./uninstall.sh --dry-run
./uninstall.sh                # remove what the manifest lists, restore backups
```

Details are in the README. A backup of every file the installer changes is stored in `~/.claude/backups/ai-house-<timestamp>/` together with a `restore.sh`.

## 10. Factory: products, team plan, approvals and models (P1a)

**Status (P1a):** product records, the team plan, plan approvals, the guard and model checks work. Evidence and readiness (builds, tests, packages, labels) are in section 11 (P1c). Previews and the Factory tab come in later slices. A product is ready only when `readiness` says so (section 11).

Commands below run as `node ~/.claude/ai-house/bin/house.mjs ...`.

### 10.1 Product and team plan
1. Create the product record: `product init --name "<name>" --root <folder> [--product-path <sub-folder>] [--targets android,windows,m365] [--level L2] [--ui]`. The folder must exist; your home folder, the filesystem root and `~/.claude` are refused.
2. Other product commands: `product list`, `product status <id>`, `product set <id> key=value`, `product archive <id>`.
3. Make the plan: `team plan --product <id> --level L2 [--ui] [--auth-data-pii]`. It shows the team, one line per gate, and the standard commands (the argv is under "advanced"). Add `--json` to get the `commandsHash` and `planHash` for step 4. If you later change the level, UI flag, targets or the auth/data/PII flag, the lock is cleared and the plan needs a new approval.
   - Exit 0: plan produced. Exit 1: BLOCKED (the reason and a hint are printed; fix it and run again). Exit 2: usage error.
   - Targets with data in P1a: Android, Windows and M365. Web and backend have data only. iOS, cross-platform, database and AI come later.
   - Custom commands (`--command`) are not available yet. Commands come from the built-in profiles.
4. Ask for plan approval: `approval request plan "<title>" --product <id> --commands-hash <hash> --plan-hash <hash> --reason ".." --risks ".." --alternatives ".."`.
5. Decide: in the Control Center (`house.mjs dashboard`, Approvals), or in chat with `approval record <id> APPROVED --via chat --quote "<your words>"`.
6. Lock the commands: `product lock <id> --approval <approval-id>`. It works only with an approved plan, and only for the approval's exact commands. Only the main session can do it.

### 10.2 Approvals (v3)
| Kind | Decided in | Effect |
|---|---|---|
| `plan` | Control Center or chat | locks the standard commands of one product |
| `design` | Control Center or chat | design review of one preview only, never visual QA |
| `acceptance` | Control Center (preferred) or chat | you checked the real app on the real device |
| `release`, `signing`, `production`, `permissions` | Control Center (preferred) or chat | as the kind says; a design `final` / `baseline` stage may also be decided in chat |
| `advisor` (`fable` is still accepted) | Control Center or chat | permission to use a more expensive advisor |
| `install` (needs `--package graphifyy`) | Control Center or chat | permission to install that one PyPI package with `house.mjs graphify install`; single use, valid 7 days |
| `max-mode`, `mcp`, `architecture`, `destructive`, `migration`, `extra-usage`, `other` | Control Center or chat | as before |

- Every kind can be decided in chat (owner decision 2026-12-02); the Control Center stays preferred. Chat needs your literal words (`--quote`, an empty quote is refused); the decision is stored with `decidedVia: chat` and the quote, shown as `channel: chat` in readiness, and it is MANUAL-UNVERIFIED. The same binding rules apply (version/rev, sha, product). Agents can never record decisions (the guard denies `approval record`); only the main session does.
- The assistant is instructed to record a chat decision only with your literal words; this is not technically enforced (MANUAL-UNVERIFIED). A chat approval cannot lock custom commands.
- Each decision is stored with its channel (`decidedVia`: gui or chat). Showing the channel in the Approvals list is planned (P1b/P1c), not implemented yet. If you see a decision you did not make, do not rely on it and check the activity log.

### 10.3 Models: gateways and a single model
Anthropic-only installs are unchanged. For a gateway (`ANTHROPIC_BASE_URL` is set):
1. `models detect --gateway`: finds the models and fills the tiers (top, senior, standard, light). An unknown or misconfigured state blocks the team plan with a hint.
2. `models check --tools` (you run it, about 1 minute): checks that the model can use tools. A model without tools blocks the plan. Result is saved.
3. `models set-cap <model-id> vision=yes|no tools=yes|no`: record capabilities by hand if you know them.
4. `models env`: **prints only** the `env` lines for `~/.claude/settings.json`. Nothing is written.
   - On a single gateway model this is a **required owner step**: the team plan lists the lines. Paste them into the `env` section of `~/.claude/settings.json` yourself (this is an approval-level change; the assistant does not edit that file).
   - ASSUMPTION: the effect of these lines on Claude Code's background calls is not verified yet; it is checked in pilot P3.
- Single model: parallel work is 1, optional reviews are off, and the advisor is unavailable (the owner decides). The assistant may implement L0-L2 itself, but the independent review is always done by a separate agent. Levels L3 and up are still delegated.

### 10.4 What the guard denies or asks
| Action | Agents (subagents) | Main session |
|---|---|---|
| Edit or Write in the Factory store and the AI House events folder (`~/.claude/ai-house/factory*`, `events/`) | deny | deny |
| Shell command writing to the Factory store | deny | not blocked (known gap) |
| `approval record`, `product lock|archive`, `models set|set-cap|check|detect|reset`, `mode`, `dashboard --stop` | deny | allowed |
| Editing `.claude/agents/**` or `.claude/settings*.json` (any project, including `~/.claude/settings.json`) | deny | ask |
| Dashboard token, decision POSTs, preview frame | deny | ask |
| Reading status (`/api/state`, GET requests), searching the code | allowed | allowed |

The guard is friction against careless models, not a sandbox. See `SECURITY.md` ("AI House Factory – threat model") for what is covered and what is not.

## 11. Evidence, readiness and packaging (P1c)

**Status:** the P1c code is in place (slice C1). Its tests (C3) and the security and code review (C4) are still pending. The commands below are what the code prints; an end-to-end run on a real product is not verified yet (P3 pilot).

Commands run as `node ~/.claude/ai-house/bin/house.mjs ...`. Exit codes: 0 ok / PASS, 1 refused / FAIL / not ready, 2 usage error, 4 a background run is still running.

### 11.1 Run builds, tests and packages (`exec`)
1. Primary: `exec run --product <id> --gate build|unit-tests|package [--timeout <minutes>]`. For long builds the assistant starts it in the background and reads the output when it finishes. No command after `--` = the command locked for that gate.
2. Fallback: `exec start --product <id> --gate <g>`, then `exec wait <runId> --product <id> --max <s>` (exit 4 = still running, run it again) or `exec status <runId> --product <id>`.
3. Timeout: a whole number of minutes, 1-180 (`--timeout 1.5` is refused). Defaults: build and unit-tests 30, package 60. A run ends when the command exits (plus a short grace for its output); a leftover process that keeps the output open is stopped and the warning `orphan-output-holder` is recorded - the exit code is kept.
4. Success checks:
   - build: exit 0 and the artifact pattern matches at least one file (its SHA-256 is recorded).
   - unit-tests: exit 0, a fresh test report that can be parsed, at least one test and no failed test. A report older than the run does not count.
   - package: exit 0 and an artifact.
5. Any other command after `--` is an **ad-hoc** run: it is recorded with its command and satisfies no gate.
6. Output: the verdict and reason, exit code, duration, a log path (redacted before saving), the test count if a parser exists, artifacts with SHA-256, and the last 30 log lines.
7. If the files change while a run is going, it is marked `stale-during-run` and counts for half.

### 11.2 Environment (`env`)
- `env [--product <id>] [--all] [--json] [--no-record]` checks the tools from the catalog (`ai-house/factory/probes.json`) and writes the `environment` gate. `--no-record` only prints.
- It never installs anything. A missing required tool gives BLOCKED with the source, the version to check and, where known, the install command. Installing needs your approval.
- Observed on the owner's Mac (2026-12-01, `command -v`): java, sdkmanager and xcodebuild found; gradle, adb, emulator and dotnet missing.

### 11.3 Who may write which evidence

| Evidence type | Written by | Satisfies | Notes |
|---|---|---|---|
| `local-build`, `local-run` | `exec run` / `exec start` only (locked command) | build, unit-tests, package, checksums | `local-run` only on the matching OS |
| `cross-build` | `exec` only, target OS differs from this computer | build, package, checksums | never run or visual QA; the checksums of a cross-built package are plain file hashes and count |
| `ci` | not available (P2) | build, package on another OS | the import command refuses it |
| `agent-review` | `gate set --type agent-review` (attested by the hook) | code-review, security, design-review | PASS or FAIL with `--note` |
| `declared` | `gate set --type declared --ref <file>` | requirements, architecture, docs | the file's SHA-256 is recorded and re-checked |
| `simulation` | `gate set --type simulation` | nothing | labelled SIMULATION; never acceptance or UAT |
| `env-probe` | `env` only | environment | |
| `adhoc` | `exec` with a command that is not the locked one | nothing | |
| owner decisions | Control Center or chat (with the owner's quote) | visual-qa and release (acceptance / release approvals), design-review (design approval), mandatory N/A (not wired to the dashboard yet) | a design approval never replaces the real-app check |

The writer checks refuse any other combination (for example `gate set --type local-build` is refused with GATE_EXEC_ONLY).

### 11.4 Readiness and the two labels
- `readiness --product <id> [--json]` computes the state from the evidence records and approvals. It writes `readiness.json` into the product store. Exit 0 only when ready for handover.
- Label **"kód overený"** (code verified): all mandatory CODE gates have fresh, valid evidence.
- Label **"pripravené na odovzdanie"** (ready for handover): code verified, all mandatory DELIVERY gates valid, a release approval from the Control Center for the current version, and no open issue of high severity.

What blocks each label:

| Missing item | Blocks | Who acts |
|---|---|---|
| build, unit-tests, environment, requirements, architecture, docs | code verified | assistant / developer agent; owner for tools |
| code-review, security (if auth, data or PII) | code verified | a different agent (attested) |
| visual-qa (UI products) | code verified | you: open the real app on the device and confirm it in the Control Center |
| design-review (UI, L3+) | code verified | you approve the preview, or an independent review passes |
| package, checksums | ready for handover | assistant (`exec`) |
| release approval | ready for handover | you, in the Control Center or in chat with your literal words; it counts only for the current version |
| sbom, licences, rollback, handover (L3/L4) | ready for handover | BLOCKED (tool-not-yet-available) until P2 |
| design-direction, accessibility, design-quality (UI products; see section 12) | ready for handover only | design-director, pristupnost, you (direction, final approval) |
| signing | nothing (optional) | you only, in the Control Center |
| evidence chain broken | both | re-run the affected gates |

- A passed gate becomes STALE when the product files change. The fingerprint covers the product folder. **Tracked files (git) always count** - a source folder that happens to be called `lib`, `bin` or `build` is never ignored. Only untracked files (and a folder scan without git) skip build output: tool folders (`.gradle`, `.kotlin`, `.idea`, `node_modules`, ...) anywhere, and `build`, `dist`, `out` at the product root, `build` next to a Gradle/Maven file, `bin`/`obj` next to a .NET project file, plus the profile's root-anchored entries (for example `/lib`, `/temp`, `/release` for SharePoint). The record stores which method was used (git or folder scan); a result made with the other method is "rev-mode-changed", not simply stale.
- The independence of a review is proven by the hook's attestation of who built and tested the version. When a build or test record was not attested, the review stays valid but readiness shows the derived warning "builder unknown" - independence is then not proven. `exec run` prints its `RECORD` line at the start so even a killed run can be attested.
- An approval for release or acceptance cannot be tied to a version that is too large to fingerprint (`rev-too-large`).
- The score in percent is DERIVED from the gate weights in `gates.json`. It is not a quality measure.

### 11.5 Checksums and the package
- `exec checksums --product <id>` computes SHA-256 and the size of the artifacts of the latest successful `package` run. It fails with EXEC_NO_PACKAGE if there is none.
- The package is unsigned. Signing and publishing are your decisions in the Control Center.
- `product export <id>` writes a read-only summary into the project folder (`.ai-house/`). AI House never reads it back.

### 11.6 Windows CI example (ASSUMPTION)
`ai-house/templates/platforms/windows/ci/windows.yml` is a GitHub Actions example that builds a sample Windows app and uploads the artifact and the build log. It is an **ASSUMPTION** until the P3 pilot. Its results are not imported as evidence in P1c. Use it to get a Windows build when you have no Windows computer at hand, and check the artifact yourself.

### 11.7 Honest limits (P1c)
- Not run in P1c: a Windows host, real Gradle or .NET builds. Tests use fixtures.
- The hook does not see `house.mjs` calls as its own events, so the check that an attestation belongs to a tool call is only a presence check (known gap).
- Open issues are not tracked yet. The "no serious open issue" condition is not checked, and readiness says so (issues-not-tracked).
- An m365 unit-test run has no report parser: a PASS is possible with the test count unknown (a warning is printed).
- Custom commands need a plan approval from the Control Center. `product lock --standard` re-locks WITHOUT a new approval only when every command is profile-standard and the approved plan (level, UI, auth/data/PII, targets) is unchanged - use it after scaffolding or a build-file change; it records the build-definition hash anew. A custom command is refused with a hint to ask for a new plan approval.
- The owner's "mandatory gate is N/A" decision is not wired to the Control Center dashboard yet: until it is, a mandatory gate cannot be marked N/A at all.
- Log redaction is pattern-based (known token, key and password formats, PEM blocks, quoted values): a secret in an unknown format is not recognised. Open the log yourself before you share it.
- On Windows a lost background runner is not killed automatically (its process cannot be verified safely); on macOS/Linux it is killed only after its command line is verified.
- CI evidence import (`gate import-ci`) is P2.
- The readiness store is per machine (see section 10). The evidence is tamper-evident, not tamper-proof (see `SECURITY.md`).

## 12. Design (Ext 5, E1)
The design commands record and score UI work. Everything is derived from records, previews, approvals and attested agents; nothing is typed in by hand.

**Commands** (`house.mjs design ...`, all take `--product <id>`): `init` (writes `design/DESIGN.md` and `DESIGN-DECISIONS.md` only), `status` (phase, 15 Definition-of-Done lines, gates, DQS), `score`, `check tokens|inventory|a11y-static`, `finding add|resolve|list`, `assess --mode assessment|direction|gate`, `handoff --screen <id>`. Previews carry `--artifact concept|wireframe|mockup|tokens|brand` (`preview add`).

**Sections and design sets.** In the Design Studio every app is its own tab (the app is in the URL: `#tvorba/dizajn/<view>/<productId>`; the last app is remembered per browser tab). Inside an app the designs form design sets: `preview add ... [--set <slug>] [--set-label "<text>"]`. Without `--set` the set is `s-` plus the first 8 characters of the Claude session id, so sessions never mix; `--supersedes` keeps the set of the replaced preview. Manifests without a set are shown as "Older designs".

**Who may write.** Findings and assessments only from `design-director`, `qa-tester` and `pristupnost`; direction notes and gate statements only from the `design-director`; the author (`ui-designer`) and developers are refused. These commands are attested by the hook like `gate set`, so a finding or assessment counts only when the hook saw it come from that agent. A finding is closed only by a later attested resolve with new evidence.

**Design Quality Score (DQS).** Two numbers are always shown separately. **Merané** (measured) = share of deterministic checks that passed (contrast pairs, static a11y, literal-colour scan), with coverage in percent. **Posúdenie AI** = rating 1-5 from an attested assessment with evidence, labelled "AI - subjektívne". The blended DQS appears only at 60 % coverage or more, otherwise "neúplné". The score is DERIVED, never stored.

**Vision rule.** A visual, consistency, platform or responsive rating counts only when the assessment records a model that is KNOWN to see images: always pass `--model <id>`. A declared `--vision true` never raises an unknown model, and text evidence does not rescue a rating without vision; that part stays unrated and the owner reviews. The independent visual review (Definition of Done line 11) passes only for the `design-director` with vision, or an owner review.

**Fixed inputs and ad-hoc runs.** The checks use the inputs fixed by the product: the token files (`design.systemPath` or `design/tokens`), `design/tokens/contrast-pairs.json` and `design/SCREENS.md`. A run with another `--file` / `--pairs` is recorded as ad hoc: it is shown, but never counts in the score or the gates, so it cannot clear a FAIL. A check with nothing to check (no images, no inputs) is N/A, not a pass. `inventory-complete` is a Definition-of-Done fact, not a measured usability check.

**Changing the design settings.** After `design init` the platforms, profile, threshold and system path cannot be changed from the CLI by itself. `design init ... --claimed-by design-director` records a CHANGE that takes effect only once the hook attests the design-director; `design status` shows a note when the threshold is below the default. Only attested findings block `design-quality`; an unattested one is shown as unverified. A resolve needs newer evidence about that finding (a preview of the same screen, the same file, or a newer check record); an unattested resolve does not lock the finding, a later attested one closes it.

**Exit codes.** `0` ok (a check with only passes or NOT RUN / N/A items, a derived status) · `1` refused (writer matrix, validation, evidence, a change without the design-director) or a check / handoff that FAILED · `2` usage error, or a browser check that arrives with phase V · `3` `status` / `score` only: the hash chain has a break. Every mutating command ends with `RECORD <recId> <nonce>` for the hook's attestation.

**Gates.** `design-direction`, `accessibility`, `design-quality` are in the DELIVERY group: they block "pripravené na odovzdanie", never "kód overený" (build, tests, reviews). At L3+ they need the owner: the direction approval (stage `direction`, may be recorded from the chat with the owner's literal words) and the final approval (stage `final`, Control Center only, bound to the current version). A `baseline` approval (stage) is also Control Center only and bound to a version. `gate set` cannot satisfy them.

**Browser checks (phase V).** `design check a11y|responsive|interaction --url ..` (Playwright) measures keyboard and focus walk, touch targets, overflow and reduced motion per URL, theme and frame; `house.mjs visual capture|diff|baseline-request` records screenshots and a pixel diff against the approved baseline. Run all screens in ONE command (the score keeps the last result of each check). Without Playwright the checks stay NOT RUN and the accessibility gate (mandatory at L2 and above) stays BLOCKED with the plain reason; the owner can waive it with an N/A. A baseline changes only by an owner approval (Control Center or chat). Screen-reader checks are manual (owner).

## 13. Graphify setup
Graphify (PyPI package `graphifyy`, command `graphify`) is optional; the `graphify-setup` agent (light tier, Knowledge) and the deterministic commands below prepare it. None of them calls an LLM.
- `house.mjs graphify doctor [--json]` - is `graphify` available (absolute path, version), which of uv / pipx / python exist, which install method would be used. Read-only.
- `house.mjs graphify install` - only after you approved an `install` request: `house.mjs approval request install "Install graphify" --package graphifyy --reason "..."`, then decide in the Control Center or tell the assistant in the chat (it records your literal words). The tool prints the exact command first, then runs `uv tool install graphifyy`, else `pipx install graphifyy`, else `python -m pip install --user graphifyy` (Windows: `py -3 -m ...`) - no shell, no sudo, 5 minute timeout, redacted output - and confirms with `graphify --version`. If uv, pipx and python are all missing it stops (BLOCKED) and prints the official install hint; it never installs them itself. The approval is single use and is used up by the attempt itself (also when it fails; request a new one to retry), and it is valid for 7 days. The child process gets a PATH without relative, project, node_modules and temp folders.
- `house.mjs graphify setup [<dir>]` - idempotent: creates `.graphifyignore` only when absent, adds `graphify-out/` to `.gitignore`, runs `graphify update .` (AST only) and lists the 5 biggest sources (a bundle or backup there belongs in `.graphifyignore`). `--claude` (opt-in) also runs `graphify claude install`, which writes `CLAUDE.md` and `.claude/settings.json` hooks; the changed files are printed. `--register-global` additionally runs graphify's global `graphify install` (writes outside the project; owner / main session only, denied for agents). Setup refuses the home folder, any ancestor of it and the filesystem root, and never writes through a symlink.
- These commands write nothing to the factory store, so they print no `RECORD` line. Agents may run `doctor` and `setup`; a raw installer or runner for the package (`uvx`, `uv tool|pip|run|add`, `pipx`, `pip`, `python -m pip`, also `graphify` without the second y or a git+ URL) is denied for agents and asks you when the main session runs it.
