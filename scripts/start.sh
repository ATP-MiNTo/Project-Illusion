#!/bin/sh
# Starts Project Illusion: checks Node and pnpm, builds when the source changed, serves, opens.
cd "$(dirname "$0")/.." || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Project Illusion: Node 22 or newer is needed. See https://nodejs.org/" >&2
  exit 1
fi
exec node scripts/start.mjs "$@"
