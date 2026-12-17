#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
app="dist/p7/SkydiveForm.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>SkydiveForm</string>
<key>CFBundleIdentifier</key><string>local.pi.skydive.form</string>
<key>CFBundleExecutable</key><string>SkydiveForm</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
swiftc -module-cache-path "$PWD/native/.build/cache" tests/p7/main.swift tests/p7/VisualForm.swift -o "$app/Contents/MacOS/SkydiveForm"
codesign --force -s - "$app"
codesign --verify --strict "$app"
