#!/bin/bash
# Builds the TooleryApp product and wraps it as a menu bar app (LSUIElement)
# with bundle id dev.toolery.app and the SwiftPM resource bundles in
# Contents/Resources (where SwiftPM's Bundle.module looks first in an app).
#
# Signing: with TOOLERY_CODESIGN_IDENTITY set, the app is signed with that
# identity (from the keychain TOOLERY_CODESIGN_KEYCHAIN when set); macOS then
# keeps the Accessibility and Screen Recording permissions granted to the
# app across rebuilds. Without it the app is signed ad hoc, and every
# rebuild needs the permissions granted again.
#
# Run scripts/bundle-resources.sh first.
# Usage: scripts/build-app.sh [debug|release] [output .app path, default build/Toolery.app]
# Optional environment variables:
#   TOOLERY_ARCHS    Space-separated architectures (default: the build machine's).
#                    Releases are arm64 only: Toolery runs on Apple silicon.
#   TOOLERY_VERSION  CFBundleShortVersionString (default 0.2.0).
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG="${1:-debug}"
APP="${2:-build/Toolery.app}"
IDENTITY="${TOOLERY_CODESIGN_IDENTITY:--}"
KEYCHAIN="${TOOLERY_CODESIGN_KEYCHAIN:-}"
VERSION="${TOOLERY_VERSION:-0.2.0}"
# The deployment target of Package.swift.
MIN_MACOS="26.0"

ARCH_ARGS=()
if [ -n "${TOOLERY_ARCHS:-}" ]; then
  for arch in $TOOLERY_ARCHS; do
    ARCH_ARGS+=(--arch "$arch")
  done
fi

swift build -c "$CONFIG" ${ARCH_ARGS[@]+"${ARCH_ARGS[@]}"} --product TooleryApp
BIN="$(swift build -c "$CONFIG" ${ARCH_ARGS[@]+"${ARCH_ARGS[@]}"} --show-bin-path)"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN/TooleryApp" "$APP/Contents/MacOS/TooleryApp"
# SwiftPM writes the deployment target as the SDK version in the binary
# (sdk 26.0 even when built with a newer SDK). macOS decides some behaviour by
# the SDK an app was built with, so write the real one, as Xcode does.
vtool -set-build-version macos "$MIN_MACOS" "$(xcrun --sdk macosx --show-sdk-version)" -replace \
  -output "$APP/Contents/MacOS/TooleryApp" "$APP/Contents/MacOS/TooleryApp"
cp "Assets/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
for bundle in "$BIN"/*.bundle; do
  cp -R "$bundle" "$APP/Contents/Resources/"
done
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>dev.toolery.app</string>
  <key>CFBundleExecutable</key><string>TooleryApp</string>
  <key>CFBundleName</key><string>Toolery</string>
  <key>CFBundleDisplayName</key><string>Toolery</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleLocalizations</key><array><string>en</string><string>zh-Hans</string></array>
  <key>LSMinimumSystemVersion</key><string>${MIN_MACOS}</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST

sign=(codesign -f -s "$IDENTITY")
if [ -n "$KEYCHAIN" ]; then sign+=(--keychain "$KEYCHAIN"); fi
"${sign[@]}" "$APP"
codesign -dvv "$APP" 2>&1 | grep -E "^(Identifier|Authority|Signature)" || true
echo "built: $APP"
