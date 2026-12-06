#!/bin/bash
# Builds the TooleryApp product and wraps it as a menu bar app (LSUIElement)
# with bundle id dev.toolery.app and the SwiftPM resource bundles in
# Contents/Resources.
#
# The build uses SwiftPM's Swift Build system (--build-system swiftbuild), as
# Xcode does. Its Bundle.module looks in Bundle.main.resourceURL, which is
# Contents/Resources in an app. The older "native" build system writes an
# accessor that only looks next to the .app and at the absolute .build path
# of the build machine, then calls fatalError: such an app runs on the
# machine that built it and crashes at launch everywhere else (Toolery
# v0.2.0). The checks after the copy refuse to produce such an app.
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
#   TOOLERY_VERSION  CFBundleShortVersionString (default 0.2.3).
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG="${1:-debug}"
APP="${2:-build/Toolery.app}"
IDENTITY="${TOOLERY_CODESIGN_IDENTITY:--}"
KEYCHAIN="${TOOLERY_CODESIGN_KEYCHAIN:-}"
VERSION="${TOOLERY_VERSION:-0.2.3}"
# The deployment target of Package.swift.
MIN_MACOS="26.0"

ARCH_ARGS=()
if [ -n "${TOOLERY_ARCHS:-}" ]; then
  for arch in $TOOLERY_ARCHS; do
    ARCH_ARGS+=(--arch "$arch")
  done
fi

BUILD=(swift build -c "$CONFIG" --build-system swiftbuild ${ARCH_ARGS[@]+"${ARCH_ARGS[@]}"})
"${BUILD[@]}" --product TooleryApp
BIN="$("${BUILD[@]}" --show-bin-path)"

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

# Bundle.module must find every resource bundle inside the app on any Mac.
fail() { echo "build-app.sh: $*" >&2; exit 1; }
for name in Toolery_AppShell Toolery_TooleryCore KeyboardShortcuts_KeyboardShortcuts; do
  [ -f "$APP/Contents/Resources/$name.bundle/Contents/Info.plist" ] \
    || fail "$name.bundle is missing or flat (no Contents/Info.plist); was it built with --build-system swiftbuild?"
done
if grep -qaF "could not load resource bundle" "$APP/Contents/MacOS/TooleryApp"; then
  fail "the executable has SwiftPM's native resource accessor, which looks for the bundles on the build machine only"
fi

# Licenses: Toolery's own and those of the Swift packages it links (see NOTICE).
mkdir -p "$APP/Contents/Resources/Licenses"
cp ../../LICENSE ../../NOTICE "$APP/Contents/Resources/Licenses/"
KS_LICENSE="$(find .build/checkouts/KeyboardShortcuts -maxdepth 1 -iname 'license*' | head -n 1)"
[ -n "$KS_LICENSE" ] || fail "no license file in .build/checkouts/KeyboardShortcuts"
cp "$KS_LICENSE" "$APP/Contents/Resources/Licenses/KeyboardShortcuts-LICENSE"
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
