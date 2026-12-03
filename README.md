# AI Software House for Claude Code

**macOS, Linux and Windows 10/11 (beta)**

[![test](https://github.com/emajerik-netizen/ai-software-house/actions/workflows/test.yml/badge.svg)](https://github.com/emajerik-netizen/ai-software-house/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An installable "software house" for [Claude Code](https://claude.com/claude-code). Your main session becomes a **CEO**:
it classifies each request (L0-L4), delegates to specialist agents, enforces quality gates, asks you before anything
risky, and reports honestly - including what was *not* tested. A local dashboard shows what the agents did and what it cost.

You do not learn commands: install it, open a new Claude Code session and describe the task in plain words.

![Overview](docs/screenshots/01-overview-dark.png)

## Features
- **15 agents** (table below) - solution-architect, business-analyst, m365-developer, power-automate-specialist, backend-developer,
  windows-developer, android-developer, ios-developer, qa-tester, code-reviewer, security-reviewer, git-manager, tech-writer,
  graphify-knowledge-manager, and the `cto-advisor` (a read-only expert for hard cases, always behind your approval).
- **Live progress** - agents report "step 2/5 - writing the API" (`house.mjs progress`); ask "how far are the agents?" (the CEO runs `house.mjs agents`) or open the Control Center: the *Report* column in Live agents, a node line in the Organization chart and a *Reports from subordinates* section for supervisors. Reports are self-reports, labelled ESTIMATED.
- **One-command Control Center** - `aih dashboard` (or `/sh-dashboard`) starts it in the background and opens the browser; `aih dashboard --stop` stops it; optional macOS autostart.
- **Role-based models** - agents get their model from a role tier (top / senior / standard / light); `install.sh --detect-models` checks your plan or your gateway (`ANTHROPIC_BASE_URL`) and assigns models automatically (`aih models`). See "Models: roles, plans and gateways".
- **CEO playbook + 17 optional `/sh-*` shortcuts** (`/sh-new`, `/sh-fix`, `/sh-review`, `/sh-test`, `/sh-report`, ...).
- **Safety guard hook** - a safety net that asks or denies common risky command shapes (deployments, permission grants, destructive SQL, force pushes, recursive deletes of home/root, download-and-run scripts). Not a sandbox.
- **Local activity log + Control Center** - agents, tokens, API-equivalent cost estimates, approvals, time savings. Nothing leaves your machine.
- **Quality gates, project memory templates, modes ECO / BALANCED / MAX**, English by default, Slovak via config.

## Agents
| Agent | Department | Reports to | What it does |
|---|---|---|---|
| `cto-advisor` | Board | CEO | Read-only expert for hard cases, always behind your approval |
| `solution-architect` | Management | CEO | Plans, architecture, data and SharePoint design |
| `code-reviewer` | Management | CEO | Independent code and performance review |
| `security-reviewer` | Security | CEO | Security, red-team and GDPR review |
| `business-analyst` | Business | solution-architect | Requirements, processes, cost and licensing |
| `m365-developer` | Engineering | solution-architect | SharePoint / SPFx, Graph, integrations |
| `power-automate-specialist` | Engineering | solution-architect | Power Automate / Power Platform |
| `backend-developer` | Engineering | solution-architect | Backend, DevOps, data, performance |
| `windows-developer` | Engineering | solution-architect | .NET / WinUI / WPF, Electron / Tauri, installers |
| `android-developer` | Engineering | solution-architect | Kotlin / Jetpack, WebView, adb |
| `ios-developer` | Engineering | solution-architect | Swift / SwiftUI / AppKit, menu-bar apps |
| `qa-tester` | Quality | code-reviewer | Unit / integration / E2E tests, user simulation |
| `git-manager` | Operations | CEO | Focused commits, branches, PRs; secret check; pushes only with approval |
| `graphify-knowledge-manager` | Knowledge | CEO | Code graph and impact analysis |
| `graphify-setup` | Knowledge | graphify-knowledge-manager | Sets graphify up in a project; installs it after your approval |
| `tech-writer` | Knowledge | CEO | User docs and handover |

Every agent reports its own steps (`house.mjs progress`) so you and the CEO can see how far it is.

## Screenshots
All screenshots show **synthetic demo data** (`house.mjs dashboard --demo`), never real telemetry.

The Control Center opens in **simple mode** with five tabs: Overview, Tasks, Team, Usage, Settings (plus Approvals when something waits). The **Advanced** switch reveals every detailed view.

| Simple mode | |
|---|---|
| ![Overview: what waits for you, who works now, the period at a glance](docs/screenshots/01-overview-dark.png) | ![Tasks: compact board with expandable cards, filters and a list view](docs/screenshots/10-tasks-dark.png) |
| ![Team: organization chart with zoom (30-200 %, fit to window)](docs/screenshots/03-organization-dark.png) | ![Design Studio: every app is its own tab, designs grouped by design set, mockup previews in a sandbox](docs/screenshots/13-design-studio-dark.png) |
| ![Usage: tokens and API-equivalent cost, who used how much](docs/screenshots/11-usage-dark.png) | ![Settings: mode and agent management in plain language](docs/screenshots/08-settings-dark.png) |

| Advanced | |
|---|---|
| ![Live agents with step reports](docs/screenshots/02-live-agents-dark.png) | ![Advanced overview with measurement-quality labels](docs/screenshots/12-overview-advanced-dark.png) |
| ![Tokens and cost, detailed tables](docs/screenshots/04-tokens-cost-dark.png) | ![Time savings with baselines](docs/screenshots/05-time-savings-dark.png) |
| ![Effectiveness score](docs/screenshots/06-effectiveness-dark.png) | ![Approvals](docs/screenshots/07-approvals-dark.png) |

**Slovak UI:** set `"language": "sk"` in `~/.claude/ai-house/config.json` (or install with `--language sk`). The Control Center, the CLI (`aih`, `aih models`), the installer's model section and the server messages switch to Slovak without restarting the dashboard; ids and machine-read lines (`W-...`, `OK ...`, `Pending:`) stay English.

![Overview in Slovak](docs/screenshots/14-overview-sk.png)

<details><summary>Light theme, mobile</summary>

![Overview light](docs/screenshots/01-overview-light.png)
![Tasks light](docs/screenshots/10-tasks-light.png)
![Mobile](docs/screenshots/09-overview-dark-mobile.png)

</details>

## Requirements
- Requires Claude Code (CLI, VS Code extension, or the Code tab of Claude Desktop) - plain Claude Desktop Chat and claude.ai are not supported. Install Claude Code: https://docs.claude.com/en/docs/claude-code/overview
- macOS, Linux, Windows 10/11 (beta, CI-tested; WSL2 via the Linux installer), Node.js >= 18. Node must be on the PATH of the shell that runs `install.sh`; its absolute path is written into the hooks, so **re-run `./install.sh` after switching or removing your Node version**.
- Claude Code – tested with 2.1.333; older versions get a warning, not an error (`claude update` recommended). The installer checks the `claude` CLI on PATH, which can differ from the version bundled in the VS Code extension.
- Optional: the third-party `graphify` tool for code-graph queries. Everything works without it.

## Quick start (3 commands)
```bash
git clone https://github.com/emajerik-netizen/ai-software-house.git && cd ai-software-house
./install.sh                                   # installs into ~/.claude (everything is backed up first)
echo 'alias aih="$HOME/.claude/ai-house/bin/aih"' >> ~/.zshrc   # the installer prints this line; open a new terminal, then: aih dashboard
```
Without the alias use the full path: `~/.claude/ai-house/bin/aih dashboard`. Then open a **new** Claude Code session.

**Windows 10/11 (beta)** - PowerShell or cmd, no WSL needed (WSL2 users: use the Linux steps above inside WSL):
```powershell
git clone https://github.com/emajerik-netizen/ai-software-house.git; cd ai-software-house
.\install.cmd --dry-run     # prints the plan, writes nothing (install.cmd needs no change to the PowerShell execution policy)
.\install.cmd               # installs into %USERPROFILE%\.claude (everything is backed up first)
& "$env:USERPROFILE\.claude\ai-house\bin\aih.cmd" dashboard
```
Windows details, the exact hook command format and troubleshooting: [docs/INSTALL.md](docs/INSTALL.md#windows-10--11-beta).

## Quick install
```bash
git clone https://github.com/emajerik-netizen/ai-software-house.git
cd ai-software-house
./install.sh --dry-run     # prints the plan, writes nothing
./install.sh               # installs into ~/.claude (backs everything up first)
```
Flags: `--language en|sk`, `--statusline`, `--prefix aih-`, `--yes`, `--force`, `--detect-models`, `--models-from-gateway`, `--choose-models`, `--allow-upgrade`, `--dashboard-autostart` (macOS and Windows, default off), `--statusline-node` (Node status line on any OS; the default on Windows). Step by step and troubleshooting: [docs/INSTALL.md](docs/INSTALL.md).

The installer backs up every file it changes, never overwrites your own files (a name collision is skipped and reported),
merges its hooks into `settings.json` without touching your other hooks or permissions, and adds one marked block to `CLAUDE.md`.

## First steps
1. Open a **new** Claude Code session (terminal `claude`, VS Code, or the **Code** tab of Claude Desktop).
2. Describe the task, e.g. "Fix the login redirect bug" or "Build a small approvals app". The CEO picks the level and the agents.
3. Verify: ask "what is the AI House status?" or run `/sh-status` - the session context starts with `[AI House]`.
4. Optional: `/sh-report`, `/sh-review`. See [docs/MANUAL.md](docs/MANUAL.md).

## Open the Control Center
```bash
~/.claude/ai-house/bin/aih dashboard            # starts it in the background (if needed) and opens http://127.0.0.1:4520
~/.claude/ai-house/bin/aih dashboard --status   # is it running?
~/.claude/ai-house/bin/aih dashboard --stop     # stop it
~/.claude/ai-house/bin/aih dashboard --foreground   # run in this terminal, Ctrl+C stops it
~/.claude/ai-house/bin/aih dashboard --demo     # synthetic, read-only demo data (a banner says so)
```
- **No browser auto-open:** `aih dashboard --no-open`, or set `"dashboard": { "openBrowser": false }` in `config.json` (in `~/.claude/ai-house/`).
- **Demo:** `aih dashboard --demo` runs in the foreground (Ctrl+C stops it; the demo data is a throw-away folder).
- **In Claude Code:** `/sh-dashboard` (starts it in the background if it is not running, then gives you the URL).
- **Short command:** the installer prints an alias suggestion, e.g. `echo 'alias aih="$HOME/.claude/ai-house/bin/aih"' >> ~/.zshrc`, or put `~/.claude/ai-house/bin` on your `PATH`. Then: `aih dashboard`, `aih status`, `aih agents`, `aih report tokens`, `aih models`.
- **How the background mode works:** `house.mjs dashboard --background` starts the server detached, writes `~/.claude/ai-house/state/dashboard.pid.json` and a log next to it, and is idempotent (a second call only prints the URL). `--stop` verifies that the pid really serves the Control Center before it stops it, so a reused pid is never killed. Uninstall stops it too.
- **macOS autostart (optional, default off):** `./install.sh --dashboard-autostart` writes a user-level LaunchAgent (`~/Library/LaunchAgents/com.ai-software-house.dashboard.plist`, runs at login, listens on `127.0.0.1` only). The installer does not load it; it prints the `launchctl bootstrap` command, or it starts at your next login. `./install.sh --dashboard-autostart=off` or `./uninstall.sh` removes it.
- **Windows autostart (optional, default off):** `install.cmd --dashboard-autostart` writes `ai-house-dashboard.cmd` into your per-user Startup folder (no registry, no Task Scheduler, no admin rights); `--dashboard-autostart=off` and the uninstaller remove it.
- **Linux autostart:** not installed automatically. Example `~/.config/systemd/user/ai-house-dashboard.service` (adjust the two paths, then `systemctl --user enable --now ai-house-dashboard`):
```ini
[Unit]
Description=AI Software House Control Center (127.0.0.1 only)
[Service]
ExecStart=/usr/bin/node %h/.claude/ai-house/dashboard/server.mjs --no-open --pid-file %h/.claude/ai-house/state/dashboard.pid.json
Restart=on-failure
[Install]
WantedBy=default.target
```

Local only (`127.0.0.1`), no dependencies, light and dark theme. Writes need a per-start random token; prompts and
exports are token-gated; Host / Origin / content-type checks; CSP `default-src 'self'`. The read-only overview `GET /api/agents`
is deliberately tokenless: the page polls it, it holds only aggregated metadata (no prompts, no file contents), and it is
reachable only from `127.0.0.1` with an allow-listed Host header.

## Models: roles, plans and gateways
Every agent has a **role tier** and gets its `model:` from that tier (`config.tierModels`). The tier of each shipped agent is in `ai-house/defaults/org.json` (`tier`); your own agents can declare one with `house.mjs agent register <name> --dept <id> --tier <tier>`.

| Tier | Agents | Default model |
|---|---|---|
| `top` | cto-advisor | `opus` (`advisorModel`; Fable is an opt-in that always needs your approval) |
| `senior` | solution-architect, code-reviewer, security-reviewer | `opus` |
| `standard` | all developers (m365, power-automate, backend, windows, android, ios), business-analyst, qa-tester, git-manager | `sonnet` |
| `light` | tech-writer, graphify-knowledge-manager, graphify-setup | `haiku` |

Without any detection the shipped models above are used. Which models you can actually use depends on your plan (or your gateway). If an agent asks for a model that is not available, Claude Code fails that agent call with `model_not_found` / `unrecognized_model` (HTTP 404) - it does **not** fall back by itself.

**Anthropic plans.** `./install.sh --detect-models` (or answer "y" to the interactive question; non-interactive installs and `--yes` never probe) runs `claude -p "Reply OK" --model <alias>` for haiku, sonnet, opus and fable in an empty temporary folder with the activity log off (4 short requests, each uses a little of your plan; 60 s timeout each). Per tier the first available model of its list is used; if there is none, the nearest **lower** tier's model. If only a more expensive model is available (for example only `fable`), the installer asks "Only stronger/more expensive models are available (fable). Use them for lower tiers? This may cost more. [y/N]"; non-interactive runs need `--allow-upgrade`. Nothing is ever upgraded silently. A probe that fails for another reason is "unknown" and keeps the model.

**Gateways (non-Anthropic models).** Claude Code talks to a gateway through `ANTHROPIC_BASE_URL` (LiteLLM, claude-code-router, a local proxy such as freellmapi, or any other Anthropic-compatible endpoint). If that variable is set in your environment or in `env` of `~/.claude/settings.json`, the installer can discover the gateway's models with `GET <base>/v1/models` (Anthropic format `{data:[{id,display_name}]}` and OpenAI format `{data:[{id}]}`; `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` are sent as `x-api-key` / `Authorization: Bearer`, 10 s timeout) and assign them to the roles **automatically**:
- interactive: one question, "Detect available models and assign them to agent roles automatically? [Y/n]" (default yes when a gateway is configured); `--yes --detect-models` does the same without a prompt; plain `--yes` never contacts the gateway. `--models-from-gateway` uses the gateway's models without the availability checks. `--choose-models` lets you pick every role by hand.
- non-chat models (`embed*`, `whisper`, `tts`, `image`, `dall-e`, `moderation`, `rerank`) are excluded. The rest are ranked by transparent **name heuristics** - a *suggestion*, not a guarantee: `opus|fable|ultra|405b|r1|reason*|pro|large` suggest `top`/`senior`, `sonnet|70b|plus|medium` `standard`, `haiku|flash|mini|small|lite|nano|8b` `light`; inside a class the capability word counts first, then parameter size, then the newer version number.
- the top 2 candidates per tier are checked with one tiny `claude -p` request each and the first that answers is used; the others are remembered as same-tier alternatives. The final role -> model table is printed.
- the token and any credentials in the URL are never printed, logged or stored; only the gateway origin (`http://host:port`) is kept in `config.json`.
- **Quality and compatibility of non-Anthropic models with Claude Code's tools (tool calling, long context, ...) is your responsibility** - check the result before relying on it for important work.

**Manage it later:** `aih models` (tiers -> model, availability, source, agents), `aih models set <tier>=<model-id> [--force]` (the id is validated; a model that is not in the discovered list needs `--force`), `aih models detect [--gateway] [--choose-models] [--allow-upgrade]`, `aih models reset`. Changes are backed up and audited, agents you edited by hand are left alone, and they apply to **new** sessions. Installs from v0.3 with a `modelMap` keep working and are migrated on the first write.

**CEO rule:** if an agent call still fails with a model error, retry once with the next model of the **same** tier, then the next lower tier, tell you in one line, and never use a more expensive model without your consent.

## Modes
- **ECO** - the CEO does most work itself, cheap models only.
- **BALANCED** (default) - routing by level.
- **MAX** - independent review for every L1+, security review for L2+, broader tests.

Switch by saying "switch to ECO", or `node ~/.claude/ai-house/bin/house.mjs mode ECO`.

## Safety model
The guard hook (PreToolUse) catches common destructive shapes; it is a **safety net, not a sandbox** - Claude Code's own
permissions still apply. Categories (not exhaustive):
- **asks** before: deployments / publishing (SharePoint/PnP/m365 app deploys, `pac` imports, `vercel --prod`, `npm publish`,
  `gh release create`, `az webapp deploy` / `az functionapp deployment` / `az deployment group|sub create`, `firebase deploy`,
  `netlify deploy --prod`, `fly deploy`, `kubectl apply|delete`, `terraform apply|destroy`, `docker push`, `wrangler deploy|publish`),
  permission grants, SharePoint deletes, destructive SQL, force push / `reset --hard`, HTTP DELETE, recursive delete outside the
  project, and `.env` writes.
- **denies**: recursive `rm` of home, `/`, `/Users`, `/home` (any flag order, `~`, `$HOME`, `${HOME}`, quoted; every target is checked),
  download-and-run shapes (a download piped into sh/bash/zsh/python/node, `bash <(curl ...)`, `sh -c "$(curl ...)"`, `eval "$(curl ...)"`),
  and subagents editing Claude Code settings, hooks, agents or the AI House config/audit/backups.

It tightens the native permissions, never bypasses them and does nothing on its own error. Details: [SECURITY.md](SECURITY.md).
Note: inside a session with AI House installed the guard may block commands that contain download-and-run patterns even when
they are only test text - write such fixtures with the editor, not a shell heredoc.

## Measurement integrity
Every number is labelled **MEASURED** (hooks, transcripts, files), **DERIVED** (computed from measured values),
**ESTIMATED**, **MANUAL** (you entered it) or **UNAVAILABLE** (shown as N/A with the reason). Costs are an API-equivalent
estimate at list price from an editable `pricing.json` - never an invoice. Time savings need your baseline or are marked ESTIMATED.
See [docs/METRICS.md](docs/METRICS.md).

## Privacy
A **local** log is written to `~/.claude/ai-house/events/`: event types, timestamps, ids, project folder name, model,
token counts, prompt **length**, short sanitized task descriptions. Never prompt text, file contents or tool outputs;
secrets and e-mails are replaced by `[hidden]`. No network calls, no telemetry, no update checks. Retention 90 days.
Turn it off: `"activityLog": false` in `~/.claude/ai-house/config.json`, per project in `<project>/.claude/ai-house.json`, or `AI_HOUSE_TELEMETRY=0 claude`.

## Uninstall / rollback
```bash
./uninstall.sh --dry-run
./uninstall.sh             # default: activity data is moved to ~/.claude/backups/ai-house-data-<ts>/
./uninstall.sh --keep-data   # leave the activity log in place
./uninstall.sh --purge-data  # delete it
```
Removes only what the install manifest lists; files you modified are kept and listed; `settings.json` and `CLAUDE.md`
are restored byte-for-byte from the install backup (when unchanged since). `config.json` is removed too unless you edited it by hand; keys the tool itself wrote (`availableModels`, `modelMap`) do not count as your edit. A `config.json` that already existed before the install is never claimed: it stays, and the pre-patch copy is in the install backup. Alternative: run `restore.sh` inside
`~/.claude/backups/ai-house-<timestamp>/`.

## Extending
Add `~/.claude/agents/<name>.md`, then `node ~/.claude/ai-house/bin/house.mjs agent register <name> --dept engineering --level 3`.
Your entries live in `org.custom.json`, which upgrades never overwrite.

## FAQ
**It does nothing in the Claude Desktop chat or on claude.ai.** Plain Chat and claude.ai do not load `~/.claude`.
Use Claude Code: the terminal `claude`, the VS Code extension, or the **Code** tab in Claude Desktop.

**The subscription usage (5 h / 7 days) shows UNAVAILABLE.** Claude Code only sends `rate_limits` to the terminal status
line. Install with `--statusline` and work once in a terminal; the VS Code extension does not provide it.

**An agent with the same name already exists.** The installer skips it and tells you. Use `--prefix aih-` to install ours under another name.

**Can I use the expensive Fable model for the advisor?** Set `advisorModel` yourself after an approval; it is never enabled
automatically and always needs your approval per use.

**Does it work without graphify?** Yes; graph queries are optional.

**Where do I report a security problem?** Privately via GitHub Security Advisories (see [SECURITY.md](SECURITY.md)).

## Development
```bash
npm test                          # node --test tests/*.test.mjs (Node 18 and 22)
node scripts/prepublish-scan.mjs  # blocks personal data, secrets, runtime data
node scripts/make-screenshots.mjs # regenerates docs/screenshots from the demo (needs Chrome)
```
Tests use a temporary HOME and never touch your real `~/.claude`.

## Slovensky (skrátene)
Inštalovateľný "softvérový dom" pre Claude Code: hlavná session sa správa ako CEO, deleguje špecialistom, vynucuje
kontrolné brány, pred rizikovými krokmi sa pýta a hlási čestne (aj čo sa netestovalo). Inštalácia:
`git clone https://github.com/emajerik-netizen/ai-software-house.git && cd ai-software-house && ./install.sh --dry-run`,
potom `./install.sh --language sk`; otvor **novú** session Claude Code (terminál, VS Code alebo karta Code v Claude Desktop)
a len popíš úlohu. Inštalátor všetko zálohuje, tvoje súbory neprepisuje a `settings.json` iba dopĺňa. Odinštalácia: `./uninstall.sh`.
Záznam aktivity je len lokálny, bez textov promptov; vypnúť ho možno cez `"activityLog": false`. Dashboard:
`node ~/.claude/ai-house/bin/house.mjs dashboard` (127.0.0.1:4520), ukážka so syntetickými dátami: `--demo`.
Časť rozhrania dashboardu je po slovensky (`language: "sk"`), dynamické texty zostávajú anglicky. Viac v [docs/MANUAL.md](docs/MANUAL.md).

## License
[MIT](LICENSE) - Copyright (c) 2026 emajerik-netizen.
