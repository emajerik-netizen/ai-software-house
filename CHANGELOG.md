# Changelog

## 0.1.0 - 2026-12-01
First public release.
- 14 generic agents (including windows / android / ios developers and the `cto-advisor`), the `ceo` playbook and 17 `/sh-*` skills.
- Hooks: safety guard, session initializer, local activity log; CLI `house.mjs` (status, reports, items, approvals, agent register, dashboard).
- Standalone Control Center (127.0.0.1, token-protected writes, light/dark) with a read-only `--demo` mode on synthetic data and generated screenshots.
- Installer with dry run, backups, manifest, idempotent settings merge, CLAUDE.md marker block, optional status line; uninstaller restoring files byte-for-byte.
- English by default, Slovak via `language: "sk"` (hook messages fully, dashboard labels partially).
- MIT license, security policy (GitHub Security Advisories), CI (Node 18 and 22), test suite and `scripts/prepublish-scan.mjs`.
