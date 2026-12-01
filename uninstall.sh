#!/bin/bash
# AI Software House uninstaller wrapper. Usage: ./uninstall.sh [--dry-run] [--keep-data] [--purge-data]
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then echo "Node.js >= 18 is required but was not found on PATH." >&2; exit 1; fi
exec node scripts/uninstall.mjs "$@"
