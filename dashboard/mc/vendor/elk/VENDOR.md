# Vendored: ELK.js (Eclipse Layout Kernel for JavaScript)

| | |
|---|---|
| Package | `elkjs` |
| Version | 0.12.2 |
| File | `elk.bundled.js` (UMD, layout engine + in-thread "fake worker"; no `eval`, no `new Function`, no Web Worker needed) |
| Source | `npm pack elkjs@0.12.2` (registry.npmjs.org), file `package/lib/elk.bundled.js` |
| Licence | EPL-2.0 OR GPL-3.0-or-later (we use it under EPL-2.0) - text in `LICENSE.md` next to the file |
| Registry integrity (tarball) | `sha512-YC42gyUwsOeKWB/EVTr1abEnNhDEoz+qeLshCBufNW0qrJPcxk+/s1lih4Sbke4BOgjficJGvJ2D9jL/QTC/ew==` (verified against `npm view elkjs dist.integrity`) |
| Size | 1649276 bytes |
| sha256 `elk.bundled.js` | `f17e0d78eb2b7262907c4503376399f75a4c6e78cfbc6ad677c94a3def5cd54c` |
| sha256 `LICENSE.md` | `637e81f4a1b6b4079535c499fca05e238cf7605c1ff5b76d60d7da7ce96700c9` |
| Fetched | 2026-12-02 |
| Approval | owner, A-20261202-a765ec (vendoring ELK.js); decision D1 in the Mission Control v2 implementation plan |

## Rules

- The file is **NOT modified**. `tests/graph-assets.test.mjs` checks the sha256 above; to update ELK, fetch the new version the same way and change this table and the test together.
- Loaded with a plain `<script src="/mc/vendor/elk/elk.bundled.js">` (CSP `script-src 'self'`); it defines the global `ELK`. Runs in the main thread (`new ELK()` without `workerUrl`).
- EPL-2.0 is file-level copyleft: the file stays unmodified and its licence travels with it; our own MIT code is not affected.
