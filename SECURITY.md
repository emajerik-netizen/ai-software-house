# Security

## Reporting a vulnerability
Report vulnerabilities privately via GitHub Security Advisories of this repository (Security tab -> Report a vulnerability). No e-mail address is used.
Please do not open a public issue for a vulnerability. Include the version (`package.json`), the steps to reproduce and the impact.

## What AI House changes on your machine
Only `~/.claude` (user scope): agents, skills, `ai-house/` (runtime), user-scope `settings.json` hook entries and one
marker block in `CLAUDE.md`. Everything is listed in `~/.claude/ai-house/install-manifest.json`, backed up before the
change and removable with `uninstall.sh`. Project-level, managed or enterprise settings are not touched.

## Technical mechanisms (not just prompt text)
| Mechanism | Where | What it does |
|---|---|---|
| Guard hook | `ai-house/hooks/guard.mjs` (PreToolUse: Bash, Edit, Write) | **ask:** deploy/publish commands (SharePoint/PnP, `pac`, `npm publish`, `az` deployments, `firebase`/`netlify`/`fly` deploys, `kubectl apply|delete`, `terraform apply|destroy`, `docker push`, `wrangler`), permission grants, SharePoint deletes, destructive SQL, force push / `reset --hard` / `clean -f` / `branch -D`, HTTP DELETE, recursive delete outside the project, `.env` writes. **deny:** recursive `rm` of home, `/`, `/Users`, `/home` (any flag order and quoting, every target checked), download-and-run shapes (a download piped into sh/bash/zsh/python/node, process or command substitution of a download), and subagents changing the Claude Code settings, hooks, agents or the AI House audit/config/backups (also via the shell). |
| Docs-only hook | frontmatter of business-analyst, solution-architect, tech-writer | writes allowed only to `.md` and `docs/` |
| Agent tools | `tools` / `disallowedTools` | reviewers and the advisor have no Edit/Write; no agent can spawn agents |

The guard does **not** bypass native permissions, it only tightens them; on its own error it does nothing. It is a
safety net, not a sandbox: it catches common destructive shapes, not every possible way to express them; Claude Code's own permissions still apply. Docs-only agents (business-analyst, solution-architect, tech-writer) have no Bash tool, so the docs-only write rule cannot be bypassed through the shell.

The installer refuses a HOME or Node path containing quotes, `$`, backticks or backslashes (they are embedded in hook commands), and install/uninstall ignore manifest paths that resolve outside `~/.claude`. `GET /api/agents` of the dashboard is tokenless on purpose (the page polls it; aggregated metadata only; `127.0.0.1` + Host allow-list); prompts, exports and all writes need the token.

## Privacy
No network calls anywhere in hooks, lib or CLI; the dashboard only serves `127.0.0.1`. The local activity log stores
metadata only (see the README table) and sanitizes secrets and e-mails. A test asserts that no prompt text or secret
reaches the log.

## Dashboard
Listens on `127.0.0.1` only; Host allowlist against DNS rebinding; POST requires a same-origin `Origin` (or none),
`application/json`, body <= 64 KB and an `X-AIH-Token` generated per start and injected only into the served page;
reading prompts and exports needs the token as well. Every change is validated, backed up (agents, config) and written
to `audit.jsonl` **before** it is applied (if the audit cannot be written, the change is not made). Automatic approval
of the advisor cannot be enabled from the GUI. Headers: CSP `default-src 'self'`, `frame-ancestors 'none'`, `nosniff`, `no-store`.

## Known limits
1. The Claude Code transcript format is not officially documented; after an update token numbers may show N/A.
2. CEO rules live in `CLAUDE.md`, i.e. they are instructions, not enforcement. Technical boundaries are the guard, agent tools and permissions.
3. The short task description in the log is written by the model; sanitizing catches known patterns, not every sensitive text.
4. Another process running as the same OS user can edit the files directly; the protections target AI agents and web pages, not local malware.
5. The price table is a snapshot and can go stale.

## Before you publish a fork
Run `node scripts/prepublish-scan.mjs` (blocks personal paths, names, e-mails, tokens, runtime data) and, if installed, `gitleaks detect`.

## AI House Factory – threat model
The Factory (product store, team plan, approvals, gate evidence, previews) is built to stop a **careless or shortcut-taking AI model** from faking progress. It is not built to stop a program that someone deliberately writes to forge files, headers or records on your computer.

**What the guard is.** The guard hook reads the text of each tool call (Edit, Write, Bash). It is friction, not a sandbox. A model that wants to get around it can use a script file, a string-built path or a similar trick, and the guard will not see it. The list of known gaps is below.

**What is protected (accidental and casual tampering):**
- The Factory store (`~/.claude/ai-house/factory-state/`, `factory/`, `factory.local.json`) cannot be edited with Edit/Write by any session, including the main session. Agents are denied shell commands that write to it.
- Agents are denied the commands that decide or lock things: `approval record`, `product lock|archive`, `models set|set-cap|check|detect|reset`, `mode`, `dashboard --stop`.
- Agents are denied importing AI House modules directly from a shell script, and the `emit(` function.
- Edit/Write of `<AI_HOUSE_ROOT>/manual.json` (approvals store): agents are denied, the main session is asked.
- Agents are denied editing project `.claude/agents/**` and `.claude/settings*.json`. The main session is asked first.
- Agents are denied the dashboard token, decision POSTs and the preview frame. The main session is asked first.

**Tamper detection (makes naive forgery visible, not impossible):**
- Each product's gate log is a hash chain. A naive edit breaks it. The chain has no secret key, so a program that writes the log can recompute it.
- Artifact and report checksums re-checked when readiness is computed (planned, P1b/P1c; not implemented yet).
- A mutating `house.mjs` command prints a `RECORD <id> <nonce>` line. The hook then records that the command ran from an agent, and marks it `shadowed` if a project agent with the same name exists. Showing a record without a matching attestation as "unverified" is planned, P1b/P1c (not implemented yet).

**Release, signing, production and permission decisions.** The Control Center (dashboard) is preferred, but since 2026-12-02 every approval kind may also be decided in chat with the owner's literal words (`approval record --via chat --quote`). Residual risk: a chat decision is written by the main session, so it cannot be verified that the owner really said it; the quote is stored with the decision (`decidedVia: chat`, `decisionQuote`) and shown as `channel: chat` in readiness. Agents can never record decisions (the guard denies `approval record`). The dashboard checks the Origin header and the Sec-Fetch headers, and each decision is stored with its channel (gui or chat). Showing that channel in the dashboard is planned, P1b/P1c (not implemented yet). This still raises the bar only. A deliberate local program running as your user can imitate a browser request. The rule for you: click only what you started yourself, and open the artifact or the running app yourself before you approve it.

**Known gaps (documented, covered by "DOCUMENTED GAPS" tests, not fixed):**
- A script file that is written and then run.
- Paths built from strings or variables; relative module paths.
- An encoded IP address or a host name held in a variable.
- Scraping of the dashboard token by pattern.
- Shell writes to the store from the main session (including `<AI_HOUSE_ROOT>/manual.json`, the approvals store), and an inline `import` of `manage.mjs` from the main session.
- The Read tool: there is no read isolation between products (planned for P2).
- Pre-existing hard links; a symlink race.
- Any deliberate program: forged headers, forged `RECORD` lines, forged approvals.

**Residual risks:**
- A deliberately written program can forge records, attestations and approvals. Independent review and the owner's own check of the artifact are the real controls, not the guard.
- The shape of Claude Code's `tool_response` field was checked against the Claude Code 2.1.333 binary schema. Live capture from a running session is not yet done (planned for P3).
- Preview HTML is sanitised by an allow-list (planned, P1b). Containment of the residual risk by a sandboxed preview frame (CSP `sandbox`, no scripts) is planned, P1b/P1c (not implemented yet).
- The "ready for delivery" label is derived evidence, not proof of a working app.
