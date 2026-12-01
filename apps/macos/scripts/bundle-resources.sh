#!/bin/sh
# Puts what the app loads at run time into its SwiftPM resources:
#
#   Sources/TooleryCore/Resources/Core/core.js, core.json
#       the portable core (packages/core)
#   Sources/TooleryCore/Resources/Tools/<id>/
#       each tool of tools/ as `toolery build` writes it: tool.json, prompts,
#       steps/*.js and its own view, loaded like any tool a user installs
#   Sources/AppShell/Resources/Views/<name>/
#       the core views ("core/<name>" in a manifest), built by packages/view-kit
#
# Run it after changing anything under packages/ or tools/, before
# `swift build` / `swift test`. Needs Node 22.18 or later (it runs the
# TypeScript build scripts directly) and the repository's node_modules.
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/../.." && pwd)
core="$here/Sources/TooleryCore/Resources"
views="$here/Sources/AppShell/Resources/Views"

rm -rf "$core/Core" "$core/Tools" "$views"
mkdir -p "$core/Core" "$core/Tools" "$views"

cd "$repo"
node packages/core/scripts/build.ts "$core/Core"
node packages/view-kit/scripts/build.ts "$views"
node packages/cli/src/main.ts build tools/*/ --out "$core/Tools"

echo "Tools in $core/Tools:"
(cd "$core/Tools" && find . -name tool.json | sort)
echo "Views in $views:"
(cd "$views" && find . -name index.html | sort)
