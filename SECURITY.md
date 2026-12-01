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
