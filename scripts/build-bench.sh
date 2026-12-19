#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
source=bench/v3/main.swift
name=SkydiveBench
bundle=local.pi.skydive.bench
if [ "${1:-}" = "--recovery" ]; then name=SkydiveDraft; bundle=local.pi.skydive.draft; fi
if [ "${1:-}" = "--general" ]; then name=SkydiveLab; bundle=local.pi.skydive.lab; source=bench/v3/General.swift; fi
app=dist/v3/$name.app
mkdir -p "$app/Contents/MacOS" native/.build/cache
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>$name</string>
<key>CFBundleIdentifier</key><string>$bundle</string>
<key>CFBundleExecutable</key><string>$name</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
swiftc -swift-version 6 -module-cache-path "$PWD/native/.build/cache" "$source" -o "$app/Contents/MacOS/$name"
codesign --force -s - "$app"
codesign --verify --strict "$app"
shasum -a 256 "$app/Contents/MacOS/$name" | cut -d' ' -f1 > "$app.sha256"
