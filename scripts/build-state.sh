#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app='native/.build/Pi Skydive State.app'
if [ -f native/.build/STATE.SOURCE ] && shasum -a 256 -c native/.build/STATE.SOURCE >/dev/null 2>&1 &&
   (cd native/.build && shasum -a 256 -c STATE.SHA256SUMS >/dev/null 2>&1) && codesign --verify --strict "$app"; then
  exit 0
fi
mkdir -p "$app/Contents/MacOS" native/.build/cache
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Pi Skydive State</string>
<key>CFBundleIdentifier</key><string>local.pi.skydive.state</string>
<key>CFBundleExecutable</key><string>SkydiveState</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
swiftc -swift-version 6 -module-cache-path "$PWD/native/.build/cache" native/State/main.swift -o "$app/Contents/MacOS/SkydiveState"
codesign --force -s - "$app"
codesign --verify --strict "$app"
(cd native/.build && shasum -a 256 'Pi Skydive State.app/Contents/MacOS/SkydiveState' > STATE.SHA256SUMS)
shasum -a 256 native/State/main.swift scripts/build-state.sh > native/.build/STATE.SOURCE
