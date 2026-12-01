# Architecture

> Agents outside `org.json` (automatic placement): the Team view lists every agent that runs - user agents, project agents (`<project>/.claude/agents`, projects seen in the activity log), enabled plugin agents (`plugin:agent`), agent types seen only in the log, and built-ins while running. Agents without an `org.json` entry are placed by keyword rules in `ai-house/lib/classify.mjs` (id before description, SK + EN) and carry an `auto` badge. Precedence: `org.json` > `org.local.json` (`house.mjs assign <agent> <department>`, `--auto` removes it) > automatic. `org.json` is never rewritten.

## Overview
AI Software House is a configuration + runtime layer on top of Claude Code. It has no server component except an
optional local dashboard, and makes no network calls.

```
Claude Code session
  |- CLAUDE.md block (CEO rules)  ---- reads --> skills/ceo/SKILL.md (playbook), skills/sh-* (shortcuts)
  |- agents/*.md (specialists, cto-advisor) <-- delegated via the Agent tool
  |- hooks (settings.json) -> ai-house/hooks/{session-init,guard,telemetry,statusline-snap}.mjs
                                   |                |
                         decisions (ask/deny)   events/YYYY-MM.jsonl (local activity log)
                                                    |
ai-house/lib/analytics.mjs  <-------- reads -------+        ai-house/lib/manage.mjs (validated, audited writes)
          ^                                                          ^
          |                                                          |
ai-house/bin/house.mjs (CLI) ----------------- dashboard/server.mjs + agents-api.mjs + agenti.js (127.0.0.1)
```

## Repository layout
| Path | Purpose |
|---|---|
| `agents/` | 14 agent prompts; `{{NODE}}`, `{{AIH}}`, `{{ADVISOR_MODEL}}` are rendered at install time |
| `skills/` | `ceo` and 17 `sh-*` skills |
| `ai-house/hooks/` | guard, session-init, telemetry (activity log), statusline-snap, shared `lib.mjs` |
| `ai-house/lib/` | `config-core.mjs` (defaults, aliases, project detection), `i18n.mjs` + `messages/{en,sk}.json`, `analytics.mjs`, `manage.mjs` |
| `ai-house/bin/` | `house.mjs` CLI, `catalog.mjs` |
| `ai-house/defaults/` | `config.json`, `org.json`, `pricing.json` - copied only if missing |
| `ai-house/templates/` | project memory templates |
| `claude-md/block.md` | text inserted into `~/.claude/CLAUDE.md` between markers |
| `dashboard/` | standalone server, shell, `agenti.js/css`, `agents-api.mjs`, `i18n/` |
| `scripts/` | installer, uninstaller, settings merge, prepublish scan |
| `tests/` | `node:test` suites and fixtures |

## Design decisions
- **Hooks never block work**: monitoring hooks are async and silent on error; the guard is synchronous and, on its own error, does nothing.
- **One config, with aliases**: `config-core.mjs` normalizes `config.json`; older keys (`telemetry`, `fableAutoApprove`) keep working.
- **Projects**: `projectRoots` maps folders to `group/name` keys; otherwise the git root name (`other/<name>`).
- **i18n**: hook messages go through `t(key)` (`en` default, `sk`, missing key falls back to English). The dashboard labels are English in the code and translated by an English-to-Slovak dictionary (`dashboard/i18n/sk.json`); dynamic strings stay English.
- **Safe install**: backup, manifest with sha256, collision skip, atomic settings write with re-parse, idempotent merge by marker (`/ai-house/hooks/`), restore from backup when unchanged.
- **Quality labels**: every metric is MEASURED, DERIVED, ESTIMATED, MANUAL or UNAVAILABLE (see METRICS.md).
- **Advisor**: `cto-advisor` replaces a hard-wired expensive model; model from `advisorModel`, conditions A-D, always approval.

## Data flow of the activity log
Hook event -> `sanitize()` -> one JSON line appended to the month file -> `analytics.build()` (dedupe by id, sessions, runs,
usage from transcripts, derived price from `pricing.json`) -> CLI report or `/api/agents` -> `agenti.js` renders with `textContent` only (no `innerHTML`).

## Risks
- Claude Code hook schema or event names may change (version gate in the installer; hooks fail silently).
- Transcript format is undocumented; token numbers can become N/A.
- The price table goes stale (labelled DERIVED, with `_verifiedOn`).
