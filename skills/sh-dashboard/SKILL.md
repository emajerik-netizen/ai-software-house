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
- **Output:** Running local dashboard URL
- **Done when:** URL given to the owner.

## Steps
1. Run `node ~/.claude/ai-house/bin/house.mjs dashboard` (starts the standalone local server on 127.0.0.1, default port 4520, prints the URL and opens the browser if `dashboard.openBrowser` is true).
2. Tell the owner the URL; the server stops with Ctrl+C.

Follow the CEO playbook (`~/.claude/skills/ceo/SKILL.md`) for briefs, gates and the final report. Optional shortcut - the same workflow runs automatically from natural language.
