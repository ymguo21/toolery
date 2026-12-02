#!/bin/bash
# Packs a built Toolery.app into a disk image that installs with one drag:
# the app and a link to Applications side by side (scripts/dmg-settings.py).
#
# Needs uv (https://docs.astral.sh/uv/): dmgbuild runs through `uvx`, in an
# environment of its own, nothing installed into the system Python.
#
# Usage: scripts/make-dmg.sh [path to Toolery.app, default build/Toolery.app] [output .dmg, default build/Toolery.dmg]
set -euo pipefail
cd "$(dirname "$0")/.."

APP="${1:-build/Toolery.app}"
DMG="${2:-build/Toolery.dmg}"

if [ ! -d "$APP" ]; then
  echo "No app at $APP; run scripts/build-app.sh first." >&2
  exit 1
fi
if ! command -v uvx >/dev/null 2>&1; then
  echo "uvx not found: install uv (https://docs.astral.sh/uv/) to build the disk image." >&2
  exit 1
fi

mkdir -p "$(dirname "$DMG")"
rm -f "$DMG"
uvx --from 'dmgbuild>=1.6' dmgbuild -s scripts/dmg-settings.py -D app="$APP" "Toolery" "$DMG"
echo "Built $DMG"
