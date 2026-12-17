#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app=dist/v3/SkydiveScope.app
mkdir -p "$app/Contents/MacOS" native/.build/cache
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>SkydiveScope</string>
<key>CFBundleIdentifier</key><string>local.pi.skydive.scope</string>
<key>CFBundleExecutable</key><string>SkydiveScope</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
swiftc -module-cache-path "$PWD/native/.build/cache" bench/v3/resource/main.swift tests/p7/VisualForm.swift -o "$app/Contents/MacOS/SkydiveScope"
codesign --force -s - "$app"
codesign --verify --strict "$app"
