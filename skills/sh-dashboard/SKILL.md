---
name: sh-dashboard
description: Start and open the AI House Control Center (local web dashboard). Use for "show the agent dashboard", "open the control center".
---

# /sh-dashboard

- **Purpose:** Open the Control Center.
- **Input:** optional `--port N`
- **Agents:** none
- **When:** On request.
- **Quality gates:** -
- **Output:** Running local dashboard URL (started in the background if it was not running)
- **Done when:** URL given to the owner.

## Steps
1. Run `node ~/.claude/ai-house/bin/house.mjs dashboard --background` (or `aih dashboard`). It is idempotent: if the Control Center already runs (pid file + the page answers) it only prints the URL; otherwise it starts the local server detached on 127.0.0.1 (default port 4520; if that port is taken by another program it reports an error - use `--port N`), writes `~/.claude/ai-house/state/dashboard.pid.json` and opens the browser unless `dashboard.openBrowser` is false.
2. Tell the owner the URL. Stop it with `house.mjs dashboard --stop` (`aih dashboard --stop`); `--status` shows whether it runs; `--foreground` runs it in a terminal until Ctrl+C.
3. Optional (macOS): `./install.sh --dashboard-autostart` starts it at login (default off).

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
