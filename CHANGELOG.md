# Changelog

## 0.2.0 - 2026-12-01
- New agent `git-manager` (Operations): focused commits, branches, PRs, secret check before commit, no push without approval. 15 agents in total.
- Live progress: `house.mjs progress --agent <name> <done>/<total> "<step>"` and `house.mjs agents`; every shipped agent's protocol block (v2) tells it to report; CEO brief template and CLAUDE.md block mention it.
- Control Center: *Report* column in Live agents, progress line and supervisor badge in the Organization chart, a *Reports from subordinates* section (also for the CEO), report history in the agent detail; Slovak translations.
- Easy launch: `aih` launcher (`aih dashboard|status|agents|report|models`), `house.mjs dashboard --background | --stop | --status` (pid file, stale-pid safe), `/sh-dashboard` starts the server if needed, optional macOS LaunchAgent via `install.sh --dashboard-autostart` (default off, removed by uninstall), systemd user unit documented.
- Model availability: `install.sh --detect-models`, `config.availableModels` / `modelMap`, agents rendered through the map (never to a more expensive model), `aih models [set|reset|detect]`, CEO retry-once rule.
- Demo data extended (running agents with reports, `git-manager`); screenshots refreshed.
- Review hardening: the model map only touches agent files the install manifest lists (prefixed installs are remapped, your same-name agents never); the guard denies subagents `models set|reset|detect`, `mode` and `dashboard --stop`; the model probe runs in an empty temp folder with the activity log off; progress text is stripped of control characters and attached only within the same session; the dashboard pid file is verified (loopback URL + X-AIH-Pid); an existing `config.json` is backed up and never claimed; uninstall after `--detect-models` / `models set` is clean; `aih dashboard --help`; unavailable-model warnings; log rotation (1 MB, mode 600); guarded `launchctl bootout` on `--dashboard-autostart=off`.
- Tests for progress, launcher, background/stop, LaunchAgent generation and model mapping with a fake `claude`.

## 0.1.0 - 2026-12-01
First public release.
- 14 generic agents (including windows / android / ios developers and the `cto-advisor`), the `ceo` playbook and 17 `/sh-*` skills.
- Hooks: safety guard, session initializer, local activity log; CLI `house.mjs` (status, reports, items, approvals, agent register, dashboard).
- Standalone Control Center (127.0.0.1, token-protected writes, light/dark) with a read-only `--demo` mode on synthetic data and generated screenshots.
- Installer with dry run, backups, manifest, idempotent settings merge, CLAUDE.md marker block, optional status line; uninstaller restoring files byte-for-byte.
- English by default, Slovak via `language: "sk"` (hook messages fully, dashboard labels partially).
- MIT license, security policy (GitHub Security Advisories), CI (Node 18 and 22), test suite and `scripts/prepublish-scan.mjs`.
