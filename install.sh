#!/bin/bash
# AI Software House installer wrapper. Usage: ./install.sh [--dry-run] [--language en|sk] [--statusline] [--prefix aih-] [--yes]
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then echo "Node.js >= 18 is required but was not found on PATH." >&2; exit 1; fi
exec node scripts/install.mjs "$@"
