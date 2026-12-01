# Installation guide

Repository: https://github.com/emajerik-netizen/ai-software-house

## 1. Check the prerequisites
Requires Claude Code (CLI, VS Code extension, or the Code tab of Claude Desktop) - plain Claude Desktop Chat and claude.ai are not supported. Install Claude Code: https://docs.claude.com/en/docs/claude-code/overview

```bash
node -v          # must be v18 or newer, and `node` must be on the PATH of the shell running install.sh
claude --version # tested with 2.1.333; older versions only get a warning (run `claude update`)
```
macOS, Linux and Windows 10/11 (beta). Windows users: see [Windows 10 / 11 (beta)](#windows-10--11-beta) below; WSL2 users follow this guide inside WSL (Linux installer).

## 2. Get the code
```bash
git clone https://github.com/emajerik-netizen/ai-software-house.git
cd ai-software-house
```

## 3. Dry run (writes nothing)
```bash
./install.sh --dry-run
```
Read the plan: how many files are new, which are skipped because a file with that name already exists, and what happens
to `settings.json`, `CLAUDE.md` and the status line.

## 4. Install
```bash
./install.sh                      # English
./install.sh --language sk        # Slovak hook messages and CEO answers
./install.sh --statusline         # also record subscription usage (see below)
./install.sh --prefix aih-        # install a colliding agent/skill under another name
./install.sh --detect-models      # check which models your plan (or gateway) can use and assign them to the agent roles (a few short requests)
./install.sh --dashboard-autostart   # macOS: start the Control Center at login (user LaunchAgent, default off)
```
Interactive installs (a terminal, no `--yes`) also ask "Detect which models your plan can use?" - answer `y` to run the check, anything else skips it. `--yes` and non-interactive runs never ask and never probe. The result applies to new Claude Code sessions.

What happens, in order:
1. Preflight (Node, Claude Code version, `settings.json` must be valid JSON - it is never "repaired").
2. Backup of every file that will change to `~/.claude/backups/ai-house-<timestamp>/` with a `restore.sh`.
3. Files are copied (agents, skills, `~/.claude/ai-house/`) and listed with sha256 in `~/.claude/ai-house/install-manifest.json`.
   Your own files with the same name are never overwritten.
4. The hooks are merged into `~/.claude/settings.json` (entries with `/ai-house/hooks/` in the command are replaced,
   everything else is kept). Running the installer again changes nothing.
5. One block between `<!-- ai-house:begin v1 -->` and `<!-- ai-house:end -->` is added to `~/.claude/CLAUDE.md`.

`--statusline`: if you have no status line it installs ours. If you already have one, the installer asks (or use `--yes`) and
chains yours after the snapshot step (`statuslineChain` in `config.json`). Without the flag nothing changes.

## 5. First use
Open a **new** Claude Code session (terminal `claude`, VS Code, or the **Code** tab in Claude Desktop) and describe the task.
To verify, ask "what is the AI House status?" or run `/sh-status`; the session context starts with `[AI House] project=... mode=BALANCED ...`.

Optional configuration in `~/.claude/ai-house/config.json`: `language`, `mode`, `projectRoots`
(`[{"path": "~/code", "group": "code"}]`), `advisorModel`, `dashboard.port`. After changing `advisorModel`, run the installer again so the agent file is re-rendered.

## 6. Dashboard
At the end the installer prints how to start it. Easiest: `~/.claude/ai-house/bin/aih dashboard` (background + browser; `--stop`, `--status`, `--foreground`), or `/sh-dashboard` in Claude Code. Alias: `echo 'alias aih="$HOME/.claude/ai-house/bin/aih"' >> ~/.zshrc`.
```bash
node ~/.claude/ai-house/bin/house.mjs dashboard --background   # same as `aih dashboard`; pid file in ~/.claude/ai-house/state/
node ~/.claude/ai-house/bin/house.mjs dashboard --stop
node ~/.claude/ai-house/bin/house.mjs dashboard           # foreground, real data, http://127.0.0.1:4520
node ~/.claude/ai-house/bin/house.mjs dashboard --demo    # synthetic data, read-only (runs in the foreground, Ctrl+C stops it)
node ~/.claude/ai-house/bin/house.mjs dashboard --port 4600 --no-open
```

Autostart (optional, default off): on macOS `./install.sh --dashboard-autostart` writes `~/Library/LaunchAgents/com.ai-software-house.dashboard.plist` (user level, 127.0.0.1 only; not loaded by the installer - it starts at your next login, or run the `launchctl bootstrap gui/$(id -u) <plist>` command the installer prints). `--dashboard-autostart=off` or the uninstaller removes it. On Linux use a `systemd --user` unit, see the README section "Open the Control Center".

No browser auto-open: `--no-open`, or `"dashboard": { "openBrowser": false }` in `config.json`.

Progress (agent self-report, unauthenticated - treat as untrusted data; a report is attached only to a running agent of the same session): agents report with `house.mjs progress --agent <name> <done>/<total> "<step>"`; `aih agents` lists the running agents with their last report.

## Windows 10 / 11 (beta)
Native Windows support is **beta**: it is tested in CI on `windows-latest` (Node 18 and 22, plus an install / dashboard / uninstall smoke test), but it has had little real-world use. Please report problems as GitHub issues. WSL2 is not "beta": inside WSL2 use `./install.sh` (Linux).

**Prerequisites:** Node.js 18+ (`node -v` in the same terminal), Claude Code (tested with 2.1.333; older = warning). Git for Windows is **optional**: per the Claude Code docs, hook commands run in Git Bash, or in PowerShell when Git Bash is not installed. AI House works with both shells because Windows hooks are written in *exec form* (below), which uses no shell at all.

**Install (PowerShell or cmd, from the repository folder):**
```powershell
.\install.cmd --dry-run          # plan only
.\install.cmd                    # install into %USERPROFILE%\.claude
.\install.cmd --statusline       # optional, as on macOS/Linux (the Node status line is used on Windows)
node scripts\install.mjs --yes   # the same thing without the wrapper
```
`install.cmd` / `install.ps1` only check that Node is 18+ and call `scripts\install.mjs` (same flags as on macOS/Linux). `uninstall.cmd` / `uninstall.ps1` do the same for the uninstaller.

**Execution policy.** `install.cmd` is a batch file and is not affected by PowerShell's execution policy - prefer it. If you want the `.ps1` wrappers and scripts are blocked, run that one script with `powershell -ExecutionPolicy Bypass -File .\install.ps1` (applies to this single run only). Do not change the policy for the machine or user just for this tool. The installer itself never changes the policy.

**Start the Control Center:** `"%USERPROFILE%\.claude\ai-house\bin\aih.cmd" dashboard` (cmd) or `& "$env:USERPROFILE\.claude\ai-house\bin\aih.cmd" dashboard` (PowerShell); `--stop`, `--status`, `--foreground`, `--no-open`, `--port N` work as on macOS. `aih.ps1` does the same for PowerShell. To type just `aih`, add `%USERPROFILE%\.claude\ai-house\bin` to your **user** PATH (System Properties, Environment Variables). The server runs as a hidden background process; `--stop` ends it (falls back to `taskkill`), and the browser is opened with `start`.

**Autostart (optional, default off):** `.\install.cmd --dashboard-autostart` puts `ai-house-dashboard.cmd` into your per-user Startup folder (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`). It runs `house.mjs dashboard --background --no-open` at login (a console window may flash for a moment). Chosen over a Scheduled Task because it needs no registry or scheduler write, no elevation, and is visible and removable in Explorer; ASSUMPTION: `schtasks /Create /SC ONLOGON` may need an elevated prompt on some systems (not verified). `--dashboard-autostart=off` or uninstall removes it (only if you did not modify the file).

**What is different from macOS/Linux:**
- **Hooks use the exec form** in `settings.json`: `{ "type": "command", "command": "C:/Program Files/nodejs/node.exe", "args": ["C:/<your profile folder>/.claude/ai-house/hooks/guard.mjs"] }`. No shell is involved, each argument is passed verbatim, so spaces, diacritics and the Git Bash / PowerShell difference do not matter. Paths use forward slashes (valid for Node on Windows, no JSON backslash escaping, and the `/ai-house/hooks/` marker that the merge and uninstall logic looks for stays identical; the marker is matched in `command` and in `args`). Agent files with a `hooks:` front matter (the documentation-only guard) use the same `command` + `args` shape. macOS/Linux keep the shell form `"<node>" "<script>"`.
- **The status line has no `args` field**, so it is a shell string: `node "C:/<your profile folder>/.claude/ai-house/statusline.mjs"`. Bare `node` from PATH and one double-quoted path are valid in Git Bash and in PowerShell. Therefore `node` must be on your PATH when you use `--statusline`; the installer stops with a clear message if it is not. A status line you already had is chained via bash if Git Bash is on PATH, otherwise via `cmd.exe`.
- ASSUMPTION: agent instructions that tell a subagent to run `"<node>" "<path>\house.mjs" progress ...` go through the Bash tool; under a PowerShell-only setup that quoted-exe form needs `&`. Not verified on Windows.
- Paths with spaces and diacritics work (they are quoted). The installer **refuses** a profile or Node path containing `"`, `'`, `` ` ``, `$`, `%`, `!` or a line break, because those cannot be embedded safely in a command.
- `restore.ps1` (not `restore.sh`) is written into `%USERPROFILE%\.claude\backups\ai-house-<timestamp>\`; run it with `powershell -ExecutionPolicy Bypass -File restore.ps1`.
- The guard also understands PowerShell / cmd shapes: recursive deletes of a drive root, user profile or system folder are denied (`Remove-Item -Recurse -Force`, `rd /s /q`, `del /s`, also via `powershell -Command` / `cmd /c`), outside the project they ask; `iwr | iex`, `iex (irm ...)`, `-EncodedCommand`, machine-wide `Set-ExecutionPolicy Unrestricted/Bypass`, `reg delete HKLM\SOFTWARE`, `format X:` are denied; `diskpart`, `reg delete`, Defender changes, `az` / `func azure functionapp publish` / `dotnet publish -p:PublishProfile` / `msdeploy` / `Publish-AzWebApp` ask. A safety net, not a sandbox.

**Uninstall:** `.\uninstall.cmd` (`--dry-run`, `--keep-data`, `--purge-data` as elsewhere). It stops a running dashboard first and restores `settings.json` / `CLAUDE.md` byte-for-byte when unchanged.

## Plans & model availability
Fable is optional; agents default to `opus` / `sonnet` / `haiku`. Without access to a model Claude Code fails the agent with `model_not_found` / `unrecognized_model` and does not fall back by itself.
`./install.sh --detect-models` probes your plan (4 short `claude -p` requests, each includes a full system prompt so it uses some of your plan; run in an empty temp folder with the activity log off; never done by `--yes` alone) and assigns every agent role (tier) the first available model of its list, else the nearest lower tier's model - never a more expensive one without your consent (`--allow-upgrade` for non-interactive runs). With a gateway (`ANTHROPIC_BASE_URL`) it discovers the gateway's models and assigns them automatically (`--yes --detect-models`; `--models-from-gateway` skips the checks; `--choose-models` picks by hand). Later: `aih models`, `aih models set <tier>=<model-id>`, `aih models detect [--gateway]`, `aih models reset` (applies to new sessions). Details: README, "Models: roles, plans and gateways".

## 7. Update
`git pull && ./install.sh` (if `git clone` says the folder already exists, you already have a clone: `cd ai-software-house` and run `git pull` instead of cloning again). Re-run `./install.sh` also after switching or removing your Node version (the absolute Node path is baked into the hooks and rendered agents). Your modified files are kept (and reported), defaults (`config.json`, `org.json`, `pricing.json`) are never overwritten.

## 8. Uninstall
```bash
./uninstall.sh --dry-run
./uninstall.sh                    # default: activity data moves to ~/.claude/backups/ai-house-data-<ts>/
./uninstall.sh --keep-data         # leave the activity log in place
./uninstall.sh --purge-data        # delete it
```
`settings.json` and `CLAUDE.md` are restored byte-for-byte from the install backup if you did not change them since; otherwise only the AI House entries are removed.
`config.json`: removed with the other files unless you edited it; keys the tool wrote itself (`availableModels`, `modelMap`) are not counted as your edit. A `config.json` that existed before the install is never removed (it is only backed up before `--detect-models` patches it). A loaded macOS LaunchAgent is unloaded (real home only; otherwise the command is printed).
If something looks wrong, run `bash ~/.claude/backups/ai-house-<timestamp>/restore.sh` (Windows: `powershell -ExecutionPolicy Bypass -File restore.ps1` in that folder).

## Troubleshooting
| Problem | Cause / fix |
|---|---|
| `ERROR: ... is not valid JSON` | Your `~/.claude/settings.json` is broken. Fix it by hand; the installer refuses to touch it. |
| `WARNING: Claude Code CLI x is older than the version AI House was tested with` | Only a warning – install continues. Run `claude update` (the `claude` CLI on PATH is separate from the VS Code extension's bundled version). |
| `Only stronger/more expensive models are available (fable)` | Your plan (or gateway) has none of the models the lower roles ask for, only a more expensive one. Nothing was changed: those agents keep their shipped model. Accept the stronger model with `./install.sh --detect-models --allow-upgrade` (or answer `y`), pick a cheaper one yourself with `aih models set <tier>=<model-id>`, or add the missing models to your gateway. |
| `fatal: destination path 'ai-software-house' already exists` | You already cloned it. Run `cd ai-software-house && git pull` and then `./install.sh` again (do not clone a second time). |
| `DEP0190 DeprecationWarning` during `--detect-models` on Windows | Fixed in 0.4.0 (the probe no longer passes arguments to a shell). Update with `git pull`. |
| `claude was not found on PATH` | Only a warning. The hooks run inside Claude Code anyway. |
| Nothing happens in a session | Open a **new** session. Plain Chat in Claude Desktop and claude.ai do not load `~/.claude`. |
| Hooks fail after a Node upgrade/removal | The absolute Node path is baked in at install time: re-run `./install.sh` (Node must be on PATH of that shell). |
| `ERROR: Your HOME / Node path contains a quote, $, backtick or backslash` | Such paths cannot be embedded safely in hook commands; use a path without them. |
| Windows: `running scripts is disabled on this system` | Use `install.cmd` (not affected), or run the one script with `powershell -ExecutionPolicy Bypass -File .\install.ps1`. Do not weaken the policy globally. |
| Windows: `'node' is not recognized` | Install Node.js 18+ from nodejs.org, open a **new** terminal, check `node -v`, run the installer again. |
| Windows: hooks do not fire / errors about the hook command | Check `~/.claude/settings.json`: each AI House hook must have `"command": "C:/.../node.exe"` and `"args": ["C:/.../hooks/<name>.mjs"]`. If you use a Node version manager (nvm-windows, fnm) the absolute path changes with the version: re-run `install.cmd` after switching. |
| Windows: `--statusline` stops with "`node` was not found on PATH" | The Windows status line calls bare `node`. Add Node.js to PATH, open a new terminal, re-run. |
| Windows: `ERROR: Your HOME ... contains the character` | Your profile or Node path has a `"`, `'`, `` ` ``, `$`, `%` or `!`. Use another Node location or run from a profile without those characters. |
| Windows: the browser does not open | Open the URL printed by `aih dashboard` yourself (it is always `http://127.0.0.1:<port>/`); `aih dashboard --status` shows it. |
| Windows: Defender / SmartScreen warns about a script | Nothing here is signed. Read the script, run it only from a clone you trust; never disable Defender for this tool. |
| A command with download-and-run text is blocked in a session | The guard matches the text even in test fixtures; write such files with the editor, not a shell heredoc. |
| No `[AI House]` line | Check `settings.json` contains hooks with `/ai-house/hooks/`; check Node still exists at the path in `config.json` (`nodePath`); re-run `./install.sh`. |
| Project shows as `other/<name>` | Add your code folders to `projectRoots` in `config.json`. |
| Dashboard: port in use | `--port N` or `dashboard.port` in `config.json`. |
| Dashboard shows `available:false` | The ecosystem is not installed in this HOME, or `AI_HOUSE_ROOT` points elsewhere. |
| Subscription usage UNAVAILABLE | Only the terminal status line provides it: install with `--statusline` and work once in a terminal. |
| An agent was skipped (name collision) | You already have an agent with that name. Use `--prefix aih-`, or rename yours. |
| Hooks seem to slow things down | Monitoring hooks are async; check `~/.claude/ai-house/events/` size and lower `retentionDays`. |
| Turn everything off for one session | `AI_HOUSE=off claude` (orchestration) or `AI_HOUSE_TELEMETRY=0 claude` (activity log). |
