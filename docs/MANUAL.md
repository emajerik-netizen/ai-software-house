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
| A specific model | "do it on Sonnet" |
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
| `advisorModel` | `opus` | model of the `cto-advisor` agent. A more expensive model (Fable) is an opt-in and needs your approval. Run the installer again after changing it |
| `maxParallelAgents` | `3` | parallel agents |
| `retentionDays` | `90` | the activity log older than this is deleted at session start |
| `projectRoots` | `[]` | `[{"path": "~/code", "group": "code"}]`: sub-folders are projects keyed `group/name`. Without it the project key is `other/<git root name>` |
| `dashboard` | `{port: 4520, openBrowser: true}` | Control Center |
| `releaseSkills` | `{}` | `{"<project glob>": "<skill>"}` used by `/sh-release` |
| `disabledProjects` | `[]` | project keys with orchestration off |

## 4. Modes

- **ECO:** the CEO does most work itself. Only haiku and sonnet agents, no optional reviews. The expensive advisor only on explicit request.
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
