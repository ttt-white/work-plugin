#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app='.artifacts/examples/本机测试示例.app'
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
node host/export-icons.mjs
cp .artifacts/icons/DesktopExample.icns "$app/Contents/Resources/AppIcon.icns"
xcrun swiftc -target "$(uname -m)-apple-macosx13.0" -O examples/demo.swift -o "$app/Contents/MacOS/DesktopExample"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>本机测试示例</string>
  <key>CFBundleDisplayName</key><string>本机测试示例</string>
  <key>CFBundleIconFile</key><string>AppIcon.icns</string>
  <key>CFBundleExecutable</key><string>DesktopExample</string>
  <key>CFBundleIdentifier</key><string>local.work.desktop-example</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>0.1.1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --sign - --timestamp=none --force "$app"
codesign --verify --deep --strict --verbose=2 "$app"
cp examples/five-steps.txt examples/window-change.txt .artifacts/examples/
