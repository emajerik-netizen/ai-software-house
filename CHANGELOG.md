# Changelog

## 0.3.0 - 2026-12-01 (Windows support, beta)
- Native Windows 10/11 (beta): `node scripts\install.mjs` / `uninstall.mjs` run directly; `install.cmd`, `install.ps1`, `uninstall.cmd`, `uninstall.ps1` are thin wrappers that check Node >= 18. The "Windows is not supported" refusal is replaced by a beta notice. WSL2 is supported through the Linux installer.
- Windows hooks (settings.json and agent front matter) use the exec form `command` = node, `args` = [script] (no shell, so Git Bash and PowerShell behave the same; Git for Windows is optional); macOS/Linux keep the shell form. The merge and uninstall logic finds our entries by the `/ai-house/hooks/` marker in `command` or `args`. The Windows status line is `node "<script>"` (needs `node` on PATH). New `--hook-exec` flag forces the exec form on any OS. Profile / Node paths with `" ' ` $ % !` or line breaks are refused. Manifest paths always use `/`; containment checks are case-insensitive on Windows.
- `aih.cmd` and `aih.ps1` launchers (installed on Windows) around `aih.mjs`; dashboard runs as a hidden detached process, `--stop` uses `process.kill` with a `taskkill` fallback and the existing X-AIH-Pid verification, the browser opens via `start`.
- Guard: PowerShell / cmd / Git Bash shapes - recursive deletes of drive roots, user profiles and system folders (deny; outside the project ask), `iwr | iex` / `iex (irm ...)` / `-EncodedCommand` (deny), machine-wide `Set-ExecutionPolicy Unrestricted|Bypass`, `reg delete HKLM\SOFTWARE`, `format X:`, `Format-Volume`, `vssadmin delete shadows` (deny), `diskpart`, other `reg delete`, Defender changes, `az` / `func azure functionapp publish` / `dotnet publish -p:PublishProfile` / `msdeploy` / `Publish-AzWebApp` (ask). Case-insensitive, both slashes; Edit/Write rules now compare Windows paths case-insensitively.
- Node status line `statusline/aih-statusline.mjs` (default on Windows, `--statusline-node` elsewhere); chaining kept.
- Optional Windows autostart: `--dashboard-autostart` writes a per-user Startup-folder `.cmd` (default off, removed by uninstall); `restore.ps1` replaces `restore.sh` on Windows.
- Project detection (`projectOf`) understands drive letters, both slash kinds and case-insensitive roots; graphify commands with `.exe`/`.cmd` are recognized.
- CI: `windows-latest` (Node 18 + 22) in the test matrix plus an install -> dashboard -> uninstall smoke job; tests are OS-aware (POSIX-only tests are skipped on Windows). `.gitattributes` keeps LF for sources and CRLF for `.cmd` / `.ps1`.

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
