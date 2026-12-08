#!/bin/sh
# Adds the Hartren extensions and the Reporting Viewer mode to an OHIF 3.x viewer (3.13 or newer) (macOS, Linux).
# Usage: scripts/install.sh <path-to-ohif-viewer> [--dry-run] [--uninstall] [--link] [--force]
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 24 or newer is needed (https://nodejs.org)." >&2
  exit 1
fi
exec node "$here/install.mjs" "$@"
