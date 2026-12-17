#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app="dist/p6/SkydiveProbe.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>SkydiveProbe</string>
<key>CFBundleIdentifier</key><string>local.pi.skydive.probe</string>
<key>CFBundleExecutable</key><string>SkydiveProbe</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
swiftc -module-cache-path "$PWD/native/.build/cache" tests/p6/main.swift -o "$app/Contents/MacOS/SkydiveProbe"
codesign --force -s - "$app"
codesign --verify --strict "$app"
