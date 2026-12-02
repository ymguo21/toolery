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
#   TOOLERY_ARCHS    Space-separated architectures, e.g. "arm64 x86_64" for a universal binary.
#   TOOLERY_VERSION  CFBundleShortVersionString (default 0.1).
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG="${1:-debug}"
APP="${2:-build/Toolery.app}"
IDENTITY="${TOOLERY_CODESIGN_IDENTITY:--}"
KEYCHAIN="${TOOLERY_CODESIGN_KEYCHAIN:-}"
VERSION="${TOOLERY_VERSION:-0.1}"

ARCH_ARGS=()
if [ -n "${TOOLERY_ARCHS:-}" ]; then
  for arch in $TOOLERY_ARCHS; do
    ARCH_ARGS+=(--arch "$arch")
  done
fi

swift build -c "$CONFIG" ${ARCH_ARGS[@]+"${ARCH_ARGS[@]}"} --product TooleryApp
BIN="$(swift build -c "$CONFIG" ${ARCH_ARGS[@]+"${ARCH_ARGS[@]}"} --show-bin-path)"
SDK_VERSION="$(xcrun --sdk macosx --show-sdk-version 2>/dev/null || true)"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN/TooleryApp" "$APP/Contents/MacOS/TooleryApp"
# SwiftPM stamps LC_BUILD_VERSION sdk to the deployment target (13.0), which
# forces macOS 26+ into legacy Ventura compatibility mode (no Liquid Glass).
# Stamp the actual macOS SDK version so macOS 26/27 renders native Liquid Glass
# while keeping minos 13.0 compatibility.
if [ -n "$SDK_VERSION" ] && command -v vtool >/dev/null 2>&1; then
  vtool -set-build-version macos 13.0 "$SDK_VERSION" -replace -output "$APP/Contents/MacOS/TooleryApp" "$APP/Contents/MacOS/TooleryApp"
fi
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
  <key>LSMinimumSystemVersion</key><string>13.0</string>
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
