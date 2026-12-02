# AI Agent Control Center - metrics

Every metric carries a quality label:

| Quality | Meaning |
|---|---|
| **MEASURED** | measured directly (hook event, `usage` in the Claude Code transcript, a graph file, `rate_limits` from the status line) |
| **DERIVED** | computed from measured values (sums, medians, API-equivalent price, shares) |
| **ESTIMATED** | an estimate (e.g. work avoided thanks to an advisor) - always with a source |
| **MANUAL** | entered by the owner (effort baseline, escalation outcome, rating, UAT) |
| **UNAVAILABLE** | neither Claude Code nor Graphify provides it - shown as N/A with a reason |
| **ATTESTED** (P1c, Factory) | a tool wrote the record and the hook confirms which agent ran the command; the content of a review is still the agent's own claim, not measured |

## Sources

| Source | What it gives | Quality |
|---|---|---|
| Hooks (`telemetry.mjs`, async) | session start/end, prompt (length only), delegation (Agent: type, short description, model), subagent start/end, skills, graphify commands and tests (only those really executed), context compaction, TaskCreated/Completed | MEASURED |
| Claude Code transcript (`message.usage`) | input, output, cache read, cache write and thinking tokens per model, session and agent | MEASURED (the format is not officially documented) |
| Status line (`statusline-snap.mjs`, at most once a minute) | `rate_limits` 5 h and 7 days in %, `cost.total_cost_usd` | MEASURED / DERIVED |
| `graphify-out/graph.json` | nodes, edges, files, update time | MEASURED |
| `manual.json` | baselines, advisor outcomes, benchmarks | MANUAL |

## Calculations

- **API-equivalent price (DERIVED):** `input x price_in + output x price_out + cache_read x price_cr + cache_write x 1.25 x price_in`, from `pricing.json`.
  - Models missing from the price table show N/A.
  - **It is not an invoice.** Subscriptions are billed as a flat fee. The billed amount and extra usage are UNAVAILABLE.
  - The price table is a snapshot (`_verifiedOn` in the file) and goes stale - edit it when prices change.
- **Thinking tokens** are part of the output tokens, so they are not counted twice.
- **Session states:**
  - RUNNING: activity less than 15 min ago and a turn is in progress.
  - WAITING: the turn ended, waiting for you.
  - IDLE: 15-60 min without activity.
  - STALE: more than 60 min without activity.
  - COMPLETED: a SessionEnd event arrived.
- **Agent states:**
  - RUNNING: SubagentStart without SubagentStop.
  - STALE: the session has had no activity for more than 60 min.
  - UNKNOWN: the session ended without SubagentStop.
  - Percentage progress is not shown; Claude Code does not report it.
- **Tasks:** one task = one call of the Agent tool.
  - For a background agent, only SubagentStop counts as completion.
- **Duration:** the summed time of parallel agents is **not** counted as delivery time. Session duration = end - start (elapsed); active time is not measured separately.
- **Graphify:** a query is counted only if it is a standalone `graphify query|path|explain|affected|...` command.
  - A benchmark with and without the graph is only run on request (`/sh-graph benchmark`) and is recorded by hand.

## Time savings

- **Work item:** an owner task. The CEO opens it for L2+ with `house.mjs item start/done` and links it to the session via `CLAUDE_CODE_SESSION_ID`.
- **Baseline:** MANUAL (your estimate, takes precedence) or ESTIMATED (an AI estimate of the effort without AI, entered by the CEO at the start).
- **Human time:**
  - MANUAL, or DERIVED: the sum of the gaps between the end of a response and your next prompt within the item, max 10 min per interaction.
  - It captures reading, reviewing and typing, not work outside the chat.
- **Delivery time:** item end - item start. Measured via the timestamps of the CEO commands.
- **Sum of agent time vs. parallel:** shown separately and **not** added to delivery time.
- **Estimated saving = baseline - human time**, always ESTIMATED.
- **Delivery speed-up = baseline / delivery time.**

## Agent Effectiveness Score

`score = sum(weight x component) / sum(weights of available components) x 100`

| Component | Calculation | Quality | Default weight |
|---|---|---|---|
| success | done / (done + failed + unknown) | DERIVED from MEASURED | 3 |
| quality | mean rating 1-5 / 5 | MANUAL | 3 |
| efficiency | median tokens per run in the model class / agent median (max 1) | DERIVED | 2 |
| speed | the same for duration | DERIVED | 1 |
| escalation | share of successful advisor outcomes (cto-advisor only) | MANUAL | 1 |

- **"Insufficient data"** is shown with fewer than 5 runs (`minRunsForScore`) or when the weight coverage is below 50 %.
- **Compared only within the same model class**, so routine work is not mixed with architecture.
- **Success and quality weigh more** than tokens and speed, so the score does not reward skipping tests and reviews.
- **The score is informational**; routing does not use it.

## Factory evidence and readiness (P1c)

| Value | Quality | How it is produced |
|---|---|---|
| Build, unit-test and package result (PASS / FAIL, reason, exit code, duration) | **MEASURED** | the `exec` runner runs the locked command and reads the exit code and the clock |
| Test count | **MEASURED** only when a report parser exists and the report is fresh; otherwise UNAVAILABLE (no count, a warning is printed) | parsed from the report file, its SHA-256 recorded |
| Artifact SHA-256 and size | **MEASURED** | computed from the files after the run |
| Stale-during-run | **MEASURED** | fingerprint of the product files before and after the run differs |
| Tool found on this computer (version, path) | **MEASURED** | `env` probe; nothing is installed |
| Agent review (code-review, security, design-review) | **ATTESTED** | `gate set --type agent-review`; the hook confirms the agent identity, the content is the agent's claim |
| Declared document (requirements, architecture, docs) | **MEASURED** for the file (SHA-256 re-checked); **the content is not verified** | `gate set --type declared --ref` |
| Owner decisions (acceptance, release, design, N/A) | **MANUAL** | Control Center or chat (with the owner's quote), each stored with its channel |
| Gate state (valid, stale, failed, missing, not applicable) | **DERIVED** | computed from the records, the approvals and the rev |
| Readiness labels "kód overený" and "pripravené na odovzdanie" | **DERIVED** | from the gate states and rules in `factory/gates.json` |
| Readiness score (%) | **DERIVED** | `round(100 · Σ weight · state / Σ weight)`; the weights are in `factory/gates.json` (state: 1 valid and fresh, 0.5 valid but stale, 0 otherwise; not-applicable gates are left out) |
| Open issues | **UNAVAILABLE** | not tracked yet; the readiness output says so |

Rules for reading these numbers:
- The score and the labels are derived from evidence. They show what was checked, not that the app is good. The owner checking the real app is the real control.
- Changing a weight in `gates.json` changes the score for all products. Note such a change in the CHANGELOG.
- A **SIMULATION** record counts for nothing; it is never UAT.

## UNAVAILABLE and why

| Metric | Reason |
|---|---|
| Actual billing, extra usage | Claude Code does not expose it |
| Remaining limit in tokens | only the % from the status line - the status line runs in the terminal (CLI) only, **not in the VS Code extension** |
| First-pass success | derived from the `attempts` of work items (the CEO records them with `item done --attempts`) |
| Current agent step, % progress | Claude Code does not report it |
| Agent Teams events | Teams are not collected |
